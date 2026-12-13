// Looking up and changing a product in the live catalog. Moved out of server.ts unchanged.
// (They are used by routes both before and after the stock section, so they live in one place both can use.)
export function createCatalogLookup(shared: any, broadcastRealtimeSync: (msg: any) => void) {
  const findProduct = (productId: string): any | null => {
    for (const g of shared.groups || []) for (const it of g?.items || []) if (it?.id === productId) return it;
    return null;
  };
  const setProductStock = (productId: string, out: boolean): boolean => {
    let changed = false;
    for (const g of shared.groups || []) for (const it of g?.items || []) if (it?.id === productId && Boolean(it.isOutOfStock) !== out) { it.isOutOfStock = out; if (out) it.oosCount = (Number(it.oosCount) || 0) + 1; /* how often it ran out: used by Sales insights */ changed = true; }
    if (changed) { shared.gv++; broadcastRealtimeSync({ gv: shared.gv, type: 'groups' }); }
    return changed;
  };
  const productExists = (id: string) => (shared.groups || []).some((g: any) => (g?.items || []).some((it: any) => String(it?.id) === id));
  const productNameOf = (id: string): string => { for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (String(it?.id) === id) return String(it.name || ''); return '(product removed)'; };
  return { findProduct, setProductStock, productExists, productNameOf };
}
