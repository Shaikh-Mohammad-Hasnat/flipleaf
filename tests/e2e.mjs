// Runs the whole path in real Chrome with made-up PDFs: node tests/e2e.mjs <folder for output files>
import { mkdirSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { serve } from '../scripts/serve.mjs'

const OUT = process.argv[2] || 'test-output'
mkdirSync(OUT, { recursive: true })
const URL_MAKER = 'http://127.0.0.1:4179/'
let failed = 0
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? `  (${extra})` : ''}`); if (!ok) failed++ }

const WORDS = 'The quick brown fox jumps over the lazy dog while small print should stay sharp and easy to read on every screen we test today.'
async function makePdf(pages, wideAt = -1) {
  const pdf = await PDFDocument.create()
  const serif = await pdf.embedFont(StandardFonts.TimesRoman)
  const sans = await pdf.embedFont(StandardFonts.HelveticaBold)
  const colours = [rgb(0.55, 0.2, 0.13), rgb(0.1, 0.3, 0.5), rgb(0.15, 0.42, 0.25), rgb(0.42, 0.25, 0.5)]
  for (let n = 1; n <= pages; n++) {
    const size = n === wideAt ? [842, 595] : [595, 842]
    const page = pdf.addPage(size)
    page.drawRectangle({ x: 0, y: size[1] - 150, width: size[0], height: 150, color: colours[n % 4] })
    page.drawText(`Page ${n}`, { x: 40, y: size[1] - 100, size: 52, font: sans, color: rgb(1, 1, 1) })
    for (let line = 0; line < 42; line++) page.drawText(`${line + 1}. ${WORDS}`, { x: 40, y: size[1] - 180 - line * 14, size: 8, font: serif, color: rgb(0.1, 0.1, 0.1) })
  }
  return Buffer.from(await pdf.save({ useObjectStreams: false }))
}

function locked(pdf) {
  const hex = 'ab'.repeat(32)
  const text = pdf.toString('latin1').replace(/(trailer\s*<<)/, `$1 /Encrypt << /Filter /Standard /V 1 /R 2 /O <${hex}> /U <${hex}> /P -4 >> /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]`)
  return Buffer.from(text, 'latin1')
}

const server = await serve(4179)
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })

async function openMaker(viewport, extra = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true, ...extra })
  const page = await context.newPage()
  const errors = []
  const sent = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`) })
  await page.goto(URL_MAKER)
  return { context, page, errors, sent }
}
const pdfFile = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer })

async function makeBook(page, file, dir, target) {
  await page.setInputFiles('#file', file)
  await page.waitForSelector('#ready:not([hidden])', { timeout: 120000 })
  if (dir === 'rtl') { await page.locator('input[value="rtl"]').check({ force: true }); await page.waitForTimeout(400) }
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')])
  await download.saveAs(target)
  return download.suggestedFilename()
}

async function openBook(target, viewport, extra = {}) {
  const context = await browser.newContext({ viewport, ...extra })
  await context.setOffline(true)
  const page = await context.newPage()
  const outside = [], errors = []
  page.on('request', (r) => { if (!/^(file|blob|data):/.test(r.url())) outside.push(r.url()) })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pathToFileURL(target).href)
  await page.waitForFunction(() => window.__mag && window.__mag.state().loaded > 0)
  await page.waitForTimeout(900)
  return { context, page, outside, errors }
}
// The headline must stay inside its own column, at every width.
const headlineFits = (page) => page.evaluate(() => {
  const line = document.querySelector('h1 span').getBoundingClientRect(), column = document.querySelector('.hero-copy').getBoundingClientRect()
  return line.right <= column.right + 1 && line.right <= innerWidth
})
const state = (page) => page.evaluate(() => window.__mag.state())
const settle = (page) => page.waitForFunction(() => window.__mag.state().turns === 0, null, { timeout: 8000 })
// A point on the book in screen pixels: x and y are in book units, from the spine and the middle.
const pointOn = (page, x, y) => page.evaluate(([a, b]) => { const m = window.__mag; return m.screen(a + m.cx(), b) }, [x, y])

try {
  const main = await makePdf(12)
  const odd = await makePdf(7, 5)

  // the maker's look and its refusals
  const desk = await openMaker({ width: 1280, height: 800 })
  await desk.page.frameLocator('#book-frame').locator('[data-book-canvas]').waitFor({ state: 'attached' })
  await desk.page.waitForFunction(() => { const w = document.getElementById('book-frame').contentWindow; return w.__mag && w.__mag.state().k === 1 && w.__mag.state().turns === 0 }, null, { timeout: 12000 })
  check(true, 'the hero book is live and turns a page by itself')
  check((await desk.page.title()).includes('Flipleaf'), 'the page title has the name')
  check((await desk.page.getAttribute('link[rel="canonical"]', 'href')) === 'https://flipleaf.vercel.app/', 'the canonical address is set')
  for (const file of ['robots.txt', 'sitemap.xml', 'og.png', 'favicon.svg']) check((await desk.context.request.get(URL_MAKER + file)).ok(), `${file} is served`)
  const ldJson = JSON.parse(await desk.page.textContent('script[type="application/ld+json"]'))
  check(ldJson[0].name === 'Flipleaf', 'structured data names the site')
  for (const width of [1920, 1280, 1000, 768, 390, 320]) {
    await desk.page.setViewportSize({ width, height: 800 })
    check(await headlineFits(desk.page), `the headline fits at ${width} px`)
    check(await desk.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width} px`)
  }
  await desk.page.setViewportSize({ width: 1280, height: 800 })
  await desk.page.waitForTimeout(400)
  await desk.page.screenshot({ path: join(OUT, 'maker-1280.png') })
  await desk.page.screenshot({ path: join(OUT, 'maker-1280-full.png'), fullPage: true })
  const refuse = async (label, file, pattern) => {
    await desk.page.setInputFiles('#file', file)
    await desk.page.waitForSelector('#error:not([hidden])', { timeout: 60000 })
    const text = await desk.page.textContent('#error')
    check(pattern.test(text), `refuses ${label}`, text)
    await desk.page.evaluate(() => { document.getElementById('error').hidden = true })
  }
  await refuse('a file that is not a PDF', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('hello there') }, /isn't a PDF/)
  await refuse('a damaged PDF', pdfFile('bad.pdf', Buffer.from('%PDF-1.7\nnot really a pdf at all')), /damaged/)
  await refuse('a password-protected PDF', pdfFile('locked.pdf', locked(main)), /password/)
  await refuse('too many pages', pdfFile('long.pdf', await makePdf(201)), /limit is 200/)

  // PDF to file
  const started = Date.now()
  const target = join(OUT, 'book.html')
  const name = await makeBook(desk.page, pdfFile('Spring_Issue-2026.pdf', main), 'ltr', target)
  check(name === 'Spring Issue 2026.html', 'download gets a readable name', name)
  check(statSync(target).size > 100000, 'the file holds the pages', `${(statSync(target).size / 1048576).toFixed(1)} MB, ${((Date.now() - started) / 1000).toFixed(1)} s`)
  await desk.page.screenshot({ path: join(OUT, 'ready-1280.png') })
  await desk.page.click('#preview')
  await desk.page.frameLocator('#preview-frame').locator('[data-page]').waitFor()
  await desk.page.waitForTimeout(800)
  check((await desk.page.frameLocator('#preview-frame').locator('[data-page]').inputValue()) === '1' && (await desk.page.frameLocator('#preview-frame').locator('[data-total]').textContent()) === '/ 12', 'preview shows the book')
  check((await desk.page.locator('#book-hint').textContent()).includes('your book'), 'the hero now shows your own book')
  await desk.page.click('#preview-close')
  check(desk.errors.length === 0, 'no page errors in the maker', desk.errors.join('; '))
  check(desk.sent.length === 0, 'the PDF is never sent anywhere', desk.sent.join(' '))

  // a title cannot break out of the file
  await desk.page.fill('#title', '</title><script>window.__bad=1</script>')
  await desk.page.dispatchEvent('#title', 'change')
  await desk.page.waitForTimeout(400)
  const nasty = join(OUT, 'nasty.html')
  const [nastyDownload] = await Promise.all([desk.page.waitForEvent('download'), desk.page.click('#download')])
  await nastyDownload.saveAs(nasty)
  const bad = await openBook(nasty, { width: 800, height: 600 })
  check(!(await bad.page.evaluate(() => window.__bad)), 'a title with script in it stays plain text')
  await bad.context.close()
  await desk.context.close()

  // laptop, opened from disk, offline
  const lap = await openBook(target, { width: 1280, height: 800 })
  let s = await state(lap.page)
  check(s.webgl, 'WebGL paper is on')
  check(s.page[0] === 0 && s.page.length === 1, 'opens on the cover alone')
  await lap.page.keyboard.press('ArrowRight')
  await settle(lap.page)
  s = await state(lap.page)
  check(s.page.join() === '1,2', 'arrow key opens pages 2 and 3', s.page.join())
  const from = await pointOn(lap.page, 0.62, 0.42), to = await pointOn(lap.page, -0.5, 0.25)
  await lap.page.mouse.move(from.x, from.y)
  await lap.page.mouse.down()
  await lap.page.mouse.move((from.x + to.x) / 2, from.y - 40, { steps: 12 })
  await lap.page.waitForTimeout(250)
  await lap.page.screenshot({ path: join(OUT, 'book-1280-midturn.png') })
  await lap.page.mouse.move(to.x, to.y, { steps: 8 })
  await lap.page.mouse.up()
  await settle(lap.page)
  s = await state(lap.page)
  check(s.page.join() === '3,4', 'dragging a corner turns the page', s.page.join())
  await lap.page.waitForTimeout(500)
  await lap.page.screenshot({ path: join(OUT, 'book-1280.png') })
  // one page or two, on a laptop
  check(!(await lap.page.isHidden('[data-view]')), 'the laptop has the view button')
  await lap.page.click('[data-view]')
  await lap.page.waitForTimeout(300)
  s = await state(lap.page)
  check(s.single && s.page.join() === '3', 'one-page view keeps your place', s.page.join())
  await lap.page.screenshot({ path: join(OUT, 'book-1280-single.png') })
  await lap.page.keyboard.press('ArrowRight')
  await lap.page.waitForTimeout(230)
  await lap.page.screenshot({ path: join(OUT, 'book-1280-single-turn.png') })
  await settle(lap.page)
  check((await state(lap.page)).page.join() === '4', 'arrow key turns one page')
  const a = await pointOn(lap.page, 0.6, 0.42), b = await pointOn(lap.page, -0.5, 0.3)
  await lap.page.mouse.move(a.x, a.y)
  await lap.page.mouse.down()
  await lap.page.mouse.move(b.x, b.y, { steps: 14 })
  await lap.page.mouse.up()
  await settle(lap.page)
  check((await state(lap.page)).page.join() === '5', 'dragging turns one page', (await state(lap.page)).page.join())
  await lap.page.keyboard.press('ArrowLeft')
  await settle(lap.page)
  check((await state(lap.page)).page.join() === '4', 'going back works in one-page view')
  await lap.page.click('[data-view]')
  await lap.page.waitForTimeout(300)
  s = await state(lap.page)
  check(!s.single && s.page.includes(4), 'two-page view keeps your place', s.page.join())

  // the page finder
  const goTo = async (page, text) => { await page.click('[data-page]'); await page.keyboard.type(text); await page.keyboard.press('Enter'); await page.waitForTimeout(100); await settle(page); return (await state(page)).page }
  check((await goTo(lap.page, '9')).includes(8), 'typing 9 goes to page 9')
  check((await lap.page.inputValue('[data-page]')) === '8–9', 'the box then shows the pages on view', await lap.page.inputValue('[data-page]'))
  check((await goTo(lap.page, '1')).join() === '0', 'typing 1 goes back to the cover')
  check((await goTo(lap.page, '999')).includes(11), 'a number past the end goes to the last page')
  const stayed = (await state(lap.page)).page.join()
  check((await goTo(lap.page, 'abc')).join() === stayed, 'letters change nothing')
  await lap.page.click('[data-page]')
  await lap.page.keyboard.press('ArrowLeft')
  await lap.page.waitForTimeout(150)
  check((await state(lap.page)).page.join() === stayed, 'arrow keys inside the box do not turn pages')
  await lap.page.keyboard.press('Escape')
  await goTo(lap.page, '5')
  await lap.page.waitForTimeout(500)
  await lap.page.screenshot({ path: join(OUT, 'book-1280-finder.png') })
  await lap.page.click('[data-thumbs]')
  await lap.page.waitForTimeout(700)
  const inked = await lap.page.evaluate(() => { const c = document.querySelector('.mg-th canvas'); return c.width > 100 })
  check(inked, 'thumbnails come from inside the file')
  await lap.page.click('[data-thumbs]')
  check(lap.outside.length === 0, 'nothing is requested from the network', lap.outside.join(' '))
  check(lap.errors.length === 0, 'no page errors in the book', lap.errors.join('; '))
  await lap.context.close()

  // phone, opened from disk, offline, a real finger
  const phone = await openBook(target, { width: 390, height: 844 }, { deviceScaleFactor: 3, hasTouch: true, isMobile: true })
  s = await state(phone.page)
  check(s.single, 'phone gets the one-page view')
  check(await phone.page.isHidden('[data-view]'), 'a phone held upright has no view button')
  const size = await phone.page.evaluate(() => { const c = document.querySelector('[data-book-canvas]'), r = c.getBoundingClientRect(); return [c.width, c.height, r.width, r.height, devicePixelRatio] })
  check(Math.abs(size[0] - size[2] * size[4]) <= 1 && Math.abs(size[1] - size[3] * size[4]) <= 1, 'canvas has every pixel of the phone screen', `${size[0]}x${size[1]}`)
  check(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll on the phone')
  const cdp = await phone.context.newCDPSession(phone.page)
  const swipe = async (x1, x2, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y }] })
    for (let n = 1; n <= 10; n++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + ((x2 - x1) * n) / 10, y }] }); await phone.page.waitForTimeout(16) }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await swipe(340, 60, 500)
  await settle(phone.page)
  s = await state(phone.page)
  check(s.page[0] === 1, 'a finger swipe turns the page', String(s.page[0]))
  await phone.page.waitForTimeout(600)
  await phone.page.screenshot({ path: join(OUT, 'book-390.png') })
  await phone.page.fill('[data-page]', '10')
  await phone.page.keyboard.press('Enter')
  await phone.page.waitForTimeout(100)
  await settle(phone.page)
  check((await state(phone.page)).page[0] === 9, 'the page finder works on the phone')
  check((await state(phone.page)).single, 'the phone stays in one-page view')
  check(await phone.page.evaluate(() => getComputedStyle(document.querySelector('[data-page]')).fontSize === '16px'), 'the box will not make an iPhone zoom in')
  check(phone.errors.length === 0, 'no page errors on the phone', phone.errors.join('; '))
  await phone.context.close()
  const tiny = await openBook(target, { width: 320, height: 568 }, { deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  const bar = await tiny.page.evaluate(() => { const b = document.querySelector('.mg-bar'); return [b.scrollWidth, b.clientWidth, document.documentElement.scrollWidth] })
  check(bar[0] <= bar[1] && bar[2] <= 320, 'the toolbar fits a 320 px phone', bar.join(' '))
  await tiny.context.close()

  // right to left, an odd page count and one wide page
  const rtlSide = await openMaker({ width: 390, height: 844 }, { deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  await rtlSide.page.waitForTimeout(400)
  await rtlSide.page.screenshot({ path: join(OUT, 'maker-390.png') })
  await rtlSide.page.screenshot({ path: join(OUT, 'maker-390-full.png'), fullPage: true })
  check(await rtlSide.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll on the site at 390')
  check(await rtlSide.page.evaluate(() => !document.getElementById('book-frame').getAttribute('src')), 'phones do not load the hero book until asked')
  await rtlSide.page.click('#demo-open')
  await rtlSide.page.frameLocator('#preview-frame').locator('[data-page]').waitFor()
  await rtlSide.page.click('#preview-close')
  const rtlFile = join(OUT, 'book-rtl.html')
  await makeBook(rtlSide.page, pdfFile('rtl.pdf', odd), 'rtl', rtlFile)
  await rtlSide.page.screenshot({ path: join(OUT, 'ready-390.png'), fullPage: true })
  await rtlSide.context.close()
  const rtl = await openBook(rtlFile, { width: 1280, height: 800 })
  await rtl.page.keyboard.press('ArrowLeft')
  await settle(rtl.page)
  s = await state(rtl.page)
  check(s.page.join() === '1,2', 'in a right-to-left book the left arrow goes forward', s.page.join())
  await rtl.page.keyboard.press('End')
  await settle(rtl.page)
  s = await state(rtl.page)
  check(s.page.includes(6), 'an odd page count reaches the last page', s.page.join())
  await rtl.page.keyboard.press('Home')
  await settle(rtl.page)
  await rtl.page.click('[data-view]')
  await rtl.page.keyboard.press('ArrowLeft')
  await settle(rtl.page)
  check((await state(rtl.page)).page.join() === '1', 'one-page view turns the right way in a right-to-left book', (await state(rtl.page)).page.join())
  await rtl.page.setViewportSize({ width: 500, height: 800 })
  await rtl.page.waitForTimeout(300)
  s = await state(rtl.page)
  check(s.single && await rtl.page.isHidden('[data-view]'), 'a narrow window hides the view button')
  await rtl.context.close()
} catch (e) {
  check(false, 'test run', e.message)
} finally {
  await browser.close()
  server.close()
}
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED')
process.exit(failed ? 1 : 0)
