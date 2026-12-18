import React from 'react';
import { useStore } from '../context/StoreContext';
import { CategorySaleModal } from './CategorySaleModal';
import { StoreCustomizerModal } from './StoreCustomizerModal';
import { ManageTitlesModal } from './ManageTitlesModal';
import { DataResetBackupModal } from './DataResetBackupModal';
import { OperationsCenterModal } from './OperationsCenterModal';
import { AndroidIntegrationModal } from './AndroidIntegrationModal';
import { OwnerProfileModal } from './OwnerProfileModal';
import { OwnerBlacklistModal } from './OwnerBlacklistModal';
import { PromoCodesModal } from './PromoCodesModal';
import { OwnerSeoLaunchModal } from './OwnerSeoLaunchModal';

// The owner / manager windows live in ONE separate file that is downloaded only after a staff sign-in,
// so customers' phones never download this code (a faster first open of the shop).
export default function StaffModals() {
  const { isCategorySaleOpen, setIsCategorySaleOpen, isOwnerLoggedIn, activePortal, currentScreen } = useStore();
  const isActiveOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  if (!isActiveOwner) return null;
  return (
    <>
      {isCategorySaleOpen && (
        <CategorySaleModal onClose={() => setIsCategorySaleOpen(false)} />
      )}
      <StoreCustomizerModal />
      <ManageTitlesModal />
      <DataResetBackupModal />
      <OperationsCenterModal />
      <AndroidIntegrationModal />
      <OwnerProfileModal />
      <OwnerBlacklistModal />
      <PromoCodesModal />
      <OwnerSeoLaunchModal />
    </>
  );
}
