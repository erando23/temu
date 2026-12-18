import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), {
    name: 'temu-public-assets',
    apply: 'build',
    async writeBundle({dir}, bundle) {
      if (!dir) return
      const worker = join(dir, 'sw.js')
      const template = await readFile(worker, 'utf8')
      const assets = Object.keys(bundle).filter(name => /^assets\/[\w.-]+\.(js|css|woff2)$/.test(name))
      const source = template.replace('/* assets */', assets.map(name => ', ' + JSON.stringify('/' + name)).join(''))
      const hash = createHash('sha256').update(source)
      for (const file of ['temu.svg', 'temu-192.png', 'temu-512.png', 'manifest.webmanifest']) {
        hash.update(await readFile(join(dir, file)))
      }
      await writeFile(worker, source.replace('__REVISION__', hash.digest('hex').slice(0, 16)))
    },
  }],
  test: { include: ['tests/**/*.test.ts'] }
})
