import React, { Suspense, useEffect, useState } from 'react';
import { useStore } from '../context/StoreContext';
import { lazyNamed } from '../utils/lazyRetry';

// Each Owner Hub tool lives in its own lazy chunk so opening the Owner Hub on mobile
// downloads ~2 kB instead of 437 kB of all 10 owner tools upfront.
const CategorySaleModal = lazyNamed(() => import('./CategorySaleModal'), 'CategorySaleModal');
const StoreCustomizerModal = lazyNamed(() => import('./StoreCustomizerModal'), 'StoreCustomizerModal');
const ManageTitlesModal = lazyNamed(() => import('./ManageTitlesModal'), 'ManageTitlesModal');
const DataResetBackupModal = lazyNamed(() => import('./DataResetBackupModal'), 'DataResetBackupModal');
const OperationsCenterModal = lazyNamed(() => import('./OperationsCenterModal'), 'OperationsCenterModal');
const AndroidIntegrationModal = lazyNamed(() => import('./AndroidIntegrationModal'), 'AndroidIntegrationModal');
const OwnerProfileModal = lazyNamed(() => import('./OwnerProfileModal'), 'OwnerProfileModal');
const OwnerBlacklistModal = lazyNamed(() => import('./OwnerBlacklistModal'), 'OwnerBlacklistModal');
const PromoCodesModal = lazyNamed(() => import('./PromoCodesModal'), 'PromoCodesModal');
const OwnerSeoLaunchModal = lazyNamed(() => import('./OwnerSeoLaunchModal'), 'OwnerSeoLaunchModal');

const OPEN_OPS_CENTER_EVENT = 'np-open-ops-center';
const OPEN_ANDROID_INTEGRATION_EVENT = 'np-open-android-integration';
const OPEN_OWNER_BLACKLIST_EVENT = 'np-open-owner-blacklist';
const OPEN_OWNER_SEO_EVENT = 'np-open-owner-seo';

export default function StaffModals() {
  const {
    isCategorySaleOpen,
    setIsCategorySaleOpen,
    isStoreCustomizerOpen,
    isManageTitlesOpen,
    isDataResetModalOpen,
    isOwnerProfileOpen,
    isPromoCodesOpen,
    isOwnerLoggedIn,
    activePortal,
    currentScreen
  } = useStore();

  const isActiveOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;

  const [mountedOpsCenter, setMountedOpsCenter] = useState(false);
  const [mountedAndroidIntegration, setMountedAndroidIntegration] = useState(false);
  const [mountedOwnerBlacklist, setMountedOwnerBlacklist] = useState(false);
  const [mountedOwnerSeo, setMountedOwnerSeo] = useState(false);

  useEffect(() => {
    if (!isActiveOwner) {
      setMountedOpsCenter(false);
      setMountedAndroidIntegration(false);
      setMountedOwnerBlacklist(false);
      setMountedOwnerSeo(false);
      return;
    }
    const onOpenOps = () => setMountedOpsCenter(true);
    const onOpenAndroid = () => setMountedAndroidIntegration(true);
    const onOpenBlacklist = () => setMountedOwnerBlacklist(true);
    const onOpenSeo = () => setMountedOwnerSeo(true);

    window.addEventListener(OPEN_OPS_CENTER_EVENT, onOpenOps);
    window.addEventListener(OPEN_ANDROID_INTEGRATION_EVENT, onOpenAndroid);
    window.addEventListener(OPEN_OWNER_BLACKLIST_EVENT, onOpenBlacklist);
    window.addEventListener(OPEN_OWNER_SEO_EVENT, onOpenSeo);
    return () => {
      window.removeEventListener(OPEN_OPS_CENTER_EVENT, onOpenOps);
      window.removeEventListener(OPEN_ANDROID_INTEGRATION_EVENT, onOpenAndroid);
      window.removeEventListener(OPEN_OWNER_BLACKLIST_EVENT, onOpenBlacklist);
      window.removeEventListener(OPEN_OWNER_SEO_EVENT, onOpenSeo);
    };
  }, [isActiveOwner]);

  if (!isActiveOwner) return null;

  return (
    <Suspense fallback={null}>
      {isCategorySaleOpen && (
        <CategorySaleModal onClose={() => setIsCategorySaleOpen(false)} />
      )}
      {isStoreCustomizerOpen && <StoreCustomizerModal />}
      {isManageTitlesOpen && <ManageTitlesModal />}
      {isDataResetModalOpen && <DataResetBackupModal />}
      {mountedOpsCenter && <OperationsCenterModal initialOpen />}
      {mountedAndroidIntegration && <AndroidIntegrationModal initialOpen />}
      {isOwnerProfileOpen && <OwnerProfileModal />}
      {mountedOwnerBlacklist && <OwnerBlacklistModal initialOpen />}
      {isPromoCodesOpen && <PromoCodesModal />}
      {mountedOwnerSeo && <OwnerSeoLaunchModal initialOpen />}
    </Suspense>
  );
}
