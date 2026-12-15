import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue()],
  base: './',
  server: { fs: { allow: ['.', fileURLToPath(new URL('../../assets', import.meta.url)),
    fileURLToPath(new URL('../../cases', import.meta.url)), fileURLToPath(new URL('../../docs/figures/engineering', import.meta.url))] } },
  build: { assetsInlineLimit: 0, sourcemap: false },
})
