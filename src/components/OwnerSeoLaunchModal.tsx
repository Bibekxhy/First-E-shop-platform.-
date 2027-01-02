import React, { useEffect, useMemo, useState } from 'react';
import {
  Globe,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  Sparkles,
  FileCode2,
  ShoppingBag,
  Rocket,
  Monitor,
  Smartphone,
  Pencil,
  ShieldCheck,
  Star
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { OwnerToolShell, CLOSE_ALL_OWNER_TOOLS_EVENT } from './OwnerToolShell';
import type { ProductItem, StoreSeoSettings } from '../types/store';
import {
  auditStoreSeo,
  defaultHomepageSeoDescription,
  defaultHomepageSeoKeywords,
  defaultHomepageSeoTitle,
  isCustomHttpsDomain,
  type CatalogSeoAuditReport
} from '../utils/seoAudit';
import { resolveProductSlug } from '../utils/productSlug';
import { itemCategoryId } from '../data/categories';
import { SHOP } from '../shopConfig';

export const OPEN_OWNER_SEO_EVENT = 'np-open-owner-seo';

type SeoTab = 'identity' | 'preview' | 'audit' | 'launch';

interface ServerSeoAuditResponse {
  ok: boolean;
  origin: string;
  appUrl: string;
  gscVerified: boolean;
  categoriesCount: number;
  endpoints: {
    robots: string;
    llmsTxt?: string;
    sitemap: string;
    shoppingFeed: string;
    storefrontOg: string;
  };
  report: CatalogSeoAuditReport;
}

function extractClientGscToken(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /content\s*=\s*["']([^"']+)["']/i.exec(s);
  return (m ? m[1] : s).trim();
}

export const OwnerSeoLaunchModal: React.FC<{ initialOpen?: boolean }> = ({ initialOpen = false }) => {
  const {
    isOwnerLoggedIn,
    groups,
    settings,
    updateSettings,
    setEditingItem,
    getPriceInfo,
    categories
  } = useStore();

  const [isOpen, setIsOpen] = useState(Boolean(initialOpen));
  const [activeTab, setActiveTab] = useState<SeoTab>('identity');
  const [serverAudit, setServerAudit] = useState<ServerSeoAuditResponse | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Editable SEO draft
  const [canonicalBaseUrl, setCanonicalBaseUrl] = useState('');
  const [customDomainsInput, setCustomDomainsInput] = useState('');
  const [siteTitle, setSiteTitle] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [keywords, setKeywords] = useState('');
  const [titleSuffix, setTitleSuffix] = useState('');
  const [gscInput, setGscInput] = useState('');
  const [returnDays, setReturnDays] = useState<number>(7);
  const [deliveryMinDays, setDeliveryMinDays] = useState<number>(1);
  const [deliveryMaxDays, setDeliveryMaxDays] = useState<number>(4);
  const [launchChecklist, setLaunchChecklist] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Preview tab controls
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewTarget, setPreviewTarget] = useState<string>('__home__');

  // Audit tab filter
  const [auditSearch, setAuditSearch] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const onOpen = () => {
      if (isOwnerLoggedIn) setIsOpen(true);
    };
    const onCloseAll = () => setIsOpen(false);
    window.addEventListener(OPEN_OWNER_SEO_EVENT, onOpen);
    window.addEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    return () => {
      window.removeEventListener(OPEN_OWNER_SEO_EVENT, onOpen);
      window.removeEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    };
  }, [isOwnerLoggedIn]);

  // Sync draft fields whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const seo = settings?.seo || {};
    setCanonicalBaseUrl(seo.canonicalBaseUrl || '');
    setCustomDomainsInput(Array.isArray(seo.customDomains) ? seo.customDomains.join(', ') : '');
    setSiteTitle(seo.siteTitle || '');
    setMetaDescription(seo.metaDescription || '');
    setKeywords(seo.keywords || '');
    setTitleSuffix(seo.titleSuffix || '');
    setGscInput(seo.googleSiteVerification || '');
    setReturnDays(typeof seo.returnDays === 'number' ? seo.returnDays : 7);
    setDeliveryMinDays(typeof seo.deliveryMinDays === 'number' ? seo.deliveryMinDays : 1);
    setDeliveryMaxDays(typeof seo.deliveryMaxDays === 'number' ? seo.deliveryMaxDays : 4);
    setLaunchChecklist(seo.launchChecklist ? { ...seo.launchChecklist } : {});
    setSaveFeedback(null);
  }, [isOpen, settings]);

  const fetchServerAudit = async () => {
    setLoadingAudit(true);
    try {
      const headers: Record<string, string> = {};
      try {
        const tok = sessionStorage.getItem('np_session_token');
        if (tok) headers.Authorization = `Bearer ${tok}`;
      } catch { /* ignore storage access errors */ }
      const res = await fetch('/api/owner/seo/audit', {
        headers,
        credentials: 'include',
        cache: 'no-store'
      });
      if (res.ok) {
        const data = (await res.json()) as ServerSeoAuditResponse;
        if (data?.ok) setServerAudit(data);
      }
    } catch {
      /* client fallback audit still renders cleanly */
    } finally {
      setLoadingAudit(false);
    }
  };

  useEffect(() => {
    if (isOpen && isOwnerLoggedIn) {
      void fetchServerAudit();
    }
  }, [isOpen, isOwnerLoggedIn]);

  const allProducts = useMemo(() => {
    const out: Array<{ item: ProductItem; groupId: string; slug: string; categoryId: string }> = [];
    const flat = groups.flatMap((g) => g.items || []);
    for (const g of groups) {
      for (const item of g.items || []) {
        if (!item?.id) continue;
        out.push({
          item,
          groupId: g.id,
          slug: resolveProductSlug(item, flat),
          categoryId: itemCategoryId(item, g)
        });
      }
    }
    return out;
  }, [groups]);

  const parsedCustomDomains = useMemo(
    () =>
      customDomainsInput
        .split(/[\s,;]+/)
        .map((s) => s.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase())
        .filter(Boolean),
    [customDomainsInput]
  );

  const previewSettings = useMemo(() => {
    const cleanToken = extractClientGscToken(gscInput);
    const nextSeo: StoreSeoSettings = {
      ...(settings?.seo || {}),
      canonicalBaseUrl: canonicalBaseUrl.trim(),
      customDomains: parsedCustomDomains,
      siteTitle: siteTitle.trim(),
      metaDescription: metaDescription.trim(),
      keywords: keywords.trim(),
      titleSuffix: titleSuffix.trim(),
      googleSiteVerification: cleanToken,
      returnDays,
      deliveryMinDays,
      deliveryMaxDays,
      launchChecklist
    };
    return {
      ...settings,
      seo: nextSeo
    };
  }, [settings, canonicalBaseUrl, parsedCustomDomains, siteTitle, metaDescription, keywords, titleSuffix, gscInput, returnDays, deliveryMinDays, deliveryMaxDays, launchChecklist]);

  const effectiveOrigin = useMemo(() => {
    const trimmed = canonicalBaseUrl.trim();
    if (trimmed) {
      try {
        const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
        if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
      } catch { /* fall through */ }
    }
    if (serverAudit?.origin) return serverAudit.origin;
    if (typeof window !== 'undefined') return window.location.origin;
    return 'https://yourshop.com.np';
  }, [canonicalBaseUrl, serverAudit?.origin]);

  const displayDomain = useMemo(() => {
    try {
      return new URL(effectiveOrigin).hostname;
    } catch {
      return effectiveOrigin.replace(/^https?:\/\//, '');
    }
  }, [effectiveOrigin]);

  const liveAudit = useMemo(() => {
    return auditStoreSeo({
      groups,
      settings: previewSettings,
      origin: effectiveOrigin,
      appUrl: serverAudit?.appUrl || ''
    });
  }, [groups, previewSettings, effectiveOrigin, serverAudit?.appUrl]);

  const filteredFlagged = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return liveAudit.flaggedProducts;
    return liveAudit.flaggedProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.issues.some((i) => i.toLowerCase().includes(q))
    );
  }, [liveAudit.flaggedProducts, auditSearch]);

  const handleSave = async (overrideChecklist?: Record<string, boolean>) => {
    setSaving(true);
    setSaveFeedback(null);
    const cleanedToken = extractClientGscToken(gscInput);
    const nextSeo: StoreSeoSettings = {
      canonicalBaseUrl: canonicalBaseUrl.trim(),
      customDomains: parsedCustomDomains,
      siteTitle: siteTitle.trim(),
      metaDescription: metaDescription.trim(),
      keywords: keywords.trim(),
      titleSuffix: titleSuffix.trim(),
      googleSiteVerification: cleanedToken,
      returnDays: Math.max(0, Math.min(90, Number(returnDays) || 0)),
      deliveryMinDays: Math.max(0, Math.min(30, Number(deliveryMinDays) || 0)),
      deliveryMaxDays: Math.max(
        Math.max(0, Math.min(30, Number(deliveryMinDays) || 0)),
        Math.min(60, Number(deliveryMaxDays) || 1)
      ),
      launchChecklist: overrideChecklist ?? launchChecklist
    };
    try {
      await updateSettings({ seo: nextSeo });
      if (cleanedToken !== gscInput.trim() && cleanedToken) {
        setGscInput(cleanedToken);
      }
      setSaveFeedback({ tone: 'ok', text: 'SEO & custom domain settings saved to the live database.' });
      void fetchServerAudit();
    } catch {
      setSaveFeedback({ tone: 'err', text: 'Could not save SEO settings. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  const toggleChecklistItem = (key: string) => {
    const next = { ...launchChecklist, [key]: !launchChecklist[key] };
    setLaunchChecklist(next);
    void handleSave(next);
  };

  const copyText = (key: string, value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value).then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
      });
    }
  };

  const handleFixProduct = (productId: string) => {
    const found = allProducts.find((p) => p.item.id === productId);
    if (!found) return;
    setIsOpen(false);
    setEditingItem(found.item);
  };

  if (!isOpen || !isOwnerLoggedIn) return null;

  const effectiveTitle = defaultHomepageSeoTitle(previewSettings);
  const effectiveDesc = defaultHomepageSeoDescription(previewSettings);
  const effectiveKeywords = defaultHomepageSeoKeywords(previewSettings);
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const customDomainActive = isCustomHttpsDomain(serverAudit?.appUrl || effectiveOrigin);
  const gscActive = Boolean(extractClientGscToken(gscInput) || serverAudit?.gscVerified);
  const endpoints = serverAudit?.endpoints || {
    robots: `${effectiveOrigin}/robots.txt`,
    llmsTxt: `${effectiveOrigin}/llms.txt`,
    sitemap: `${effectiveOrigin}/sitemap.xml`,
    shoppingFeed: `${effectiveOrigin}/feeds/google-shopping.xml`,
    storefrontOg: `${effectiveOrigin}/api/og/storefront.jpg?v=4`
  };

  // Selected SERP preview data
  const selectedPreviewProd =
    previewTarget !== '__home__' ? allProducts.find((p) => p.item.id === previewTarget) : null;
  const previewPriceInfo = selectedPreviewProd
    ? getPriceInfo(selectedPreviewProd.item)
    : null;
  const previewTitle = selectedPreviewProd
    ? `${selectedPreviewProd.item.name} — Rs. ${Math.round(previewPriceInfo?.price || selectedPreviewProd.item.price).toLocaleString('en-US')} | ${titleSuffix.trim() || shopName}`
    : effectiveTitle;
  const previewDesc = selectedPreviewProd
    ? (selectedPreviewProd.item.description?.trim()
        ? `${selectedPreviewProd.item.description.trim()} — Rs. ${Math.round(previewPriceInfo?.price || selectedPreviewProd.item.price).toLocaleString('en-US')} at ${shopName}.`
        : `${selectedPreviewProd.item.name} — Rs. ${Math.round(previewPriceInfo?.price || selectedPreviewProd.item.price).toLocaleString('en-US')}. Available for fast delivery across Nepal. Shop at ${shopName}.`)
    : effectiveDesc;
  const previewBreadcrumb = selectedPreviewProd
    ? `${displayDomain} › product › ${selectedPreviewProd.slug}`
    : `${displayDomain}`;

  const scoreTone =
    liveAudit.score >= 85
      ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900'
      : liveAudit.score >= 65
        ? 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900'
        : 'text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900';

  const launchSteps = [
    {
      id: 'custom_domain',
      auto: customDomainActive,
      title: 'Point custom HTTPS domain & set APP_URL',
      detail: customDomainActive
        ? `Canonical domain active: ${serverAudit?.appUrl || effectiveOrigin}`
        : 'Connect your .com / .com.np domain with HTTPS and set the APP_URL environment variable to that exact URL.'
    },
    {
      id: 'gsc_verify',
      auto: gscActive,
      title: 'Verify site ownership in Google Search Console',
      detail: gscActive
        ? 'Google HTML verification meta tag is live on homepage, categories, and product pages.'
        : 'Open search.google.com/search-console, choose HTML Tag verification, paste the code in the Identity tab, and click Verify.'
    },
    {
      id: 'gsc_sitemap',
      auto: false,
      title: 'Submit /sitemap.xml in Google Search Console',
      detail: `Paste ${endpoints.sitemap} under Sitemaps in Google Search Console so Google indexes every category and product photo.`
    },
    {
      id: 'merchant_center',
      auto: false,
      title: 'Connect Google Shopping feed in Google Merchant Center',
      detail: `Create a free account at merchants.google.com and add ${endpoints.shoppingFeed} as a scheduled fetch to appear in Google Product Search & Free Listings.`
    },
    {
      id: 'business_profile',
      auto: false,
      title: 'Register Google Business Profile (Nepal Local Search & Maps)',
      detail: 'Add your shop name, Nepal service area/location, phone, website URL, and product photos at business.google.com.'
    },
    {
      id: 'catalog_quality',
      auto:
        liveAudit.summary.totalProducts > 0 &&
        liveAudit.summary.withPhoto === liveAudit.summary.totalProducts &&
        liveAudit.summary.withGoodDescription >= Math.ceil(liveAudit.summary.totalProducts * 0.8),
      title: 'Ensure every product has a clear title, photo, and description',
      detail: `${liveAudit.summary.withPhoto}/${liveAudit.summary.totalProducts} photos ready · ${liveAudit.summary.withGoodDescription}/${liveAudit.summary.totalProducts} detailed descriptions.`
    }
  ];

  return (
    <OwnerToolShell
      toolId="google_seo"
      title="Google SEO & Launch"
      subtitle="Rank your storefront & products on Google Search and Google Shopping"
      icon={<Globe size={18} />}
      iconTone="emerald"
      maxWidthClass="max-w-4xl"
      ariaLabel="Google SEO and Launch Center"
      dialogTestId="owner-seo-launch-modal"
      onClose={() => setIsOpen(false)}
      headerActions={
        <button
          type="button"
          onClick={() => void fetchServerAudit()}
          disabled={loadingAudit}
          title="Refresh live SEO audit"
          className="h-9 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={13} className={loadingAudit ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      }
      footer={
        activeTab === 'identity' ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="text-xs min-h-[18px]">
              {saveFeedback ? (
                <span
                  className={
                    saveFeedback.tone === 'ok'
                      ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                      : 'text-rose-600 dark:text-rose-400 font-medium'
                  }
                >
                  {saveFeedback.text}
                </span>
              ) : (
                <span className="text-zinc-500 dark:text-zinc-400">
                  Changes apply immediately to SSR HTML, sitemap, and Google Shopping feed.
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors shrink-0"
            >
              {saving ? 'Saving…' : 'Save SEO Settings'}
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="p-4 sm:p-6 space-y-5">
        {/* Top Score & Readiness Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className={`rounded-xl border p-3 ${scoreTone}`}>
            <p className="text-[11px] font-semibold opacity-80">SEO Readiness</p>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-2xl font-extrabold tracking-tight">{liveAudit.score}%</span>
              <span className="text-[11px] font-semibold">{liveAudit.grade}</span>
            </div>
          </div>
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3">
            <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Indexable Pages</p>
            <p className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-1">
              {1 + (serverAudit?.categoriesCount ?? categories.length) + liveAudit.summary.totalProducts}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              {categories.length} categories · {liveAudit.summary.totalProducts} products
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3">
            <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Search Console</p>
            <div className="flex items-center gap-1.5 mt-1.5">
              {gscActive ? (
                <>
                  <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Tag Active</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">Not Verified</span>
                </>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
              {customDomainActive ? displayDomain : 'Awaiting custom domain'}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3">
            <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Shopping Feed Ready</p>
            <p className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-1">
              {liveAudit.summary.withPhoto}/{liveAudit.summary.totalProducts}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              {liveAudit.summary.flaggedCount > 0
                ? `${liveAudit.summary.flaggedCount} need attention`
                : 'All products healthy'}
            </p>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {[
            { id: 'identity' as SeoTab, label: 'Search Identity & Tag', icon: ShieldCheck },
            { id: 'preview' as SeoTab, label: 'Google Preview', icon: Search },
            { id: 'audit' as SeoTab, label: `Product Audit (${liveAudit.summary.flaggedCount})`, icon: Sparkles },
            { id: 'launch' as SeoTab, label: 'Feeds & Launch Steps', icon: Rocket }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 min-w-fit h-9 px-3 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-50 font-semibold shadow-2xs border border-zinc-200/80 dark:border-zinc-800'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 font-medium'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: SEARCH IDENTITY & GSC VERIFICATION */}
        {activeTab === 'identity' && (
          <div className="space-y-4">
            {/* Google Search Console Verification Card */}
            {/* Custom Live Domain Protection */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-3">
              <div>
                <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <Globe size={14} className="text-emerald-600 dark:text-emerald-400" />
                  <span>Live Custom Domains (Protected Across Republishes)</span>
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Stored directly in your live database so republishing from AI Studio never resets your custom domain for SEO, sitemaps, emails, or payment links.
                </p>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Primary Custom Domain
                  </label>
                  <input
                    type="text"
                    value={canonicalBaseUrl}
                    onChange={(e) => setCanonicalBaseUrl(e.target.value)}
                    placeholder="https://www.yourshop.com.np"
                    className="w-full h-10 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Additional Allowed Domains (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={customDomainsInput}
                    onChange={(e) => setCustomDomainsInput(e.target.value)}
                    placeholder="yourshop.com.np, shop.yourbrand.com"
                    className="w-full h-10 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400" />
                    <span>Google Search Console Verification</span>
                  </h3>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">
                    Paste either the verification token or the full <code className="font-mono">&lt;meta name=&quot;google-site-verification&quot; ... /&gt;</code> tag from Google Search Console.
                  </p>
                </div>
                {extractClientGscToken(gscInput) && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-semibold shrink-0">
                    Valid Token
                  </span>
                )}
              </div>
              <input
                type="text"
                value={gscInput}
                onChange={(e) => setGscInput(e.target.value)}
                placeholder='e.g. google-site-verification token or full <meta ...> tag'
                className="w-full h-10 px-3 rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500"
              />
            </div>

            {/* Homepage SEO Metadata */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Homepage &amp; Storefront Search Metadata
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setSiteTitle('');
                    setMetaDescription('');
                    setKeywords('');
                    setTitleSuffix('');
                  }}
                  className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                >
                  Use smart Nepal defaults
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <label className="font-semibold text-zinc-700 dark:text-zinc-300">Homepage Google Title</label>
                  <span className={effectiveTitle.length > 65 ? 'text-amber-600 font-semibold' : 'text-zinc-400'}>
                    {effectiveTitle.length} / 60 chars recommended
                  </span>
                </div>
                <input
                  type="text"
                  value={siteTitle}
                  onChange={(e) => setSiteTitle(e.target.value)}
                  maxLength={110}
                  placeholder={defaultHomepageSeoTitle({ ...settings, seo: undefined })}
                  className="w-full h-10 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <label className="font-semibold text-zinc-700 dark:text-zinc-300">Homepage Meta Description</label>
                  <span className={effectiveDesc.length > 160 ? 'text-amber-600 font-semibold' : 'text-zinc-400'}>
                    {effectiveDesc.length} / 160 chars recommended
                  </span>
                </div>
                <textarea
                  rows={3}
                  value={metaDescription}
                  onChange={(e) => setMetaDescription(e.target.value)}
                  maxLength={220}
                  placeholder={defaultHomepageSeoDescription({ ...settings, seo: undefined })}
                  className="w-full p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500 resize-none"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Nepal Focus Keywords (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={keywords}
                    onChange={(e) => setKeywords(e.target.value)}
                    maxLength={300}
                    placeholder={effectiveKeywords}
                    className="w-full h-10 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Product &amp; Category Brand Suffix
                  </label>
                  <input
                    type="text"
                    value={titleSuffix}
                    onChange={(e) => setTitleSuffix(e.target.value)}
                    maxLength={60}
                    placeholder={shopName}
                    className="w-full h-10 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>

            {/* Google Product Rich Snippet Shipping & Return Schema */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-3">
              <div>
                <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Google Product Rich Results (Nepal Shipping &amp; Returns)
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Included automatically in every product&apos;s Schema.org Offer so Google displays delivery and return details in search results.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Min Delivery (days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={deliveryMinDays}
                    onChange={(e) => setDeliveryMinDays(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full h-9 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Max Delivery (days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={deliveryMaxDays}
                    onChange={(e) => setDeliveryMaxDays(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full h-9 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    Return Window (days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={returnDays}
                    onChange={(e) => setReturnDays(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full h-9 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LIVE GOOGLE SERP PREVIEW */}
        {activeTab === 'preview' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <label className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 shrink-0">
                  Preview page:
                </label>
                <select
                  value={previewTarget}
                  onChange={(e) => setPreviewTarget(e.target.value)}
                  className="flex-1 max-w-sm h-9 px-3 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs outline-none"
                >
                  <option value="__home__">Storefront Homepage (/)</option>
                  {allProducts.slice(0, 60).map((p) => (
                    <option key={p.item.id} value={p.item.id}>
                      Product: {p.item.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewDevice('desktop')}
                  className={`h-8 px-2.5 rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer ${
                    previewDevice === 'desktop'
                      ? 'bg-white dark:bg-zinc-950 font-semibold text-zinc-900 dark:text-zinc-100 shadow-2xs'
                      : 'text-zinc-500'
                  }`}
                >
                  <Monitor size={13} />
                  <span>Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('mobile')}
                  className={`h-8 px-2.5 rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer ${
                    previewDevice === 'mobile'
                      ? 'bg-white dark:bg-zinc-950 font-semibold text-zinc-900 dark:text-zinc-100 shadow-2xs'
                      : 'text-zinc-500'
                  }`}
                >
                  <Smartphone size={13} />
                  <span>Mobile</span>
                </button>
              </div>
            </div>

            {/* Simulated Google Search Result Card */}
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-4 sm:p-6 flex justify-center">
              <div
                className={`w-full rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 shadow-xs space-y-1.5 ${
                  previewDevice === 'mobile' ? 'max-w-[380px]' : 'max-w-[620px]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                    {shopName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">{shopName}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{previewBreadcrumb}</p>
                  </div>
                </div>

                <h4 className="text-base sm:text-lg font-medium text-[#1a0dab] dark:text-blue-400 leading-snug pt-0.5">
                  {previewTitle.length > 64 ? `${previewTitle.slice(0, 62)}…` : previewTitle}
                </h4>

                {selectedPreviewProd && previewPriceInfo && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400 pt-0.5">
                    <span className="inline-flex items-center gap-0.5 text-amber-500 font-medium">
                      <Star size={12} className="fill-current" />
                      <span>Rich Product Snippet</span>
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                      NPR {Math.round(previewPriceInfo.price).toLocaleString('en-US')}
                    </span>
                    <span>·</span>
                    <span className={selectedPreviewProd.item.isOutOfStock ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}>
                      {selectedPreviewProd.item.isOutOfStock ? 'Out of stock' : 'In stock'}
                    </span>
                    <span>·</span>
                    <span>{deliveryMinDays}–{deliveryMaxDays} day Nepal delivery</span>
                    {returnDays > 0 && (
                      <>
                        <span>·</span>
                        <span>{returnDays}-day returns</span>
                      </>
                    )}
                  </div>
                )}

                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {previewDesc.length > 160 ? `${previewDesc.slice(0, 157)}…` : previewDesc}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 text-xs text-zinc-600 dark:text-zinc-400 space-y-1">
              <p className="font-semibold text-zinc-800 dark:text-zinc-200">Built-in Schema.org Structured Data Active</p>
              <p>
                Homepage emits <code className="font-mono">ClothingStore</code>, <code className="font-mono">WebSite (SearchAction)</code>, and <code className="font-mono">ItemList</code>. Category pages emit <code className="font-mono">CollectionPage</code> + <code className="font-mono">BreadcrumbList</code>. Product pages emit <code className="font-mono">Product</code>, <code className="font-mono">Offer</code> (NPR + Nepal shipping + returns), <code className="font-mono">AggregateRating</code>, and <code className="font-mono">Review</code>.
              </p>
            </div>
          </div>
        )}

        {/* TAB 3: CATALOG SEO HEALTH AUDIT */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-2.5">
              {liveAudit.checks.map((chk) => (
                <div
                  key={chk.id}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 flex items-start gap-2.5"
                >
                  {chk.status === 'pass' ? (
                    <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : chk.status === 'warn' ? (
                    <AlertTriangle size={16} className="text-amber-500 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle size={16} className="text-rose-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{chk.label}</p>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">{chk.detail}</p>
                    {chk.tip && (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">{chk.tip}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Flagged products needing attention */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    Products with SEO Opportunities ({liveAudit.flaggedProducts.length})
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Click Fix to open the product editor and add missing descriptions, photos, or descriptive titles.
                  </p>
                </div>
                {liveAudit.flaggedProducts.length > 0 && (
                  <div className="h-8 px-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center gap-1.5 w-full sm:w-56">
                    <Search size={13} className="text-zinc-400 shrink-0" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Filter products..."
                      className="w-full bg-transparent text-xs outline-none"
                    />
                  </div>
                )}
              </div>

              {filteredFlagged.length === 0 ? (
                <div className="p-8 text-center space-y-1.5">
                  <CheckCircle2 size={22} className="mx-auto text-emerald-600 dark:text-emerald-400" />
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {liveAudit.summary.totalProducts === 0
                      ? 'No products added yet'
                      : 'All products look well-optimized for Google!'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-72 overflow-y-auto">
                  {filteredFlagged.slice(0, 40).map((item) => (
                    <div
                      key={item.productId}
                      className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {item.name}
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                            Score {item.score}%
                          </span>
                        </div>
                        <ul className="space-y-0.5">
                          {item.issues.map((issue, idx) => (
                            <li key={idx} className="text-[11px] text-amber-700 dark:text-amber-400">
                              • {issue}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleFixProduct(item.productId)}
                        className="h-8 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer hover:opacity-90"
                      >
                        <Pencil size={12} />
                        <span>Fix</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: LIVE FEEDS & LAUNCH CHECKLIST */}
        {activeTab === 'launch' && (
          <div className="space-y-4">
            {/* Live Crawlable Endpoints */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-3">
              <div>
                <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Live Google Discovery Endpoints (Auto-Updated)
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Copy these URLs directly into Google Search Console and Google Merchant Center after deploying to your custom domain.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5">
                {[
                  {
                    key: 'sitemap',
                    label: 'XML Sitemap + Product Images',
                    sub: 'Submit in Google Search Console → Sitemaps',
                    url: endpoints.sitemap,
                    icon: FileCode2
                  },
                  {
                    key: 'shopping',
                    label: 'Google Merchant Center Feed (NPR)',
                    sub: 'Add in Google Merchant Center → Products → Feeds',
                    url: endpoints.shoppingFeed,
                    icon: ShoppingBag
                  },
                  {
                    key: 'robots',
                    label: 'Robots.txt (Google, Bing & AI Bots)',
                    sub: 'Allows Googlebot, Bing, ChatGPT, Gemini, Claude & Perplexity',
                    url: endpoints.robots,
                    icon: Globe
                  },
                  {
                    key: 'llms',
                    label: 'AI Search Guide (/llms.txt)',
                    sub: 'Structured catalog summary for ChatGPT, Claude, Gemini & Perplexity',
                    url: endpoints.llmsTxt || `${effectiveOrigin}/llms.txt`,
                    icon: Sparkles
                  },
                  {
                    key: 'og',
                    label: 'Storefront Social & Discover Banner',
                    sub: '1200×630 JPEG OpenGraph preview image',
                    url: endpoints.storefrontOg,
                    icon: Sparkles
                  }
                ].map((ep) => {
                  const Icon = ep.icon;
                  const copied = copiedKey === ep.key;
                  return (
                    <div
                      key={ep.key}
                      className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                            <Icon size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span className="truncate">{ep.label}</span>
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">{ep.sub}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <code className="flex-1 min-w-0 truncate px-2 py-1 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-[11px] font-mono text-zinc-700 dark:text-zinc-300">
                          {ep.url}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(ep.key, ep.url)}
                          className="h-7 px-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                          <span>{copied ? 'Copied' : 'Copy'}</span>
                        </button>
                        <a
                          href={ep.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open endpoint in new tab"
                          className="w-7 h-7 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300 shrink-0"
                        >
                          <ExternalLink size={12} />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Interactive Pre & Post-Deploy Launch Checklist */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
                <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  Google Top-Ranking Launch Checklist
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Complete these steps right after deploying your custom HTTPS domain.
                </p>
              </div>
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {launchSteps.map((step) => {
                  const checked = step.auto || Boolean(launchChecklist[step.id]);
                  return (
                    <label
                      key={step.id}
                      className="px-4 py-3 flex items-start gap-3 hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={step.auto}
                        onChange={() => toggleChecklistItem(step.id)}
                        className="mt-0.5 w-4 h-4 rounded accent-emerald-600 cursor-pointer disabled:cursor-default"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-xs font-semibold ${
                              checked
                                ? 'text-emerald-700 dark:text-emerald-400 line-through decoration-emerald-500/50'
                                : 'text-zinc-900 dark:text-zinc-100'
                            }`}
                          >
                            {step.title}
                          </span>
                          {step.auto && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold">
                              Auto-verified
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">{step.detail}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </OwnerToolShell>
  );
};
