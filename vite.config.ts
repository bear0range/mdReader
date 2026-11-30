import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4174' },
    watch: { ignored: ['**/.tools/**', '**/.tmp/**', '**/release/**', '**/test-results/**'] },
  },
  build: { chunkSizeWarningLimit: 2200 },
});
