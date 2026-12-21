import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        // REHABLAB_API_TARGET permite apuntar a otra API (pruebas en puertos alternos)
        target: process.env.REHABLAB_API_TARGET ?? 'http://localhost:8000',
        changeOrigin: true,
        // Que el proxy siga los 307/308 de FastAPI internamente, sin exponerlos al navegador
        followRedirects: true,
      },
    },
  },
})
