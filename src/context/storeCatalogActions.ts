import type React from 'react';
import type {
  ApparelCategory,
  GenderMode,
  ProductGroup,
  ProductItem,
  ZoomedImageState
} from '../types/store';
import { autoGroupName, getCategoryById } from '../data/categories';
import { generateUniqueProductToken } from '../utils/token';
import { withoutAnglesAt, withoutBackAt } from '../utils/sides';
import type { SmartSizeChartInput } from '../utils/sizeChart';
import { DEFAULT_FALLBACK_IMAGE, STORAGE_KEYS } from './storeSanitizers';

type GenerateSmartSizeChartFn = typeof import('../utils/sizeChart').generateSmartSizeChart;
let cachedGenerateSmartSizeChart: GenerateSmartSizeChartFn | null = null;

export function preloadOwnerSizeChart(): void {
  if (cachedGenerateSmartSizeChart) return;
  void import('../utils/sizeChart')
    .then((mod) => {
      cachedGenerateSmartSizeChart = mod.generateSmartSizeChart;
    })
    .catch(() => {});
}

function getAutoSizeChartIfLoaded(input: SmartSizeChartInput): string {
  return cachedGenerateSmartSizeChart ? cachedGenerateSmartSizeChart(input).chart : '';
}

export interface SizeChartInferenceTask {
  itemId: string;
  expectedInitialChart: string;
  input: SmartSizeChartInput;
}

export interface CatalogActionDeps {
  groups: ProductGroup[];
  groupsRef: React.MutableRefObject<ProductGroup[]>;
  syncRef: React.MutableRefObject<{ catalogRev: number }>;
  pendingDeleteProduct: ProductItem | null;
  orderTargetItem: ProductItem | null;
  editingItem: ProductItem | null;
  zoomedImage: ZoomedImageState | null;
  updateAuthoritativeGroups: (incoming: ProductGroup[], allowRemoval?: boolean) => void;
  pushGroupsNow: (list: ProductGroup[]) => Promise<void>;
  optimizeReplacedProductImagesInBackground: (productId: string, candidateUrls: string[]) => Promise<void>;
  scheduleGeminiSizeChartForItems: (tasks: SizeChartInferenceTask[]) => void;
  setGroups: React.Dispatch<React.SetStateAction<ProductGroup[]>>;
  setPublishedGroups: React.Dispatch<React.SetStateAction<ProductGroup[]>>;
  setHasStagedChanges: React.Dispatch<React.SetStateAction<boolean>>;
  setOrderTargetItem: React.Dispatch<React.SetStateAction<ProductItem | null>>;
  setEditingItem: React.Dispatch<React.SetStateAction<ProductItem | null>>;
  setZoomedImage: React.Dispatch<React.SetStateAction<ZoomedImageState | null>>;
  setFloatingGroup: React.Dispatch<React.SetStateAction<ProductGroup | null>>;
  setPendingDeleteProduct: React.Dispatch<React.SetStateAction<ProductItem | null>>;
  setIsAddProductOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsAddGroupOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function createCatalogActions(deps: CatalogActionDeps) {
  const {
    groups,
    groupsRef,
    syncRef,
    pendingDeleteProduct,
    orderTargetItem,
    editingItem,
    zoomedImage,
    updateAuthoritativeGroups,
    pushGroupsNow,
    optimizeReplacedProductImagesInBackground,
    scheduleGeminiSizeChartForItems,
    setGroups,
    setPublishedGroups,
    setHasStagedChanges,
    setOrderTargetItem,
    setEditingItem,
    setZoomedImage,
    setFloatingGroup,
    setPendingDeleteProduct,
    setIsAddProductOpen,
    setIsAddGroupOpen
  } = deps;

  const addGroup = (
    groupData: Omit<ProductGroup, 'id' | 'items'>,
    initialItems?: Array<Omit<ProductItem, 'id' | 'groupId' | 'createdAt'>>
  ) => {
    const newGroupId = `grp-${Date.now()}`;
    const newItems: ProductItem[] = (initialItems || []).map((it, idx) => ({
      ...it,
      id: `item-${Date.now()}-${idx}`,
      groupId: newGroupId,
      createdAt: new Date().toISOString()
    }));

    const newGroup: ProductGroup = {
      ...groupData,
      id: newGroupId,
      items: newItems
    };

    updateAuthoritativeGroups([newGroup, ...groups]);
  };

  const updateGroup = (groupId: string, data: Partial<ProductGroup>) => {
    const updated = groups.map((g) => (g.id === groupId ? { ...g, ...data } : g));
    updateAuthoritativeGroups(updated);
  };

  const deleteGroup = (groupId: string) => {
    const updated = groups.filter((g) => g.id !== groupId);
    updateAuthoritativeGroups(updated, true);
  };

  const addItemToGroup = (
    groupId: string,
    itemData: Omit<ProductItem, 'id' | 'groupId' | 'createdAt'>
  ) => {
    const newItem: ProductItem = {
      ...itemData,
      id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      groupId,
      createdAt: new Date().toISOString()
    };

    const updated = groups.map((g) => {
      if (g.id === groupId) {
        return { ...g, items: [newItem, ...g.items] };
      }
      return g;
    });
    updateAuthoritativeGroups(updated);
  };

  const updateItem = (itemId: string, data: Partial<ProductItem>) => {
    const updated = groups.map((g) => ({
      ...g,
      items: (g.items || []).map((it) => (it.id === itemId ? { ...it, ...data } : it))
    }));
    updateAuthoritativeGroups(updated);

    const candidateUrls: string[] = [];
    if (data.imageUrl) candidateUrls.push(data.imageUrl);
    if (Array.isArray(data.images)) candidateUrls.push(...data.images);
    if (Array.isArray(data.backImages)) candidateUrls.push(...data.backImages);
    if (Array.isArray(data.extraAngles)) {
      data.extraAngles.forEach((arr) => {
        if (Array.isArray(arr)) candidateUrls.push(...arr);
      });
    }
    if (Array.isArray(data.comboParts)) {
      data.comboParts.forEach((p) => {
        if (p?.imageUrl) candidateUrls.push(p.imageUrl);
      });
    }
    if (candidateUrls.length > 0) {
      void optimizeReplacedProductImagesInBackground(itemId, candidateUrls);
    }
  };

  const deleteItem = (itemId: string): { success: boolean; error?: string } => {
    if (!itemId || typeof itemId !== 'string' || !itemId.trim()) {
      return { success: false, error: 'Invalid product ID provided for deletion.' };
    }

    const cleanId = itemId.trim();

    const itemExists = groups.some((g) =>
      Array.isArray(g.items) && g.items.some((it) => it && String(it.id).trim() === cleanId)
    );

    if (!itemExists) {
      return { success: false, error: 'Product not found in current inventory database.' };
    }

    try {
      const updatedGroups: ProductGroup[] = groups
        .map((g) => ({
          ...g,
          items: (g.items || []).filter((it) => it && String(it.id).trim() !== cleanId)
        }))
        .filter((g) => g.items.length > 0);

      syncRef.current.catalogRev++;
      void pushGroupsNow(updatedGroups);
      const serialized = JSON.stringify(updatedGroups);
      localStorage.setItem(STORAGE_KEYS.GROUPS, serialized);
      localStorage.setItem(STORAGE_KEYS.STAGED_GROUPS, serialized);

      groupsRef.current = updatedGroups;
      setGroups(updatedGroups);
      setPublishedGroups(updatedGroups);
      setHasStagedChanges(false);

      if (orderTargetItem && String(orderTargetItem.id).trim() === cleanId) {
        setOrderTargetItem(null);
      }
      if (editingItem && String(editingItem.id).trim() === cleanId) {
        setEditingItem(null);
      }
      if (zoomedImage?.product && String(zoomedImage.product.id).trim() === cleanId) {
        setZoomedImage(null);
      }
      setFloatingGroup((prev) => {
        if (!prev) return null;
        const remaining = (prev.items || []).filter((it) => it && String(it.id).trim() !== cleanId);
        return remaining.length > 0 ? { ...prev, items: remaining } : null;
      });

      try {
        window.dispatchEvent(new CustomEvent('np_catalog_sync', { detail: { groups: updatedGroups } }));
      } catch {
        // Safe ignore
      }

      return { success: true };
    } catch (err: any) {
      console.error('Critical failure deleting product from storage:', err);
      return {
        success: false,
        error: err?.message || 'Storage write failed: unable to persist product deletion.'
      };
    }
  };

  const confirmDeleteProduct = (): { success: boolean; error?: string } => {
    if (!pendingDeleteProduct) {
      return { success: false, error: 'No product selected for deletion.' };
    }
    const result = deleteItem(pendingDeleteProduct.id);
    if (result.success) {
      setPendingDeleteProduct(null);
    }
    return result;
  };

  const addNewProduct = (productData: Omit<ProductItem, 'id' | 'createdAt'>) => {
    const newId = `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const coverImage = productData.imageUrl && productData.imageUrl.trim() ? productData.imageUrl : DEFAULT_FALLBACK_IMAGE;
    const imagesList = Array.isArray(productData.images) && productData.images.length > 0
      ? productData.images.filter(Boolean)
      : [coverImage];

    const chartContext: SmartSizeChartInput = {
      category: productData.category,
      categoryName: getCategoryById(productData.category)?.name,
      subcategory: productData.subcategory,
      gender: productData.gender,
      name: productData.name,
      availableSizes: productData.availableSizes
    };
    const localAutoChart = getAutoSizeChartIfLoaded(chartContext);
    const submittedChart = (productData.sizeChart || '').trim();
    const hasCustomOverride = Boolean(submittedChart && submittedChart !== localAutoChart.trim());
    const resolvedSizeChart = submittedChart || localAutoChart;

    const newItem: ProductItem = {
      ...productData,
      ...(resolvedSizeChart ? { sizeChart: resolvedSizeChart } : {}),
      id: newId,
      imageUrl: coverImage,
      images: imagesList,
      groupId: productData.groupId || `grp-${productData.category}-${productData.gender}`,
      token: productData.token || generateUniqueProductToken(),
      createdAt: new Date().toISOString()
    };

    const copy = [...groups];
    const matchIdx = copy.findIndex(
      (g) => g.category === newItem.category && g.gender === newItem.gender
    );
    if (matchIdx !== -1) {
      copy[matchIdx] = {
        ...copy[matchIdx],
        items: [newItem, ...copy[matchIdx].items]
      };
      updateAuthoritativeGroups(copy);
    } else {
      const newGroup: ProductGroup = {
        id: `grp-${newItem.category}-${newItem.gender}`,
        name: autoGroupName(newItem.category, newItem.gender),
        category: newItem.category,
        gender: newItem.gender,
        defaultPrice: newItem.price,
        items: [newItem]
      };
      updateAuthoritativeGroups([newGroup, ...copy]);
    }

    if (!hasCustomOverride && productData.category !== 'combo') {
      scheduleGeminiSizeChartForItems([
        {
          itemId: newId,
          expectedInitialChart: resolvedSizeChart,
          input: chartContext
        }
      ]);
    }
    setIsAddProductOpen(false);
  };

  const addMultipleIndividualProducts = (productsData: Array<Omit<ProductItem, 'id' | 'createdAt'>>) => {
    if (!productsData || productsData.length === 0) return;
    const copy = [...groups];
    const aiTasks: SizeChartInferenceTask[] = [];

    productsData.forEach((p, idx) => {
      const newId = `item-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
      const coverImage = p.imageUrl && p.imageUrl.trim() ? p.imageUrl : DEFAULT_FALLBACK_IMAGE;
      const chartContext: SmartSizeChartInput = {
        category: p.category,
        categoryName: getCategoryById(p.category)?.name,
        subcategory: p.subcategory,
        gender: p.gender,
        name: p.name,
        availableSizes: p.availableSizes
      };
      const localAutoChart = getAutoSizeChartIfLoaded(chartContext);
      const submittedChart = (p.sizeChart || '').trim();
      const hasCustomOverride = Boolean(submittedChart && submittedChart !== localAutoChart.trim());
      const resolvedBulkChart = submittedChart || localAutoChart;

      const newItem: ProductItem = {
        ...p,
        ...(resolvedBulkChart ? { sizeChart: resolvedBulkChart } : {}),
        id: newId,
        imageUrl: coverImage,
        images: [coverImage],
        token: generateUniqueProductToken(),
        groupId: p.groupId || `grp-${p.category}-${p.gender}`,
        createdAt: new Date().toISOString()
      };

      if (!hasCustomOverride && p.category !== 'combo') {
        aiTasks.push({
          itemId: newId,
          expectedInitialChart: resolvedBulkChart,
          input: chartContext
        });
      }

      const matchIdx = copy.findIndex(
        (g) => g.category === newItem.category && g.gender === newItem.gender
      );
      if (matchIdx !== -1) {
        copy[matchIdx] = {
          ...copy[matchIdx],
          items: [newItem, ...copy[matchIdx].items]
        };
      } else {
        const newGroup: ProductGroup = {
          id: `grp-${newItem.category}-${newItem.gender}`,
          name: autoGroupName(newItem.category, newItem.gender),
          category: newItem.category,
          gender: newItem.gender,
          defaultPrice: newItem.price,
          items: [newItem]
        };
        copy.unshift(newGroup);
      }
    });

    updateAuthoritativeGroups(copy);
    if (aiTasks.length > 0) {
      scheduleGeminiSizeChartForItems(aiTasks);
    }
    setIsAddProductOpen(false);
  };

  const addGroupWithItems = (data: {
    name: string;
    category: ApparelCategory;
    subcategory?: string;
    gender: GenderMode;
    price: number;
    description?: string;
    availableSizes?: string[];
    sizeChart?: string;
    images: string[];
    pairs?: Array<[string, string]>;
  }) => {
    const newGroupId = `grp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const pairList = (data.pairs || []).filter((p) => p && p[0] && p[1]);
    const pairBacks = pairList.map((p) => p[1]);
    if (pairList.length > 0) data = { ...data, images: pairList.map((p) => p[0]) };

    const validImages = data.images && data.images.length > 0 ? data.images.filter(Boolean) : [DEFAULT_FALLBACK_IMAGE];
    const primaryCoverImage = validImages[0] || DEFAULT_FALLBACK_IMAGE;
    const chartContext: SmartSizeChartInput = {
      category: data.category,
      categoryName: getCategoryById(data.category)?.name,
      subcategory: data.subcategory,
      gender: data.gender,
      name: data.name,
      availableSizes: data.availableSizes
    };
    const localAutoChart = getAutoSizeChartIfLoaded(chartContext);
    const submittedChart = (data.sizeChart || '').trim();
    const hasCustomOverride = Boolean(submittedChart && submittedChart !== localAutoChart.trim());
    const resolvedGroupChart = submittedChart || localAutoChart;

    const newItemId = `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const trimmedDescription = (data.description || '').trim();
    const singleProduct: ProductItem = {
      id: newItemId,
      groupId: newGroupId,
      name: data.name.trim(),
      price: data.price,
      ...(trimmedDescription ? { description: trimmedDescription } : {}),
      imageUrl: primaryCoverImage,
      images: validImages,
      ...(pairBacks.length > 0 ? { backImages: pairBacks } : {}),
      ...(resolvedGroupChart ? { sizeChart: resolvedGroupChart } : {}),
      category: data.category,
      subcategory: data.subcategory,
      gender: data.gender,
      availableSizes: data.availableSizes,
      createdAt: new Date().toISOString()
    };

    const newGroup: ProductGroup = {
      id: newGroupId,
      name: data.name.trim(),
      category: data.category,
      subcategory: data.subcategory,
      gender: data.gender,
      defaultPrice: data.price,
      items: [singleProduct]
    };

    updateAuthoritativeGroups([newGroup, ...groups]);
    if (!hasCustomOverride && data.category !== 'combo') {
      scheduleGeminiSizeChartForItems([
        {
          itemId: newItemId,
          expectedInitialChart: resolvedGroupChart,
          input: chartContext
        }
      ]);
    }
    setIsAddGroupOpen(false);
  };

  const addImagesToGroup = (groupId: string, newImages: string[]) => {
    if (!groupId || !newImages || newImages.length === 0) return;
    const validImages = newImages.filter(Boolean);
    if (validImages.length === 0) return;

    const currentGroups = groupsRef.current;
    let targetGroup = currentGroups.find((g) => g.id === groupId);
    if (!targetGroup) {
      targetGroup = currentGroups.find((g) => g.items.some((it) => it.groupId === groupId || it.id === groupId));
    }
    if (!targetGroup) return;

    const updatedGroups = currentGroups.map((g) => {
      if (g.id !== targetGroup!.id) return g;

      if (g.items.length === 1) {
        const item = g.items[0];
        const existingImages = Array.isArray(item.images) && item.images.length > 0
          ? item.images
          : item.imageUrl ? [item.imageUrl] : [];
        const combined = [...existingImages, ...validImages];
        const updatedItem: ProductItem = {
          ...item,
          images: combined,
          imageUrl: item.imageUrl || combined[0]
        };
        return {
          ...g,
          items: [updatedItem]
        };
      }

      const createdItems: ProductItem[] = validImages.map((imgUrl, idx) => ({
        id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}-${idx}`,
        groupId: g.id,
        name: `${g.name} (Option ${(g.items.length || 0) + idx + 1})`,
        price: g.defaultPrice || g.items[0]?.price || 0,
        imageUrl: imgUrl,
        images: [imgUrl],
        category: g.category,
        gender: g.gender,
        availableSizes: g.items[0]?.availableSizes || ['S', 'M', 'L', 'XL'],
        createdAt: new Date().toISOString()
      }));

      return {
        ...g,
        items: [...g.items, ...createdItems]
      };
    });

    updateAuthoritativeGroups(updatedGroups);

    const updatedTarget = updatedGroups.find((g) => g.id === targetGroup!.id);
    if (updatedTarget) {
      setFloatingGroup(updatedTarget);
    }
  };

  const deleteChoiceFromGroup = (groupId: string, itemId: string, imageUrl?: string): { success: boolean; closedGroup?: boolean } => {
    const currentGroups = groupsRef.current;
    let targetGroup = currentGroups.find((g) => g.id === groupId);
    if (!targetGroup) {
      targetGroup = currentGroups.find((g) => g.items.some((it) => it.id === itemId || it.groupId === groupId));
    }
    if (!targetGroup) {
      return { success: false };
    }

    let groupBecameEmpty = false;

    const updatedGroups = currentGroups.map((g) => {
      if (g.id !== targetGroup!.id) return g;

      const nextItems: ProductItem[] = [];

      for (const item of g.items) {
        if (item.id === itemId) {
          const itemImages = Array.isArray(item.images) && item.images.length > 0
            ? item.images
            : item.imageUrl ? [item.imageUrl] : [];

          if (imageUrl && itemImages.length > 1 && itemImages.includes(imageUrl)) {
            const remainingImages = itemImages.filter((img) => img !== imageUrl);
            const removedIdx = itemImages.indexOf(imageUrl);
            nextItems.push({
              ...item,
              images: remainingImages,
              backImages: withoutBackAt(item.backImages, removedIdx),
              extraAngles: withoutAnglesAt(item.extraAngles, removedIdx),
              imageUrl: item.imageUrl === imageUrl ? remainingImages[0] : item.imageUrl
            });
          }
        } else {
          nextItems.push(item);
        }
      }

      return {
        ...g,
        items: nextItems
      };
    }).filter((g) => {
      if (g.id === targetGroup!.id && g.items.length === 0) {
        groupBecameEmpty = true;
        return false;
      }
      return g.items.length > 0;
    });

    updateAuthoritativeGroups(updatedGroups, true);

    if (groupBecameEmpty) {
      setFloatingGroup(null);
    } else {
      const updatedTarget = updatedGroups.find((g) => g.id === targetGroup!.id);
      if (updatedTarget) {
        setFloatingGroup(updatedTarget);
      } else {
        setFloatingGroup(null);
      }
    }

    if (orderTargetItem && orderTargetItem.id === itemId && (!imageUrl || orderTargetItem.imageUrl === imageUrl)) {
      setOrderTargetItem(null);
    }
    if (zoomedImage?.product && zoomedImage.product.id === itemId && (!imageUrl || zoomedImage.url === imageUrl)) {
      setZoomedImage(null);
    }

    return { success: true, closedGroup: groupBecameEmpty };
  };

  const addImagesToProduct = (productId: string, newImages: string[]) => {
    if (!productId || !newImages || newImages.length === 0) return;
    const validImages = newImages.filter(Boolean);
    if (validImages.length === 0) return;

    let targetProduct: ProductItem | null = null;
    const updatedGroups = groups.map((g) => ({
      ...g,
      items: g.items.map((it) => {
        if (it.id === productId) {
          const existingImages = Array.isArray(it.images) && it.images.length > 0
            ? it.images
            : it.imageUrl ? [it.imageUrl] : [];
          const combined = [...existingImages, ...validImages];
          targetProduct = {
            ...it,
            images: combined,
            imageUrl: it.imageUrl || combined[0]
          };
          return targetProduct;
        }
        return it;
      })
    }));

    updateAuthoritativeGroups(updatedGroups);

    if (targetProduct && zoomedImage && zoomedImage.product?.id === productId) {
      const allZoomImages = (targetProduct as ProductItem).images || [];
      setZoomedImage({
        ...zoomedImage,
        images: allZoomImages,
        product: targetProduct
      });
    }
  };

  const deleteProductImage = (productId: string, imageUrl: string): { success: boolean } => {
    let closed = false;
    let targetProduct: ProductItem | null = null;
    const currentGroups = groupsRef.current;

    const updatedGroups = currentGroups.map((g) => {
      const updatedItems: ProductItem[] = [];
      for (const it of g.items) {
        if (it.id === productId) {
          const itemImages = Array.isArray(it.images) && it.images.length > 0
            ? it.images
            : it.imageUrl ? [it.imageUrl] : [];

          if (itemImages.length > 1 && itemImages.includes(imageUrl)) {
            const remaining = itemImages.filter((img) => img !== imageUrl);
            const removedIdx = itemImages.indexOf(imageUrl);
            targetProduct = {
              ...it,
              images: remaining,
              backImages: withoutBackAt(it.backImages, removedIdx),
              extraAngles: withoutAnglesAt(it.extraAngles, removedIdx),
              imageUrl: it.imageUrl === imageUrl ? remaining[0] : it.imageUrl
            };
            updatedItems.push(targetProduct as ProductItem);
          } else {
            closed = true;
          }
        } else {
          updatedItems.push(it);
        }
      }
      return { ...g, items: updatedItems };
    }).filter((g) => g.items.length > 0);

    updateAuthoritativeGroups(updatedGroups, true);

    if (closed) {
      if (zoomedImage?.product?.id === productId) {
        setZoomedImage(null);
      }
    } else if (targetProduct && zoomedImage?.product?.id === productId) {
      const remainingImages = (targetProduct as ProductItem).images || [];
      const newIdx = Math.max(0, Math.min(zoomedImage.currentIndex || 0, remainingImages.length - 1));
      setZoomedImage({
        ...zoomedImage,
        url: remainingImages[newIdx] || remainingImages[0],
        images: remainingImages,
        currentIndex: newIdx,
        product: targetProduct
      });
    }

    return { success: true };
  };

  const replaceProductImage = (productId: string, oldImageUrl: string, newImageUrl: string) => {
    if (!productId || !newImageUrl) return;

    let targetProduct: ProductItem | null = null;
    const updatedGroups = groups.map((g) => ({
      ...g,
      items: g.items.map((it) => {
        if (it.id === productId) {
          const existingImages = Array.isArray(it.images) && it.images.length > 0
            ? [...it.images]
            : [it.imageUrl];

          let updatedImages: string[];
          const idx = existingImages.indexOf(oldImageUrl);
          if (idx !== -1) {
            updatedImages = [...existingImages];
            updatedImages[idx] = newImageUrl;
          } else {
            updatedImages = [newImageUrl];
          }

          targetProduct = {
            ...it,
            imageUrl: it.imageUrl === oldImageUrl || existingImages.length <= 1 ? newImageUrl : it.imageUrl,
            images: updatedImages
          };
          return targetProduct;
        }
        return it;
      })
    }));

    updateAuthoritativeGroups(updatedGroups);
    void optimizeReplacedProductImagesInBackground(productId, [newImageUrl]);

    if (targetProduct && zoomedImage && zoomedImage.product?.id === productId) {
      const allZoomImages = (targetProduct as ProductItem).images || [newImageUrl];
      const curIdx = Math.max(0, Math.min(zoomedImage.currentIndex || 0, allZoomImages.length - 1));
      setZoomedImage({
        ...zoomedImage,
        url: allZoomImages[curIdx] || newImageUrl,
        images: allZoomImages,
        currentIndex: curIdx,
        product: targetProduct
      });
    }
  };

  const replaceProductBack = (productId: string, index: number, newBackUrl: string) => {
    if (!productId || !newBackUrl || index < 0) return;
    let targetProduct: ProductItem | null = null;
    const updatedGroups = groups.map((g) => ({
      ...g,
      items: g.items.map((it) => {
        if (it.id !== productId) return it;
        const count = Array.isArray(it.images) && it.images.length > 0 ? it.images.length : 1;
        const backs = Array.from({ length: count }, (_, i) => it.backImages?.[i] || '');
        backs[Math.min(index, count - 1)] = newBackUrl;
        targetProduct = { ...it, backImages: backs };
        return targetProduct;
      })
    }));
    updateAuthoritativeGroups(updatedGroups);
    void optimizeReplacedProductImagesInBackground(productId, [newBackUrl]);
    if (targetProduct && zoomedImage && zoomedImage.product?.id === productId) {
      setZoomedImage({ ...zoomedImage, product: targetProduct });
    }
  };

  const addBulkProducts = (productsData: Array<Omit<ProductItem, 'id' | 'createdAt' | 'groupId'> & { groupId?: string }>) => {
    if (!productsData || productsData.length === 0) return { success: false, count: 0 };

    const aiTasks: SizeChartInferenceTask[] = [];
    const newItems: ProductItem[] = productsData.map((p, idx) => {
      const newId = `item-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
      const coverImage = p.imageUrl && p.imageUrl.trim() ? p.imageUrl : DEFAULT_FALLBACK_IMAGE;
      const imagesList = Array.isArray(p.images) && p.images.length > 0 ? p.images.filter(Boolean) : [coverImage];
      const chartContext: SmartSizeChartInput = {
        category: p.category,
        categoryName: getCategoryById(p.category)?.name,
        subcategory: p.subcategory,
        gender: p.gender,
        name: p.name,
        availableSizes: p.availableSizes
      };
      const localAutoChart = getAutoSizeChartIfLoaded(chartContext);
      const submittedChart = (p.sizeChart || '').trim();
      const hasCustomOverride = Boolean(submittedChart && submittedChart !== localAutoChart.trim());
      const resolvedBulkChart = submittedChart || localAutoChart;

      if (!hasCustomOverride && p.category !== 'combo') {
        aiTasks.push({
          itemId: newId,
          expectedInitialChart: resolvedBulkChart,
          input: chartContext
        });
      }

      return {
        ...p,
        ...(resolvedBulkChart ? { sizeChart: resolvedBulkChart } : {}),
        id: newId,
        imageUrl: coverImage,
        images: imagesList,
        groupId: p.groupId || `grp-${p.category}-${p.gender}`,
        token: p.token || generateUniqueProductToken(),
        createdAt: new Date().toISOString()
      };
    });

    const copy = [...groups];
    newItems.forEach((newItem) => {
      const matchIdx = copy.findIndex(
        (g) => g.category === newItem.category && g.gender === newItem.gender
      );
      if (matchIdx !== -1) {
        copy[matchIdx] = {
          ...copy[matchIdx],
          items: [newItem, ...copy[matchIdx].items]
        };
      } else {
        const newGroup: ProductGroup = {
          id: `grp-${newItem.category}-${newItem.gender}`,
          name: autoGroupName(newItem.category, newItem.gender),
          category: newItem.category,
          gender: newItem.gender,
          defaultPrice: newItem.price,
          items: [newItem]
        };
        copy.unshift(newGroup);
      }
    });

    updateAuthoritativeGroups(copy);
    if (aiTasks.length > 0) {
      scheduleGeminiSizeChartForItems(aiTasks);
    }
    return { success: true, count: newItems.length };
  };

  return {
    addGroup,
    updateGroup,
    deleteGroup,
    addItemToGroup,
    updateItem,
    deleteItem,
    confirmDeleteProduct,
    addNewProduct,
    addMultipleIndividualProducts,
    addGroupWithItems,
    addImagesToGroup,
    deleteChoiceFromGroup,
    addImagesToProduct,
    deleteProductImage,
    replaceProductImage,
    replaceProductBack,
    addBulkProducts
  };
}
