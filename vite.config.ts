import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  assetsInclude: ['**/*.glsl'],
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.glsl': 'text',
      },
    },
  },
  server: {
    port: 5173,
    open: true,
  },
});
