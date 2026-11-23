import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev mode, the API runs in `boxhand --dev` (default port 7878).
const api = process.env.BOXHAND_API ?? 'http://127.0.0.1:7878';

export default defineConfig({
	plugins: [react()],
	build: { outDir: 'build', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
	server: { proxy: { '/api': { target: api, changeOrigin: true } } }
});
