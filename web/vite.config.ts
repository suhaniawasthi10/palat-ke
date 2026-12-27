import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:3000' },
    fs: {
      allow: [
        import.meta.dirname,
        fileURLToPath(new URL('../shared/fixture.json', import.meta.url)),
      ],
    },
  },
})
