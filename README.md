# Flipleaf

**Turn a PDF into a flipbook with pages that really turn.** Flipleaf runs in your browser and gives you one HTML file that opens offline.

**Live site:** [flipleaf.vercel.app](https://flipleaf.vercel.app)

![The Flipleaf website, with a PDF upload box beside an open sample book](docs/screenshot.png)

## Features

- **Real page turns:** pages bend from wherever you hold them, follow your finger or mouse, and fall with weight. They're drawn with plain WebGL, with a simpler 2D version if WebGL isn't available.
- **One offline file:** the reader and every page are packed into a single `.html` file.
- **Private by design:** your PDF is converted in your browser and is never sent to a server. There's no sign-up.
- **Find a page:** type a page number, or pick from the thumbnails.
- **One or two pages:** phones held upright show one page. On a bigger screen, a button switches between one page and an open book.
- **Sharp text:** pages are stored up to 1600 px wide, and you can zoom in.
- **Right-to-left books:** pages turn the right way for Urdu, Arabic and similar books.

## How it works

1. [PDF.js](https://github.com/mozilla/pdf.js) draws each page onto a canvas in your browser.
2. Each page is saved as WebP, or JPEG where the browser can't write WebP, along with a small thumbnail.
3. The images are combined with the reader into one HTML file. Each page is stored as base64 and only decoded when it's needed.

There's no backend, so the site can be hosted as plain static files.

## Run it locally

You need [Node.js](https://nodejs.org/) 18 or newer.

```bash
git clone https://github.com/Shaikh-Mohammad-Hasnat/flipleaf.git
cd flipleaf
npm install
npm run setup
npm start
```

Then open <http://localhost:4173>.

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Copies PDF.js and the font from `node_modules` into `public/` |
| `npm start` | Serves `public/` at <http://localhost:4173> |
| `npm test` | Runs the full flow in your installed Chrome with made-up PDFs |
| `npm run demo` | Rebuilds the sample book in `public/demo/`. Run it after changing the reader |

## Deploy

Run `npm run setup`, then upload the `public/` folder to any static host.

This repo is set up for Vercel, which runs `npm run setup` as its build step. If you host your own copy, change `flipleaf.vercel.app` in `public/index.html`, `public/robots.txt` and `public/sitemap.xml` to your own address.

## Project structure

```text
public/             The website, served as it is
  index.html        The page
  app.js            PDF conversion and building the download
  style.css         The website's styles
  reader/           The book reader that goes inside every download
  demo/             The sample book shown on the page
  vendor/ fonts/    PDF.js (not in git) and the font, copied by npm run setup
demo/source.html    The made-up magazine the sample is built from
scripts/            Setup, local server and sample builder
tests/e2e.mjs       Browser tests
```

## Limits

- Up to 200 pages and 200 MB per PDF.
- Password-protected PDFs need the password removed first.
- Pages are images, so text can't be selected or searched, and links in the PDF don't work.
- A wide two-page spread is fitted inside one page, so it looks small.
- Big books make big files, roughly 0.1 to 0.5 MB per page, and may be slow on older phones.
- Chat apps may not preview the HTML file properly, so readers should save it and open it in a browser.

## Browser testing

The automated tests run in Chrome on Windows, including emulated phone screens. Safari, Firefox and real phones haven't been fully tested yet, so bug reports for them are especially useful.

## Contributing

Issues and pull requests are welcome. Please run `npm test` before opening a pull request.

## License

Flipleaf is released under the [MIT License](LICENSE). Third-party components keep their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
