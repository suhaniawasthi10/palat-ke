import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { parseRelease } from './src/example.ts'

// Vite copies everything in public/. Refuse incomplete or unreviewed packages
// before starting a dev server or emitting a production build.
function hasExample() {
  const directory = new URL('./public/example/', import.meta.url)
  if (!existsSync(directory)) return false
  const files = readdirSync(directory, { withFileTypes: true })
  if (!files.length) return false
  const release = parseRelease(JSON.parse(readFileSync(new URL('story.json', directory), 'utf8')))
  if (!release) throw new Error('Check the publication approval, cuts, links and captions in example/story.json.')
  const expected = ['story.json', release.audio.me, release.audio.parent]
  if (files.length !== 3 || !files.every(file => file.isFile() && expected.includes(file.name))) {
    throw new Error('The example directory must contain exactly the manifest and its two released recordings.')
  }
  return true
}

export default defineConfig({
  plugins: [react()],
  define: { __HAS_EXAMPLE__: JSON.stringify(hasExample()) },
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
