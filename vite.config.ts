import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const isVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true';

export default defineConfig({
  plugins: [react()],
  base: '/',
  resolve: {
    alias: isVercel
      ? {
          '@appdeploy/client': fileURLToPath(
            new URL('./src/vercel-client.ts', import.meta.url)
          ),
        }
      : {},
  },
  define: {
    'import.meta.env.VITE_DEPLOY_TARGET': JSON.stringify(
      isVercel ? 'vercel' : 'appdeploy'
    ),
  },
  build: {
    outDir: process.env.APPDEPLOY_VITE_OUT_DIR || 'dist',
    sourcemap:
      process.env.APPDEPLOY_VITE_SOURCEMAP === 'hidden' ? 'hidden' : false,
    target: ['chrome87', 'edge88', 'firefox78', 'safari14'],
  },
});
