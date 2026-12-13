// Supabase-backed DurableStore: PostgreSQL tables for shop records + ops-backups / product-images buckets for backups & photos.
import crypto from 'node:crypto';
import {
  autoResolveSupabaseFromAccessToken,
  cleanEnvVal,
  fetchAllRows,
  isSupabaseAccessTokenInvalid,
  isSupabaseAuthError,
  isSupabaseAuthInvalid,
  isSupabaseConfigured,
  markSupabaseAuthInvalid,
  probeTableCount,
  requireSupabaseAdmin,
  sanitizeErr
} from '../../db/supabaseAdmin';
import {
  reconstructStateFromRows,
  restoreBackupPeopleToSupabase,
  saveCredentialsToSupabase,
  saveSettingsAndVersionsToSupabase,
  saveVolatileNamespaceInSupabase,
  syncCatalogToSupabase,
  syncMessagesToSupabase,
  syncReportsInSupabase,
  syncSalesLedgerAndPurgeOrdersInSupabase,
  upsertCustomerInSupabase,
  upsertFeedbackInSupabase,
  upsertPromoInSupabase,
  upsertTrashItemInSupabase
} from '../../db/supabaseRepo';
import {
  OPS_BACKUPS_BUCKET,
  PRODUCT_IMAGES_BUCKET,
  deleteProductImages,
  isValidProductImageName,
  uploadProductImageNow
} from '../../db/supabaseStorage';
import type { BackupFileInfo, DurableDoc, DurableStore } from './types';

const SAFE_BACKUP_NAME_RE = /^[A-Za-z0-9._-]{3,120}\.json\.gz$/;
const SAFE_PROFILE_SNAP_RE = /^profile-([A-Za-z0-9_-]{1,40})-(\d{1,16})\.bin$/;
const OPS_META_PREFIX = '__ops_meta:';

const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');

const toDoc = (collection: DurableDoc['collection'], id: string, value: any, updatedAt?: string): DurableDoc => {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  return {
    collection,
    id,
    json,
    hash: sha1(json),
    updatedAt: updatedAt || new Date().toISOString()
  };
};

function isValidBackupName(name: string): boolean {
  const s = String(name || '');
  return SAFE_BACKUP_NAME_RE.test(s) && !s.includes('..') && !s.includes('/') && !s.includes('\\');
}

function collapseChunkedDocs(docs: DurableDoc[]): DurableDoc[] {
  const byKey = new Map<string, DurableDoc>();
  for (const d of docs) {
    byKey.set(`${d.collection}/${d.id}`, d);
  }
  const out: DurableDoc[] = [];
  for (const d of docs) {
    if (/~part\d+$/.test(d.id)) continue;
    try {
      const parsed = JSON.parse(d.json);
      if (parsed && typeof parsed === 'object' && typeof parsed.__chunks === 'number' && Object.keys(parsed).length === 1) {
        let full = '';
        let ok = true;
        for (let i = 0; i < parsed.__chunks; i++) {
          const p = byKey.get(`${d.collection}/${d.id}~part${i}`);
          if (!p) {
            ok = false;
            break;
          }
          full += p.json;
        }
        if (ok) {
          out.push({ ...d, json: full, hash: sha1(full) });
          continue;
        }
      }
    } catch {
      /* treat as unchunked JSON */
    }
    out.push(d);
  }
  return out;
}

async function listBucketEntries(bucket: string, prefix = ''): Promise<any[]> {
  const sb = requireSupabaseAdmin();
  const out: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`storage list(${bucket}/${prefix}) failed: ${sanitizeErr(error)}`);
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

export const createSupabaseDurableStore = async (): Promise<{ store?: DurableStore; error?: string }> => {
  if (isSupabaseAuthInvalid()) {
    return { error: 'Supabase credentials rejected — running in local store mode until Secrets are updated.' };
  }
  if (!isSupabaseConfigured() && cleanEnvVal(process.env.SUPABASE_ACCESS_TOKEN) && !isSupabaseAccessTokenInvalid()) {
    await autoResolveSupabaseFromAccessToken();
  }
  if (!isSupabaseConfigured()) {
    return { error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set.' };
  }
  try {
    let probe = await probeTableCount(requireSupabaseAdmin(), 'store_settings');
    if (!probe.exists && isSupabaseAuthError(probe.error)) {
      if (cleanEnvVal(process.env.SUPABASE_ACCESS_TOKEN) && !isSupabaseAccessTokenInvalid()) {
        const auto = await autoResolveSupabaseFromAccessToken();
        if (auto.ok) {
          probe = await probeTableCount(requireSupabaseAdmin(), 'store_settings');
        }
      }
      if (!probe.exists && isSupabaseAuthError(probe.error)) {
        markSupabaseAuthInvalid(probe.error || 'Supabase credentials rejected');
        return { error: 'Supabase credentials rejected — running in local store mode until Secrets are updated.' };
      }
    }
    if (!probe.exists) {
      return { error: probe.error || 'Supabase schema is not applied yet (store_settings missing).' };
    }

    const getSb = () => requireSupabaseAdmin();

    const store: DurableStore = {
      name: 'supabase',

      async putDocs(rawDocs) {
        const docs = collapseChunkedDocs(rawDocs);
        if (!docs.length) return;

        const customersToSave: any[] = [];
        const ordersToSave: any[] = [];
        const groupsToSave: any[] = [];
        const trashToSave: any[] = [];
        let versionsDoc: any = null;
        let settingsDoc: any = null;
        let catalogMeta: any = null;
        let credentialsDoc: any = null;
        let messagesDoc: any = null;
        let reportsDoc: any = null;
        let salesLedgerDoc: any = null;
        let feedbackDoc: any = null;
        let promosDoc: any = null;
        const customMetaDocs: DurableDoc[] = [];

        for (const d of docs) {
          let parsed: any;
          try {
            parsed = JSON.parse(d.json);
          } catch {
            continue;
          }
          if (d.collection === 'customers') {
            customersToSave.push(parsed);
          } else if (d.collection === 'orders') {
            ordersToSave.push(parsed);
          } else if (d.collection === 'groups') {
            const { __order, ...rest } = parsed || {};
            groupsToSave.push({ ...rest, __order: Number(__order) || 0 });
          } else if (d.collection === 'trash') {
            trashToSave.push(parsed);
          } else if (d.collection === 'meta') {
            if (d.id === 'versions') versionsDoc = parsed;
            else if (d.id === 'settings') settingsDoc = parsed;
            else if (d.id === 'catalog') catalogMeta = parsed;
            else if (d.id === 'credentials') credentialsDoc = parsed;
            else if (d.id === 'messages') messagesDoc = parsed;
            else if (d.id === 'reports') reportsDoc = parsed;
            else if (d.id === 'salesLedger') salesLedgerDoc = parsed;
            else if (d.id === 'feedback') feedbackDoc = parsed;
            else if (d.id === 'promos') promosDoc = parsed;
            else customMetaDocs.push(d);
          }
        }

        // Custom ops metadata (e.g. meta/head-last) -> volatile_security_state under __ops_meta:<id>
        for (const md of customMetaDocs) {
          await saveVolatileNamespaceInSupabase(OPS_META_PREFIX + md.id, {
            id: md.id,
            json: md.json,
            hash: md.hash,
            updatedAt: md.updatedAt
          });
        }

        if (trashToSave.length) {
          for (const item of trashToSave) {
            await upsertTrashItemInSupabase(item);
          }
        }

        if (credentialsDoc && (credentialsDoc.ownerPasswordHash || credentialsDoc.servicePasskeyHash || credentialsDoc.mailUser || credentialsDoc.isOwnerConfigured)) {
          await saveCredentialsToSupabase(credentialsDoc);
        }

        if (customersToSave.length) {
          const existing = await fetchAllRows('customers', 'customer_number, updated_at');
          const byNum = new Map(existing.map((r: any) => [String(r.customer_number), Date.parse(String(r.updated_at || 0)) || 0]));
          for (const c of customersToSave) {
            const cNum = String(c?.customerNumber || '');
            if (!cNum) continue;
            const prevTs = byNum.get(cNum);
            const nextTs = Date.parse(String(c?.updatedAt || c?.createdAt || 0)) || 0;
            if (prevTs === undefined || nextTs > prevTs) {
              await upsertCustomerInSupabase(c);
            }
          }
        }

        if (ordersToSave.length) {
          const existing = await fetchAllRows('orders', 'id');
          const have = new Set(existing.map((r: any) => String(r.id)));
          const missing = ordersToSave.filter((o) => o?.id && !have.has(String(o.id)));
          if (missing.length) {
            await restoreBackupPeopleToSupabase({
              customers: [],
              orders: missing,
              salesLedger: [],
              feedback: [],
              blacklistedPhones: [],
              blacklistedEmails: [],
              promos: [],
              shared: {}
            });
          }
        }

        const { data: stRow } = await getSb().from('store_settings').select('gv, sv, ov, mv, pv').eq('id', 1).maybeSingle();
        const remoteGv = Number(stRow?.gv) || 0;
        const remoteSv = Number(stRow?.sv) || 0;
        const remoteOv = Number(stRow?.ov) || 0;

        if (groupsToSave.length || catalogMeta) {
          const sortedGroups = groupsToSave
            .sort((a, b) => (a.__order ?? 0) - (b.__order ?? 0))
            .map(({ __order, ...rest }) => rest);
          const nextGv = Number(catalogMeta?.gv ?? versionsDoc?.gv ?? remoteGv) || 0;
          const existingGroups = await fetchAllRows('product_groups', 'id');
          const remoteGroupIds = new Set(existingGroups.map((r: any) => String(r.id)));
          const localGroupIds = new Set(sortedGroups.map((g: any) => String(g?.id || '')).filter(Boolean));
          const setsDiffer =
            remoteGroupIds.size !== localGroupIds.size ||
            [...localGroupIds].some((id) => !remoteGroupIds.has(id));
          if (!stRow || nextGv > remoteGv || setsDiffer) {
            await syncCatalogToSupabase(catalogMeta?.empty ? [] : sortedGroups, nextGv);
          }
        }

        if (settingsDoc && typeof settingsDoc === 'object' && Object.keys(settingsDoc).length > 0) {
          const nextGv = Number(versionsDoc?.gv ?? remoteGv) || 0;
          const nextSv = Number(versionsDoc?.sv ?? remoteSv) || 0;
          const nextOv = Number(versionsDoc?.ov ?? remoteOv) || 0;
          if (!stRow || nextSv >= remoteSv) {
            const payloadShared: any = {
              gv: Math.max(remoteGv, nextGv),
              sv: Math.max(remoteSv, nextSv),
              ov: Math.max(remoteOv, nextOv),
              mv: Number(stRow?.mv) || 0,
              pv: Number(stRow?.pv) || 0,
              settings: settingsDoc
            };
            await saveSettingsAndVersionsToSupabase(payloadShared);
          }
        } else if (versionsDoc && stRow) {
          // Only version counters changed (e.g. an order or catalog change); NEVER overwrite store_settings columns with an empty object
          const nextGv = Math.max(remoteGv, Number(versionsDoc?.gv ?? remoteGv) || 0);
          const nextSv = Math.max(remoteSv, Number(versionsDoc?.sv ?? remoteSv) || 0);
          const nextOv = Math.max(remoteOv, Number(versionsDoc?.ov ?? remoteOv) || 0);
          if (nextGv > remoteGv || nextSv > remoteSv || nextOv > remoteOv) {
            const { error: verErr } = await getSb()
              .from('store_settings')
              .update({ gv: nextGv, sv: nextSv, ov: nextOv, updated_at: new Date().toISOString() })
              .eq('id', 1);
            if (verErr) throw new Error(`store_settings version update failed: ${sanitizeErr(verErr)}`);
          }
        }

        if (Array.isArray(feedbackDoc?.list) && feedbackDoc.list.length) {
          const existing = new Set((await fetchAllRows('product_feedback', 'id')).map((r: any) => String(r.id)));
          for (const f of feedbackDoc.list) {
            if (f?.id && !existing.has(String(f.id))) await upsertFeedbackInSupabase(f);
          }
        }

        if (Array.isArray(promosDoc?.list) && promosDoc.list.length) {
          const existing = new Set((await fetchAllRows('promo_codes', 'id')).map((r: any) => String(r.id)));
          for (const p of promosDoc.list) {
            if (p?.id && !existing.has(String(p.id))) await upsertPromoInSupabase(p, promosDoc.pv);
          }
        }

        if (Array.isArray(salesLedgerDoc?.list) && salesLedgerDoc.list.length) {
          const existing = new Set((await fetchAllRows('sales_ledger', 'id')).map((r: any) => String(r.id)));
          const missing = salesLedgerDoc.list.filter((x: any) => x?.id && !existing.has(String(x.id)));
          if (missing.length) await syncSalesLedgerAndPurgeOrdersInSupabase(salesLedgerDoc.list, []);
        }

        if (Array.isArray(messagesDoc?.list) && messagesDoc.list.length) {
          const existing = new Set((await fetchAllRows('customer_messages', 'id')).map((r: any) => String(r.id)));
          if (messagesDoc.list.some((m: any) => m?.id && !existing.has(String(m.id)))) {
            await syncMessagesToSupabase(messagesDoc.list, messagesDoc.mv);
          }
        }

        if (Array.isArray(reportsDoc?.list) && reportsDoc.list.length) {
          const existing = new Set((await fetchAllRows('customer_reports', 'id')).map((r: any) => String(r.id)));
          if (reportsDoc.list.some((r: any) => r?.id && !existing.has(String(r.id)))) {
            await syncReportsInSupabase(reportsDoc.list);
          }
        }
      },

      async deleteDocs(collection, ids) {
        if (!ids.length) return;
        if (collection === 'groups') {
          for (let i = 0; i < ids.length; i += 200) {
            const chunk = ids.slice(i, i + 200);
            const { error } = await getSb().from('product_groups').delete().in('id', chunk);
            if (error) throw new Error(`product_groups delete failed: ${sanitizeErr(error)}`);
          }
        } else if (collection === 'meta') {
          const ns = ids.map((id) => OPS_META_PREFIX + id);
          for (let i = 0; i < ns.length; i += 200) {
            const chunk = ns.slice(i, i + 200);
            await getSb().from('volatile_security_state').delete().in('namespace', chunk);
          }
        }
      },

      async getDocs(collection) {
        if (collection === 'customers') {
          const [customers, blacklisted_identities] = await Promise.all([
            fetchAllRows('customers'),
            fetchAllRows('blacklisted_identities')
          ]);
          const hyd = reconstructStateFromRows({ customers, blacklisted_identities });
          return hyd.shared.customers.map((c: any) => toDoc('customers', String(c.customerNumber), c, c.updatedAt || c.createdAt));
        }

        if (collection === 'orders') {
          const [orders, order_items] = await Promise.all([
            fetchAllRows('orders'),
            fetchAllRows('order_items')
          ]);
          const hyd = reconstructStateFromRows({ orders, order_items });
          return hyd.shared.orders.map((o: any) => toDoc('orders', String(o.id), o, o.updatedAt || o.createdAt));
        }

        if (collection === 'groups') {
          const [product_groups, products, product_images, product_sizes, product_combo_parts] = await Promise.all([
            fetchAllRows('product_groups'),
            fetchAllRows('products'),
            fetchAllRows('product_images'),
            fetchAllRows('product_sizes'),
            fetchAllRows('product_combo_parts')
          ]);
          const hyd = reconstructStateFromRows({
            product_groups,
            products,
            product_images,
            product_sizes,
            product_combo_parts
          });
          return hyd.shared.groups.map((g: any, i: number) => toDoc('groups', String(g.id), { ...g, __order: i }, g.updatedAt || g.createdAt));
        }

        if (collection === 'trash') {
          const trash_items = await fetchAllRows('trash_items');
          const hyd = reconstructStateFromRows({ trash_items });
          return hyd.trashItems.map((t: any) => toDoc('trash', String(t.id), t, t.purgedAt || t.recoveredAt || t.deletedAt));
        }

        // 'meta'
        const [
          store_settings,
          staff_credentials,
          sales_campaigns,
          product_groups,
          product_feedback,
          sales_ledger,
          promo_codes,
          promo_redemptions,
          customer_messages,
          customer_reports,
          opsMetaRows
        ] = await Promise.all([
          fetchAllRows('store_settings'),
          fetchAllRows('staff_credentials'),
          fetchAllRows('sales_campaigns'),
          fetchAllRows('product_groups', 'id, sort_order'),
          fetchAllRows('product_feedback'),
          fetchAllRows('sales_ledger'),
          fetchAllRows('promo_codes'),
          fetchAllRows('promo_redemptions'),
          fetchAllRows('customer_messages'),
          fetchAllRows('customer_reports'),
          getSb().from('volatile_security_state').select('namespace, payload, updated_at').like('namespace', `${OPS_META_PREFIX}%`).then((r) => r.data || [])
        ]);

        const hyd = reconstructStateFromRows({
          store_settings,
          staff_credentials,
          sales_campaigns,
          product_feedback,
          sales_ledger,
          promo_codes,
          promo_redemptions,
          customer_messages,
          customer_reports
        });

        const out: DurableDoc[] = [];
        const sortedGroupIds = [...product_groups]
          .sort((a: any, b: any) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
          .map((g: any) => String(g.id));
        const stRow = store_settings[0];
        const stUpdated = stRow?.updated_at;

        if (stRow) {
          out.push(toDoc('meta', 'versions', { gv: hyd.shared.gv, sv: hyd.shared.sv, ov: hyd.shared.ov }, stUpdated));
          out.push(toDoc('meta', 'settings', hyd.shared.settings, stUpdated));
          out.push(toDoc('meta', 'catalog', { empty: sortedGroupIds.length === 0, groupIds: sortedGroupIds, gv: hyd.shared.gv }, stUpdated));
        }

        const cRow = staff_credentials[0];
        if (cRow && (cRow.is_owner_configured || cRow.owner_password_hash || cRow.service_passkey_hash || (cRow.mail_user && cRow.mail_app_password))) {
          out.push(toDoc('meta', 'credentials', hyd.credentials, cRow.updated_at));
        }
        if (hyd.shared.messages.length) {
          out.push(toDoc('meta', 'messages', { mv: hyd.shared.mv, list: hyd.shared.messages }));
        }
        if (hyd.shared.reports.length) {
          out.push(toDoc('meta', 'reports', { list: hyd.shared.reports }));
        }
        if (hyd.shared.salesLedger.length) {
          out.push(toDoc('meta', 'salesLedger', { list: hyd.shared.salesLedger }));
        }
        if (hyd.shared.feedback.length) {
          out.push(toDoc('meta', 'feedback', { list: hyd.shared.feedback }));
        }
        if (hyd.shared.promos.length || hyd.shared.pv > 0) {
          out.push(toDoc('meta', 'promos', { pv: hyd.shared.pv, list: hyd.shared.promos }));
        }

        for (const r of opsMetaRows) {
          const id = String(r.namespace || '').slice(OPS_META_PREFIX.length);
          if (!id) continue;
          const p = r.payload || {};
          const json = typeof p.json === 'string' ? p.json : JSON.stringify(p);
          out.push({
            collection: 'meta',
            id,
            json,
            hash: typeof p.hash === 'string' ? p.hash : sha1(json),
            updatedAt: p.updatedAt || r.updated_at || new Date().toISOString()
          });
        }
        return out;
      },

      async getDoc(collection, id) {
        if (collection === 'meta') {
          if (id === 'versions') {
            const { data, error } = await getSb().from('store_settings').select('gv, sv, ov, updated_at').eq('id', 1).maybeSingle();
            if (error) throw new Error(`store_settings query failed: ${sanitizeErr(error)}`);
            if (!data) return null;
            return toDoc('meta', 'versions', { gv: Number(data.gv) || 0, sv: Number(data.sv) || 0, ov: Number(data.ov) || 0 }, data.updated_at);
          }
          if (id === 'credentials') {
            const { data, error } = await getSb().from('staff_credentials').select('*').eq('id', 1).maybeSingle();
            if (error) throw new Error(`staff_credentials query failed: ${sanitizeErr(error)}`);
            if (!data) return null;
            const hasCreds = Boolean(
              data.is_owner_configured ||
              data.owner_password_hash ||
              data.service_passkey_hash ||
              (data.mail_user && data.mail_app_password)
            );
            if (!hasCreds) return null;
            const hyd = reconstructStateFromRows({ staff_credentials: [data] });
            return toDoc('meta', 'credentials', hyd.credentials, data.updated_at);
          }
          const { data, error } = await getSb()
            .from('volatile_security_state')
            .select('payload, updated_at')
            .eq('namespace', OPS_META_PREFIX + id)
            .maybeSingle();
          if (error) throw new Error(`ops meta query failed: ${sanitizeErr(error)}`);
          if (data) {
            const p: any = data.payload || {};
            const json = typeof p.json === 'string' ? p.json : JSON.stringify(p);
            return {
              collection: 'meta',
              id,
              json,
              hash: typeof p.hash === 'string' ? p.hash : sha1(json),
              updatedAt: p.updatedAt || data.updated_at || new Date().toISOString()
            };
          }
          const allMeta = await store.getDocs('meta');
          return allMeta.find((d) => d.id === id) || null;
        }

        const docs = await store.getDocs(collection);
        return docs.find((d) => d.id === id) || null;
      },

      async countDocs(collection) {
        if (collection === 'customers') return (await probeTableCount(getSb(), 'customers')).count ?? 0;
        if (collection === 'orders') return (await probeTableCount(getSb(), 'orders')).count ?? 0;
        if (collection === 'groups') return (await probeTableCount(getSb(), 'product_groups')).count ?? 0;
        if (collection === 'trash') return (await probeTableCount(getSb(), 'trash_items')).count ?? 0;
        const { count } = await getSb()
          .from('volatile_security_state')
          .select('*', { count: 'exact' })
          .like('namespace', `${OPS_META_PREFIX}%`)
          .limit(0);
        return (count ?? 0) + 3;
      },

      async putFile(name, data) {
        if (isValidProductImageName(name)) {
          await uploadProductImageNow(name, data);
          return;
        }
        if (SAFE_PROFILE_SNAP_RE.test(name)) {
          const { error } = await getSb().storage.from(OPS_BACKUPS_BUCKET).upload(`profile-snapshots/${name}`, data, {
            contentType: 'application/octet-stream',
            cacheControl: '3600',
            upsert: true
          });
          if (error) throw new Error(`profile snapshot upload failed: ${sanitizeErr(error)}`);
          return;
        }
        throw new Error('Invalid cloud file name.');
      },

      async getFile(name) {
        if (isValidProductImageName(name)) {
          const { data, error } = await getSb().storage.from(PRODUCT_IMAGES_BUCKET).download(name);
          if (error || !data) return null;
          const buf = Buffer.from(await data.arrayBuffer());
          return buf.length > 0 ? buf : null;
        }
        if (SAFE_PROFILE_SNAP_RE.test(name)) {
          const { data, error } = await getSb().storage.from(OPS_BACKUPS_BUCKET).download(`profile-snapshots/${name}`);
          if (error || !data) return null;
          const buf = Buffer.from(await data.arrayBuffer());
          return buf.length > 0 ? buf : null;
        }
        return null;
      },

      async listFiles() {
        const names: string[] = [];
        try {
          const imgs = await listBucketEntries(PRODUCT_IMAGES_BUCKET, '');
          for (const it of imgs) {
            if (it?.id && isValidProductImageName(it.name)) names.push(it.name);
          }
        } catch { /* best effort */ }
        try {
          const snaps = await listBucketEntries(OPS_BACKUPS_BUCKET, 'profile-snapshots');
          for (const it of snaps) {
            if (it?.id && SAFE_PROFILE_SNAP_RE.test(it.name)) names.push(it.name);
          }
        } catch { /* best effort */ }
        return names;
      },

      async deleteFile(name) {
        if (isValidProductImageName(name)) {
          await deleteProductImages([name]);
          return;
        }
        if (SAFE_PROFILE_SNAP_RE.test(name)) {
          await getSb().storage.from(OPS_BACKUPS_BUCKET).remove([`profile-snapshots/${name}`]);
        }
      },

      async putBackup(name, data) {
        if (!isValidBackupName(name)) throw new Error('Invalid backup filename.');
        const { error } = await getSb().storage.from(OPS_BACKUPS_BUCKET).upload(name, data, {
          contentType: 'application/gzip',
          cacheControl: '3600',
          upsert: true
        });
        if (error) throw new Error(`ops-backups upload failed: ${sanitizeErr(error)}`);
      },

      async getBackup(name) {
        if (!isValidBackupName(name)) return null;
        const { data, error } = await getSb().storage.from(OPS_BACKUPS_BUCKET).download(name);
        if (error || !data) return null;
        const buf = Buffer.from(await data.arrayBuffer());
        return buf.length > 0 ? buf : null;
      },

      async listBackups(): Promise<BackupFileInfo[]> {
        const entries = await listBucketEntries(OPS_BACKUPS_BUCKET, '');
        return entries
          .filter((it) => it?.id && isValidBackupName(it.name))
          .map((it) => ({
            name: String(it.name),
            size: Number(it.metadata?.size || 0),
            updatedAt: String(it.updated_at || it.created_at || new Date().toISOString())
          }));
      },

      async deleteBackup(name) {
        if (!isValidBackupName(name)) return;
        const { error } = await getSb().storage.from(OPS_BACKUPS_BUCKET).remove([name]);
        if (error) throw new Error(`ops-backups delete failed: ${sanitizeErr(error)}`);
      }
    };

    return { store };
  } catch (e: any) {
    return { error: 'Supabase durable store could not start: ' + sanitizeErr(e) };
  }
};
