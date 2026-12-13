import type React from 'react';
import type { CustomCategoryTile, ProductGroup, StoreSettings } from '../types/store';
import {
  categoriesToTree,
  newCategoryId,
  newSubcategoryId,
  normalizeLegacyCategory,
  resolveCategories,
  sanitizeCategoryTree
} from '../data/categories';
import type { ResolvedCategory } from '../data/categories';
import type { CategoryResult, StoreContextType } from './storeTypes';
import { STORAGE_KEYS } from './storeSanitizers';

export interface CategoryActionDeps {
  groups: ProductGroup[];
  liveRef: React.MutableRefObject<{ settings: StoreSettings; publishedGroups: ProductGroup[] }>;
  syncRef: React.MutableRefObject<{ settingsRev: number }>;
  setSettings: React.Dispatch<React.SetStateAction<StoreSettings>>;
  updateSetting: <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => void;
}

const cloneCats = (list: ResolvedCategory[]): ResolvedCategory[] => JSON.parse(JSON.stringify(list));

const nameTaken = (list: ResolvedCategory[], name: string, exceptId?: string) =>
  list.some((c) => !c.deleted && c.id !== exceptId && c.name.trim().toLowerCase() === name.trim().toLowerCase());

const moveInList = <T,>(list: T[], index: number, direction: 'up' | 'down'): boolean => {
  const j = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || j < 0 || j >= list.length) return false;
  [list[index], list[j]] = [list[j], list[index]];
  return true;
};

const subNameTaken = (c: ResolvedCategory, name: string, exceptId?: string) => {
  const k = name.trim().toLowerCase();
  return c.subs.some((x) => x.id !== exceptId && (x.name.toLowerCase() === k || (x.aliases || []).some((a) => a.toLowerCase() === k)));
};

export function createCategoryActions(deps: CategoryActionDeps) {
  const { groups, liveRef, syncRef, setSettings, updateSetting } = deps;

  /** Runs one change on the current list. Checked first (so the owner gets a clear message), then saved. */
  const applyCategoryEdit = (
    change: (all: ResolvedCategory[]) => ResolvedCategory[] | string,
    cleanExtra?: (prev: StoreSettings) => Partial<StoreSettings>
  ): CategoryResult => {
    const probe = change(cloneCats(resolveCategories(liveRef.current.settings)));
    if (typeof probe === 'string') return { ok: false, error: probe };
    const check = sanitizeCategoryTree(categoriesToTree(probe));
    if (!check.ok) return { ok: false, error: check.error };
    syncRef.current.settingsRev++;
    setSettings((prev) => {
      const next = change(cloneCats(resolveCategories(prev)));
      if (typeof next === 'string') return prev;
      const tree = sanitizeCategoryTree(categoriesToTree(next));
      if (!tree.ok) return prev;
      const extra = cleanExtra ? cleanExtra(prev) : {};
      const updated = { ...prev, ...extra, categoryTree: tree.tree };
      try { localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updated)); } catch (e) { console.warn('Settings storage error', e); }
      return updated;
    });
    return { ok: true };
  };

  const addCategory: StoreContextType['addCategory'] = (input) => {
    const name = String(input.name || '').trim();
    if (!name) return { ok: false, error: 'Please enter a category name.' };
    const id = newCategoryId();
    const res = applyCategoryEdit((all) => {
      if (nameTaken(all, name)) return `There is already a category named "${name}".`;
      return [...all, { id: id as any, name, stickerUrl: input.stickerUrl || '', emoji: input.emoji, description: input.description ?? '', hidden: false, deleted: false, custom: true, subs: [], subcategories: [] }];
    });
    return res.ok ? { ok: true, id } : res;
  };

  const updateCategory: StoreContextType['updateCategory'] = (id, patch) =>
    applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === id);
      if (!c) return 'That category no longer exists.';
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name) return 'Please enter a category name.';
        if (nameTaken(all, name, id)) return `There is already a category named "${name}".`;
        c.name = name;
      }
      if (patch.stickerUrl !== undefined) { c.stickerUrl = patch.stickerUrl || ''; if (patch.stickerUrl) c.emoji = undefined; }
      if (patch.description !== undefined) c.description = patch.description;
      if (patch.hidden !== undefined) c.hidden = patch.hidden;
      return all;
    });

  const removeCategory: StoreContextType['removeCategory'] = (id) =>
    applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === id);
      if (!c) return 'That category no longer exists.';
      c.deleted = true;
      return all;
    });

  const restoreCategory: StoreContextType['restoreCategory'] = (id) =>
    applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === id);
      if (!c) return 'That category no longer exists.';
      if (nameTaken(all, c.name, id)) return `"${c.name}" cannot come back because another category now uses that name. Rename that one first.`;
      c.deleted = false;
      return all;
    });

  const purgeCategory: StoreContextType['purgeCategory'] = (id) => {
    const used = [...liveRef.current.publishedGroups, ...groups].some((g: ProductGroup) =>
      (g.items || []).some((it) => normalizeLegacyCategory(it.category || g.category || '', it.gender || g.gender) === id)
    );
    if (used) return { ok: false, error: 'Products still belong to this category, so it is kept (restore it or move the products first).' };
    return applyCategoryEdit(
      (all) => {
        const c = all.find((x) => x.id === id);
        if (!c) return 'That category no longer exists.';
        if (!c.deleted) return 'Remove the category first.';
        if (!c.custom) return 'Built-in categories can be removed and restored, but not erased.';
        return all.filter((x) => x.id !== id);
      },
      (prev) => ({
        ...(Array.isArray(prev.customCategories)
          ? { customCategories: prev.customCategories.filter((t) => String(t?.id) !== id) }
          : {}),
        ...(Array.isArray(prev.removedCategoryIds)
          ? { removedCategoryIds: prev.removedCategoryIds.filter((x) => String(x) !== id) }
          : {})
      })
    );
  };

  const moveCategory: StoreContextType['moveCategory'] = (id, direction) =>
    applyCategoryEdit((all) => {
      const shown = all.filter((c) => !c.deleted);
      const pos = shown.findIndex((c) => c.id === id);
      const j = direction === 'up' ? pos - 1 : pos + 1;
      if (pos < 0 || j < 0 || j >= shown.length) return all;
      const a = all.indexOf(shown[pos]);
      const b = all.indexOf(shown[j]);
      [all[a], all[b]] = [all[b], all[a]];
      return all;
    });

  const addSubcategory: StoreContextType['addSubcategory'] = (categoryId, input) => {
    const name = String(input.name || '').trim();
    if (!name) return { ok: false, error: 'Please enter a subcategory name.' };
    const id = newSubcategoryId();
    const res = applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === categoryId);
      if (!c) return 'That category no longer exists.';
      if (subNameTaken(c, name)) return `"${c.name}" already has a subcategory named "${name}".`;
      c.subs.push({ id, name, ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}) });
      return all;
    });
    return res.ok ? { ok: true, id } : res;
  };

  const updateSubcategory: StoreContextType['updateSubcategory'] = (categoryId, subId, patch) =>
    applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === categoryId);
      const sub = c?.subs.find((x) => x.id === subId);
      if (!c || !sub) return 'That subcategory no longer exists.';
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name) return 'Please enter a subcategory name.';
        if (name.toLowerCase() !== sub.name.toLowerCase() && subNameTaken(c, name, subId)) return `"${c.name}" already has a subcategory named "${name}".`;
        if (name !== sub.name) {
          sub.aliases = [...new Set([...(sub.aliases || []), sub.name])].filter((a) => a.toLowerCase() !== name.toLowerCase());
          sub.name = name;
        }
      }
      if (patch.imageUrl !== undefined) sub.imageUrl = patch.imageUrl || undefined;
      if (patch.hidden !== undefined) sub.hidden = patch.hidden;
      return all;
    });

  const removeSubcategory: StoreContextType['removeSubcategory'] = (categoryId, subId) =>
    applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === categoryId);
      if (!c || !c.subs.some((x) => x.id === subId)) return 'That subcategory no longer exists.';
      c.subs = c.subs.filter((x) => x.id !== subId);
      return all;
    });

  const moveSubcategory: StoreContextType['moveSubcategory'] = (categoryId, subId, direction) =>
    applyCategoryEdit((all) => {
      const c = all.find((x) => x.id === categoryId);
      if (!c) return 'That category no longer exists.';
      moveInList(c.subs, c.subs.findIndex((x) => x.id === subId), direction);
      return all;
    });

  const addCustomCategoryTile = (tile: Omit<CustomCategoryTile, 'id'>) => {
    const icon = String(tile.maleIcon || tile.femaleIcon || '');
    const image = /^(data:image\/|https?:\/\/|\/)/.test(icon);
    addCategory({ name: tile.maleLabel || tile.femaleLabel, stickerUrl: image ? icon : undefined, emoji: image ? undefined : icon || undefined });
  };
  const removeCategoryTile = (categoryId: string) => { removeCategory(categoryId); };
  const restoreCategoryTile = (categoryId: string) => { restoreCategory(categoryId); };
  const resetAllCategoryTitles = () => {
    applyCategoryEdit((all) => {
      for (const c of all) if (c.deleted && !nameTaken(all.filter((x) => x !== c), c.name)) c.deleted = false;
      return all;
    });
    updateSetting('removedCategoryIds', []);
  };

  return {
    addCategory,
    updateCategory,
    removeCategory,
    restoreCategory,
    purgeCategory,
    moveCategory,
    addSubcategory,
    updateSubcategory,
    removeSubcategory,
    moveSubcategory,
    addCustomCategoryTile,
    removeCategoryTile,
    restoreCategoryTile,
    resetAllCategoryTitles
  };
}
