export interface FlyToBagDetail {
  imageUrl?: string;
  fromRect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

export const FLY_TO_BAG_EVENT = 'np-fly-to-bag';
export const BAG_LANDED_EVENT = 'np-bag-landed';

export function dispatchFlyToBag(detail: FlyToBagDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<FlyToBagDetail>(FLY_TO_BAG_EVENT, { detail }));
}

export function dispatchBagLanded(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(BAG_LANDED_EVENT));
}
