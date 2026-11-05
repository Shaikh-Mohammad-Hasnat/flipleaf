// Copies pdf.js and the fonts from node_modules into public/, because the site is plain static files with no build step.
import { cpSync, mkdirSync } from 'node:fs'

const pdfjs = 'node_modules/pdfjs-dist/'
const out = 'public/vendor/pdfjs/'
mkdirSync(out, { recursive: true })
for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) cpSync(`${pdfjs}legacy/build/${file}`, out + file)
cpSync(`${pdfjs}LICENSE`, `${out}LICENSE`)
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(pdfjs + dir, out + dir, { recursive: true })

mkdirSync('public/fonts', { recursive: true })
cpSync('node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', 'public/fonts/geist.woff2')
cpSync('node_modules/@fontsource-variable/geist/LICENSE', 'public/fonts/LICENSE')
console.log('public/ is ready')
