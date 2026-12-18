import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installClientErrorReporting } from './ops/clientErrors';
import { isRateLimited } from './utils/rateLimitBackoff';

function installStylesheetSelfHealingGuard(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  let recovering = false;
  let attempts = 0;

  const isTailwindActive = (): boolean => {
    try {
      const rootStyle = window.getComputedStyle(document.documentElement);
      if (rootStyle.getPropertyValue('--spacing').trim()) return true;
      const probe = document.createElement('span');
      probe.className = 'hidden';
      probe.setAttribute('aria-hidden', 'true');
      document.body.appendChild(probe);
      const hiddenApplied = window.getComputedStyle(probe).display === 'none';
      probe.remove();
      return hiddenApplied;
    } catch {
      return true;
    }
  };

  const recoverStylesheet = () => {
    if (recovering || attempts >= 3 || isRateLimited() || isTailwindActive()) return;
    recovering = true;
    attempts += 1;
    const existingLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*="/assets/"]');
    const baseHref = existingLink
      ? existingLink.getAttribute('href')?.split('?')[0] || '/assets/index-recovery.css'
      : '/assets/index-recovery.css';
    const recoveryLink = document.createElement('link');
    recoveryLink.rel = 'stylesheet';
    recoveryLink.href = `${baseHref}?recover=${Date.now()}_${attempts}`;
    recoveryLink.onload = () => {
      recovering = false;
    };
    recoveryLink.onerror = () => {
      recovering = false;
      if (attempts < 3 && !isRateLimited()) {
        window.setTimeout(recoverStylesheet, 1500 * attempts);
      }
    };
    document.head.appendChild(recoveryLink);
  };

  document
    .querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="/assets/"]')
    .forEach((link) => {
      link.addEventListener('error', () => {
        if (!isRateLimited()) recoverStylesheet();
      }, { once: true });
    });

  window.addEventListener('load', () => {
    window.setTimeout(() => {
      if (!isTailwindActive()) recoverStylesheet();
    }, 350);
  }, { once: true });

  window.setTimeout(() => {
    if (document.readyState === 'complete' && !isTailwindActive()) recoverStylesheet();
  }, 3000);
}

installClientErrorReporting();
installStylesheetSelfHealingGuard();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener(
    'load',
    () => {
      window.setTimeout(() => {
        if (!isRateLimited()) {
          void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
        }
      }, 2500);
    },
    { once: true }
  );
}

createRoot(document.getElementById('root')!).render(<App />);
