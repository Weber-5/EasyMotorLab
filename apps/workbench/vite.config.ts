import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { distributionGate } from './scripts/inventory'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue(), distributionGate()],
  publicDir: false,
  base: './',
  clearScreen: false,
  server: {
    strictPort: true,
    fs: {
      allow: [
        '.',
        '../../assets',
        '../../tests/fixtures',
        '../../cases',
        '../../docs/figures/engineering',
      ].map((directory) => fileURLToPath(new URL(directory, import.meta.url))),
    },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three/')) return 'three'
        },
      },
    },
  },
})
