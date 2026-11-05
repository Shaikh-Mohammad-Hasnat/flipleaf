const MAX_PAGES = 200
const MAX_PDF_BYTES = 200 * 1024 * 1024
const HEAVY_BYTES = 60 * 1024 * 1024
const PAGE_WIDTH = 1600
const PAGE_MAX_SIDE = 2300
const THUMB_WIDTH = 200
const MAX_PAGE_BYTES = 1800 * 1024
const PDFJS = new URL('vendor/pdfjs/', import.meta.url).href

const $ = (id) => document.getElementById(id)
const screens = { pick: $('pick'), work: $('work'), ready: $('ready') }
let book = null
let built = null
let runId = 0

// The hero's book is live only where a mouse can drag it. On a touch screen it would trap the finger that is scrolling the page.
const DEMO = new URL('demo/book.html', import.meta.url).href
const liveBook = matchMedia('(min-width: 1000px) and (hover: hover)').matches
const frame = $('book-frame')
let demoShowing = false
function showInHero(url, hint, isDemo) {
  if (!liveBook) return
  demoShowing = isDemo
  frame.src = `${url}#embed`
  $('book-hint').textContent = hint
}
frame.addEventListener('load', () => {
  // One page turns by itself, so a visitor can see the book is real.
  if (!demoShowing || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  setTimeout(() => {
    if (demoShowing) frame.contentDocument?.querySelector('[data-next]')?.click()
  }, 1400)
})
const showDemo = () => showInHero(DEMO, "This one's live. Drag a page by its corner.", true)
showDemo()

class Problem extends Error {}

function show(name) {
  for (const [key, el] of Object.entries(screens)) el.hidden = key !== name
}

function fail(message) {
  show('pick')
  $('error').textContent = message
  $('error').hidden = false
  $('file').value = ''
}

const toBlob = (canvas, type, quality) => new Promise((done) => canvas.toBlob(done, type, quality))

// Safari can't write WebP and hands back a PNG, which would be far too big, so it gets JPEG instead.
async function encode(canvas, quality) {
  const webp = await toBlob(canvas, 'image/webp', quality)
  if (webp && webp.type === 'image/webp') return webp
  const jpeg = await toBlob(canvas, 'image/jpeg', quality)
  if (!jpeg) throw new Problem('Your browser ran out of memory on a page. Try a desktop browser or a shorter PDF.')
  return jpeg
}

function shrink(source, width) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.max(1, Math.round((source.height * width) / source.width))
  const g = canvas.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function encodePage(canvas) {
  let big
  for (const quality of [0.82, 0.74, 0.64, 0.5]) {
    big = await encode(canvas, quality)
    if (big.size <= MAX_PAGE_BYTES) break
  }
  const small = shrink(canvas, THUMB_WIDTH)
  const thumb = await encode(small, 0.72)
  small.width = small.height = 0
  return { w: canvas.width, h: canvas.height, big, thumb }
}

async function openPdf(file) {
  const head = new TextDecoder('latin1').decode(await file.slice(0, 1024).arrayBuffer())
  if (!head.includes('%PDF-')) throw new Problem("That file isn't a PDF.")
  if (file.size > MAX_PDF_BYTES) throw new Problem('That PDF is over 200 MB. Please compress it first.')
  const pdfjs = await import(`${PDFJS}pdf.min.mjs`)
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: `${PDFJS}cmaps/`,
    standardFontDataUrl: `${PDFJS}standard_fonts/`,
    wasmUrl: `${PDFJS}wasm/`,
    iccUrl: `${PDFJS}iccs/`,
    isEvalSupported: false,
    enableXfa: false,
  })
  try {
    return { task, doc: await task.promise }
  } catch (e) {
    void task.destroy()
    if (e?.name === 'PasswordException') throw new Problem('This PDF has a password. Please remove the password and try again.')
    throw new Problem("This PDF looks damaged and couldn't be opened.")
  }
}

async function renderPage(doc, n) {
  const page = await doc.getPage(n)
  const natural = page.getViewport({ scale: 1 })
  const scale = Math.min(PAGE_WIDTH / natural.width, PAGE_MAX_SIDE / natural.height)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise
  page.cleanup()
  return canvas
}

async function convert(file) {
  const run = ++runId
  $('error').hidden = true
  $('work-name').textContent = file.name
  $('work-count').textContent = 'Opening your PDF...'
  $('bar-fill').style.width = '0'
  show('work')
  let task
  try {
    const opened = await openPdf(file)
    task = opened.task
    const { doc } = opened
    if (run !== runId) return
    if (doc.numPages < 1) throw new Problem("This PDF has no pages.")
    if (doc.numPages > MAX_PAGES) throw new Problem(`This PDF has ${doc.numPages} pages. The limit is ${MAX_PAGES}.`)
    $('bar').setAttribute('aria-valuemax', doc.numPages)
    const pages = []
    for (let n = 1; n <= doc.numPages; n++) {
      $('work-count').textContent = `Page ${n} of ${doc.numPages}`
      $('bar').setAttribute('aria-valuenow', n)
      $('bar-fill').style.width = `${(n / doc.numPages) * 100}%`
      const canvas = await renderPage(doc, n)
      if (run !== runId) return
      pages.push(await encodePage(canvas))
      canvas.width = canvas.height = 0
      if (run !== runId) return
    }
    book = { pages, fileName: file.name }
    built = null
    await showReady()
  } catch (e) {
    if (run !== runId) return
    console.error(e)
    fail(e instanceof Problem ? e.message : "This PDF couldn't be converted. A page may be damaged or too large for this device's memory.")
  } finally {
    void task?.destroy()
  }
}

const bookTitle = () => $('title').value.trim() || 'Untitled book'
const bookDir = () => document.querySelector('input[name="dir"]:checked').value
const htmlSafe = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function base64(blob) {
  return new Promise((done, bad) => {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result).split(',')[1])
    reader.onerror = () => bad(reader.error)
    reader.readAsDataURL(blob)
  })
}

const fetchText = (path) => fetch(new URL(path, import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(path)
  return r.text()
})

const parts = Promise.all([fetchText('reader/template.html'), fetchText('reader/reader.css'), fetchText('reader/reader.js')])
parts.catch(() => {})

async function buildHtml() {
  const title = bookTitle()
  const dir = bookDir()
  if (built && built.title === title && built.dir === dir) return built
  const [template, css, js] = await parts
  const first = book.pages[0]
  const data = JSON.stringify({ title, dir, w: first.w, h: first.h, pages: book.pages.map((p) => [p.w, p.h]), count: `{pages} / ${book.pages.length}` }).replace(/</g, '\\u003c')
  const safe = htmlSafe(title)
  const [before, after] = template
    .replaceAll('{{TITLE}}', () => safe)
    .replaceAll('{{DIR}}', dir)
    .replace('{{CSS}}', () => css)
    .replace('{{DATA}}', () => data)
    .replace('{{JS}}', () => js.replace(/<\/script/gi, '<\\/script'))
    .split('{{PAGES}}')
  const out = [before]
  for (const [i, page] of book.pages.entries()) {
    out.push(`<script type="text/plain" id="p${i}-200" data-type="${page.thumb.type}">${await base64(page.thumb)}</script>\n`)
    out.push(`<script type="text/plain" id="p${i}-1600" data-type="${page.big.type}">${await base64(page.big)}</script>\n`)
  }
  out.push(after)
  if (built) URL.revokeObjectURL(built.url)
  const blob = new Blob(out, { type: 'text/html' })
  built = { title, dir, blob, url: URL.createObjectURL(blob) }
  return built
}

function sizeWords(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

async function refreshStats() {
  const result = await buildHtml()
  const count = book.pages.length
  $('stats').textContent = `${count} ${count === 1 ? 'page' : 'pages'} · ${sizeWords(result.blob.size)}`
  $('heavy').hidden = result.blob.size < HEAVY_BYTES
  return result
}

async function showReady() {
  $('title').value = book.fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim()
  const bitmap = await createImageBitmap(book.pages[0].thumb)
  const cover = $('cover')
  cover.width = bitmap.width
  cover.height = bitmap.height
  cover.getContext('2d').drawImage(bitmap, 0, 0)
  bitmap.close()
  const result = await refreshStats()
  show('ready')
  showInHero(result.url, 'This is your book. Drag a page by its corner.', false)
}

async function withBuild(button, action) {
  button.disabled = true
  try {
    action(await refreshStats())
  } catch (e) {
    console.error(e)
    $('stats').textContent = "Couldn't build the book on this device. Try a desktop browser."
  } finally {
    button.disabled = false
  }
}

$('file').addEventListener('change', (e) => { if (e.target.files[0]) convert(e.target.files[0]) })
const sheet = $('sheet')
for (const type of ['dragenter', 'dragover']) sheet.addEventListener(type, (e) => { e.preventDefault(); sheet.classList.add('over') })
for (const type of ['dragleave', 'drop']) sheet.addEventListener(type, (e) => { e.preventDefault(); sheet.classList.remove('over') })
sheet.addEventListener('drop', (e) => { if (e.dataTransfer.files[0] && !$('pick').hidden) convert(e.dataTransfer.files[0]) })

function startOver() {
  runId++
  book = null
  if (built) URL.revokeObjectURL(built.url)
  built = null
  $('file').value = ''
  $('error').hidden = true
  show('pick')
  if (!demoShowing) showDemo()
}
$('cancel').addEventListener('click', startOver)
$('again').addEventListener('click', startOver)
async function refreshBook() {
  const result = await refreshStats()
  showInHero(result.url, 'This is your book. Drag a page by its corner.', false)
}
$('title').addEventListener('change', refreshBook)
document.querySelectorAll('input[name="dir"]').forEach((el) => el.addEventListener('change', refreshBook))

$('download').addEventListener('click', (e) => withBuild(e.currentTarget, (result) => {
  const name = result.title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'book'
  const link = document.createElement('a')
  link.href = result.url
  link.download = `${name}.html`
  document.body.append(link)
  link.click()
  link.remove()
}))
function openPreview(url) {
  $('preview-frame').src = url
  $('preview-box').hidden = false
  document.body.style.overflow = 'hidden'
}
$('preview').addEventListener('click', (e) => withBuild(e.currentTarget, (result) => openPreview(result.url)))
$('demo-open').addEventListener('click', () => openPreview(DEMO))
$('preview-close').addEventListener('click', () => {
  $('preview-box').hidden = true
  $('preview-frame').removeAttribute('src')
  document.body.style.overflow = ''
})
