// Rebuilds public/demo/ from demo/source.html by running the sample through the real site. Run it after changing the reader.
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { serve } from './serve.mjs'

const OUT = 'public/demo/'
mkdirSync(OUT, { recursive: true })
const server = await serve(4179)
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const sourcePage = await browser.newPage({ viewport: { width: 560, height: 794 }, deviceScaleFactor: 2 })
  await sourcePage.goto(pathToFileURL(resolve('demo/source.html')).href)
  await sourcePage.evaluate(() => document.fonts.ready)
  const pdf = await sourcePage.pdf({ preferCSSPageSize: true, printBackground: true })
  const pages = sourcePage.locator('.page')
  for (const n of [1, 2, 3, 4]) await pages.nth(n - 1).screenshot({ path: `${OUT}p${n}.jpg`, type: 'jpeg', quality: 82 })

  const maker = await (await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } })).newPage()
  await maker.goto('http://127.0.0.1:4179/')
  await maker.setInputFiles('#file', { name: 'Tideline No. 12.pdf', mimeType: 'application/pdf', buffer: pdf })
  await maker.waitForSelector('#ready:not([hidden])', { timeout: 120000 })
  const [download] = await Promise.all([maker.waitForEvent('download'), maker.click('#download')])
  await download.saveAs(`${OUT}book.html`)
  console.log('demo rebuilt:', await maker.textContent('#stats'))
} finally {
  await browser.close()
  server.close()
}
