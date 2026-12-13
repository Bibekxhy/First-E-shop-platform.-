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
      rolldownOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, '/');
            if (
              norm.includes('/node_modules/react/') ||
              norm.includes('/node_modules/react-dom/') ||
              norm.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (norm.includes('/node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            if (
              norm.endsWith('/src/components/EmailErrorBanner.tsx') ||
              norm.endsWith('/src/components/LiveLockText.tsx') ||
              norm.endsWith('/src/ops/smtpErrorParser.ts') ||
              norm.endsWith('/src/utils/rateLimitBackoff.ts')
            ) {
              return 'auth-notice';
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
