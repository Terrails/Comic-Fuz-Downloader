# AGENTS.md

Notes for AI agents working on this repo.

## What this is

A single-file userscript (`comic-fuz-downloader.user.js`) for Tampermonkey/Violentmonkey. It adds a download button to the Comic Fuz web reader (manga, book and magazine viewers), downloads the pages the user can already view, decrypts them, and saves them as a zip.

There is no build step, package manager or test suite. Libraries are loaded through `@require` lines in the userscript header.

## How it works

1. **Metadata.** `initialize()` picks a class from the viewer URL path (`Manga`, `Book`, `Magazine`). It POSTs a protobuf request to the site's viewer API with `credentials: 'include'`:
   - manga: `v1/web_manga_viewer_2` (pages and title are nested under `viewerData`; `Manga.fetchMetadata()` copies them to `metadata.pages` / `metadata.viewerTitle`)
   - book: `v1/book_viewer_3`
   - magazine: `v1/magazine_viewer_3`
2. **Image token.** The viewer API response sets an HttpOnly image token cookie. The image host returns 403 without it, so `fetchImage()` must use `credentials: 'include'`, and the metadata request must happen first.
3. **Images.** Each `metadata.pages[].image` has `imageUrl` (a path relative to the image host), `encryptionKey` and `iv` (hex). URLs containing `.enc` are AES-256-CBC encrypted and decrypted with Web Crypto. Other pages, such as extra or ad pages, are plain JPEGs.
4. **Output.** piexifjs sets each JPEG to 72 DPI (keeps the image unchanged if that fails). JSZip builds the zip, and `saveBlob()` downloads it through a temporary link.
5. **UI.** jQuery injects the button into the footer by CSS-module class **prefix**, because the hashed suffixes change with site deploys:
   - manga: `InternalViewerFooter_footer__wrapper__`
   - book/magazine: `ViewerFooter_footer__buttons__`

## Protobuf schema

- `PROTO` in the script is a hand-written **subset** of the site's schema, with only the fields the script uses. Unknown fields in responses are skipped, so leaving fields out is safe; wrong field numbers are not.
- Look types up with `root.lookupType('v1.Name')` / `root.lookupEnum(...)` (see `protoType()`). A root from `protobuf.parse()` has **no** `root.v1.Name` properties. Using that pattern caused an "Initialization failed!" bug before.
- `DeviceInfo.deviceType` is field **3** and must be `BROWSER` (2).
- **When the site changes:** the site's Next.js `_app` chunk contains the full generated protobufjs module. Find endpoint names by searching for `"v1/` string constants. Find field numbers in each message's `decode` function, for example `case 4: a.chapterId=...`. Analyze the bundle statically with grep or a small brace-matching extractor. Do not execute the site's JavaScript.

## Dependencies

- Keep every `@require` pinned to an exact version on jsDelivr. Never use an unversioned CDN URL: whatever version the CDN serves would then run on a logged-in page.
- Current set: jszip, jQuery 4.x, protobufjs 8.x (full build, needed for `protobuf.parse`), piexifjs.
- jQuery 4 removed `$.trim`, `$.isArray` and similar helpers. Don't use them. The `:first` selector still works.
- Console warnings about source maps returning 404 are expected and harmless. The userscript manager bundles `@require` files, so their relative source map URLs point inside the extension. The maintainer chose to leave them.

## Testing

No automated tests exist. Approaches that worked:

- `node --check comic-fuz-downloader.user.js` for syntax.
- **Node harness:** install the pinned library versions from npm into a scratch directory and load their browser builds as globals (Node's `vm` module). Then evaluate the userscript with stubbed `window.location`, `document` and a jQuery stub. To reach functions inside closures, string-replace a line that assigns them to `globalThis` into the source before evaluating it. Node's `fetch` has no cookie jar, so:
  - add an `Origin` header for the site to requests
  - capture the image token from the viewer API's `set-cookie` and send it on image requests
- **jsdom** works for UI checks (button injection, range inputs, debounce clamping). In jsdom, JSZip's `generateAsync` never resolves, with any jQuery version. Test packaging with the plain `vm` harness instead.
- Free manga chapters and book previews work without logging in. Magazine viewer requests returned 404 for every ID tried anonymously, so magazine support is only checked against the site's own request code. Final checks belong in a real browser.

## Conventions

- Bump `@version` in the userscript header and add an entry to the README changelog for releases.
- MIT licensed. This is a fork: keep the original author's copyright line in `LICENSE` and the Credits section in the README.
