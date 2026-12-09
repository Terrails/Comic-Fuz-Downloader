# Comic Fuz Downloader

A userscript that downloads comics from the [Comic Fuz](https://comic-fuz.com) reader and packages them as a zip file.

It can only download what you can already read: free chapters, free previews, and titles you have bought. Pages you can't view in the reader can't be downloaded either.

## Install

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open [comic-fuz-downloader.user.js](https://raw.githubusercontent.com/Terrails/Comic-Fuz-Downloader/main/comic-fuz-downloader.user.js) and confirm the install.

If you have the original script from Greasy Fork installed, disable it first so you don't get two download buttons.

## Usage

1. Open a manga chapter, book or magazine in the Comic Fuz reader.
2. Click the middle of the page to show the reader's footer bar.
3. Optionally set the page range, then click **Download** in the footer.

   ![Download Button](./imgs/download.png)

4. Wait while the pages are downloaded and packaged. Large books take a while, but you can keep reading in the meantime.
5. The zip is saved when packaging finishes.

## Changelog

### 1.0.0 (2026/12/09)

First release of this fork.

- Support the updated Comic Fuz website:
  - Manga uses the new `web_manga_viewer_2` API.
  - Books and magazines use the new `book_viewer_3` and `magazine_viewer_3` APIs.
  - Image requests send the image token cookie the site now requires.
- Replace the external protobuf message file with a small inline schema.
- Trim dependencies:
  - Remove axios, crypto-js, lodash, FileSaver and jszip-utils, using built-in browser features (`fetch`, Web Crypto, download links) instead.
  - Update jszip to 3.10.2, jQuery to 4.1.0 and protobufjs to 8.8.1, all pinned to exact versions.
- Keep a page in the zip even if setting its DPI fails, instead of leaving it out.
- Log initialization errors to the browser console.

## Credits

This project is a fork of [Comic Fuz Downloader](https://github.com/CircleLiu/Comic-Fuz-Downloader) by [CircleLiu](https://github.com/CircleLiu). The original project stopped working after Comic Fuz updated its website and is no longer maintained. Thanks to CircleLiu and everyone who contributed to the original.

## License

[MIT](./LICENSE)
