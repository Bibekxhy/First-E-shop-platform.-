import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

import { fileURLToPath } from 'url';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('.', import.meta.url)),
      },
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'scheduler'],
    },
    optimizeDeps: {
      entries: ['index.html', 'src/main.tsx'],
      holdUntilCrawlEnd: true,
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
      ],
    },
    build: {
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            // Keep heavy Firebase SDK strictly isolated in its own lazy chunk.
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'firebase';
            }
            // Bundle React core + Lucide icons into a single vendor chunk to avoid
            // dozens of tiny parallel HTTP requests on preview proxies.
            if (
              id.includes('node_modules/lucide-react') ||
              id.includes('node_modules/react-dom') ||
              id.includes('node_modules/react/') ||
              id.includes('node_modules/scheduler')
            ) {
              return 'vendor';
            }
            // Consolidate small shared app utilities, hooks, context, and base UI
            // primitives that are already required on initial boot into one chunk
            // so index.html preloads ~3 JS files instead of 13+.
            const normalized = id.replace(/\\/g, '/');
            if (
              normalized.includes('/src/context/StoreContext') ||
              normalized.includes('/src/config/shopConfig') ||
              normalized.includes('/src/utils/rateLimitBackoff') ||
              normalized.includes('/src/utils/imageLoadQueue') ||
              normalized.includes('/src/utils/thumbUrl') ||
              normalized.includes('/src/utils/sizeChart') ||
              normalized.includes('/src/utils/delivery') ||
              normalized.includes('/src/utils/locationNeeded') ||
              normalized.includes('/src/hooks/useDialogA11y') ||
              normalized.includes('/src/hooks/useInputDissolveClear') ||
              normalized.includes('/src/components/SkeletonLoaders') ||
              normalized.includes('/src/components/NoChangesNotice') ||
              normalized.includes('/src/components/SheetGrabHandle') ||
              normalized.includes('/src/components/ShopName') ||
              normalized.includes('/src/components/EmailErrorBanner') ||
              normalized.includes('/src/components/OwnerToolShell')
            ) {
              return 'app-core';
            }
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio environment
      hmr: false,
      ws: false,
      watch: null,
    },
  };
});
