# Third-party notices

Flipleaf's own code is under the [MIT License](LICENSE). It also uses the following projects, which keep their own licences.

| Project | Used for | Licence | Licence file |
|---|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | Drawing PDF pages in the browser. Copied to `public/vendor/pdfjs/` by `npm run setup` | Apache 2.0 | `node_modules/pdfjs-dist/LICENSE` |
| [Geist](https://github.com/vercel/geist-font) | The website's font. Shipped in `public/fonts/` | SIL Open Font License 1.1 | `public/fonts/LICENSE` |
| [Archivo](https://github.com/Omnibus-Type/Archivo) | Headings in the made-up sample magazine. Used only to build the sample, so the font file isn't shipped | SIL Open Font License 1.1 | `node_modules/@fontsource-variable/archivo/LICENSE` |

These are used for development only and aren't shipped with the site:

| Project | Used for | Licence |
|---|---|---|
| [Playwright](https://github.com/microsoft/playwright) (`playwright-core`) | Browser tests and building the sample | Apache 2.0 |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | Making test PDFs | MIT |

The "Tideline" sample magazine in `demo/` and `public/demo/` is made up, and its places, people and tide times are invented.

PDFs people convert with Flipleaf belong to them. The licences above don't cover those PDFs or the page images made from them.
