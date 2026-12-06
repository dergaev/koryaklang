import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ plugins: [react], base: './' })

return {
  base: '/koryaklang/',
  build: {
    sourcemap: emitSourcemaps ? 'inline' : false,
    minify: !emitSourcemaps,
  },
