// ==UserScript==
// @name              Comic Fuz Downloader
// @name:en           Comic Fuz Downloader
// @namespace         https://github.com/Terrails
// @version           1.0.0
// @description       Download comics from the Comic Fuz reader as a zip (based on CircleLiu's Comic Fuz Downloader)
// @description:en    Download comics from the Comic Fuz reader as a zip (based on CircleLiu's Comic Fuz Downloader)
// @author            Terrails (original by CircleLiu)
// @license           MIT
// @match             https://comic-fuz.com/book/viewer*
// @match             https://comic-fuz.com/magazine/viewer*
// @match             https://comic-fuz.com/manga/viewer*
// @run-at            document-start
// @grant             none

// @require           https://cdn.jsdelivr.net/npm/jszip@3.10.2/dist/jszip.min.js
// @require           https://cdn.jsdelivr.net/npm/jquery@4.1.0/dist/jquery.min.js
// @require           https://cdn.jsdelivr.net/npm/protobufjs@8.8.1/dist/protobuf.min.js
// @require           https://cdn.jsdelivr.net/npm/piexifjs@1.0.6/piexif.min.js

// @homepageURL       https://github.com/Terrails/Comic-Fuz-Downloader
// @supportURL        https://github.com/Terrails/Comic-Fuz-Downloader/issues
// @updateURL         https://raw.githubusercontent.com/Terrails/Comic-Fuz-Downloader/main/comic-fuz-downloader.user.js
// @downloadURL       https://raw.githubusercontent.com/Terrails/Comic-Fuz-Downloader/main/comic-fuz-downloader.user.js
// ==/UserScript==

;(function () {
  'use strict'

  const DEFAULT_CONFIGS = {
    // `timeout` specifies the number of milliseconds before the request times out.
    // If the request takes longer than `timeout`, the request will be aborted/retried.
    // `0` is never timeout
    timeout: 60000,
    // The number of times to retry before failing.
    maxRetries: 3,
    //the delay in milliseconds between retried requests.
    retryDelay: 1000,
  }

  // Subset of the site's protobuf schema (only the fields this script needs).
  // Field numbers were taken from the comic-fuz.com web bundle.
  const PROTO = `
    syntax = "proto3";
    package v1;

    message DeviceInfo {
      enum DeviceType { IOS = 0; ANDROID = 1; BROWSER = 2; }
      DeviceType deviceType = 3;
    }

    message UserPoint {
      uint32 event = 1;
      uint32 paid = 2;
    }

    message ViewerMode {
      enum ImageQuality { NORMAL = 0; HIGH = 1; }
      ImageQuality imageQuality = 1;
    }

    message Sns {
      string body = 1;
      string url = 2;
    }

    message ViewerPage {
      message Image {
        string imageUrl = 1;
        string urlScheme = 2;
        string iv = 3;
        string encryptionKey = 4;
        uint32 imageWidth = 5;
        uint32 imageHeight = 6;
        bool isExtraPage = 7;
      }
      Image image = 1;
    }

    message BookIssue {
      uint32 bookIssueId = 1;
      string bookIssueName = 2;
    }

    message MagazineIssue {
      uint32 magazineIssueId = 1;
      string magazineIssueName = 2;
      string magazineName = 17;
    }

    message Manga {
      uint32 mangaId = 1;
      string mangaName = 2;
    }

    message BookViewer3Request {
      DeviceInfo deviceInfo = 1;
      uint32 bookIssueId = 2;
      bool purchaseRequest = 3;
      uint32 consumePaidPoint = 4;
      ViewerMode viewerMode = 5;
    }

    message BookViewer3Response {
      repeated ViewerPage pages = 1;
      Sns sns = 3;
      BookIssue bookIssue = 8;
    }

    message MagazineViewer3Request {
      DeviceInfo deviceInfo = 1;
      uint32 magazineIssueId = 2;
      bool purchaseRequest = 3;
      uint32 consumePaidPoint = 4;
      ViewerMode viewerMode = 5;
    }

    message MagazineViewer3Response {
      message Content {
        uint32 startPage = 1;
        string mangaName = 2;
      }
      repeated ViewerPage pages = 1;
      Sns sns = 3;
      repeated Content tableOfContents = 4;
      MagazineIssue magazineIssue = 9;
    }

    message WebMangaViewer2Request {
      DeviceInfo deviceInfo = 1;
      bool useTicket = 2;
      UserPoint consumePoint = 3;
      uint32 chapterId = 4;
    }

    message WebMangaViewer2Response {
      message ViewerData {
        string viewerTitle = 1;
        repeated ViewerPage pages = 2;
      }
      ViewerData viewerData = 2;
      Sns sns = 4;
      Manga manga = 11;
      uint32 chapterId = 12;
    }
  `
  const root = protobuf.parse(PROTO).root
  const protoType = (name) => root.lookupType(`v1.${name}`)

  const imgBaseUrl = 'https://img.comic-fuz.com'
  const apiBaseUrl = 'https://api.comic-fuz.com'

  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

  const debounce = (fn, ms) => {
    let timer
    return (...args) => {
      clearTimeout(timer)
      timer = setTimeout(() => fn(...args), ms)
    }
  }

  // Fetches an image as bytes, retrying on failure.
  // Images require the `fuz_image_token` cookie set by the viewer API.
  async function fetchImage(imageUrl) {
    const { timeout, maxRetries, retryDelay } = DEFAULT_CONFIGS
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(`${imgBaseUrl}${imageUrl}`, {
          credentials: 'include',
          signal: timeout ? AbortSignal.timeout(timeout) : undefined,
        })
        if (!res.ok) {
          throw new Error(`Image request returned ${res.status}`)
        }
        return new Uint8Array(await res.arrayBuffer())
      } catch (err) {
        if (attempt >= maxRetries) throw err
        await delay(retryDelay)
      }
    }
  }

  const hexToBytes = hex => new Uint8Array(hex.match(/../g).map(byte => parseInt(byte, 16)))

  async function decryptAesCbc(data, keyHex, ivHex) {
    const key = await crypto.subtle.importKey('raw', hexToBytes(keyHex), 'AES-CBC', false, ['decrypt'])
    const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: hexToBytes(ivHex) }, key, data)
    return new Uint8Array(plain)
  }

  // Converts bytes to a "binary string" (one char per byte), the format piexifjs works with
  function bytesToBinaryString(bytes) {
    let result = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
      result += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    }
    return result
  }

  function saveBlob(blob, fileName) {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }

  class Comic {
    constructor (path, request, response) {
      const deviceInfo = {
        deviceType: root.lookupEnum('v1.DeviceInfo.DeviceType').values.BROWSER,
      }
      this.url = `${apiBaseUrl}/v1/${path}`
      this.requestBody = {
        deviceInfo,
      }
      this.request = request
      this.response = response
    }

    async fetchMetadata() {
      const response = await fetch(this.url, {
        method: 'POST',
        credentials: 'include',
        body: this.request.encode(this.requestBody).finish(),
      })
      if (!response.ok) {
        throw new Error(`Viewer API returned ${response.status}`)
      }
      this.metadata = await this.decodeResponse(response)
    }

    async decodeResponse(response) {
      const data = await response.arrayBuffer()
      const res = this.response.decode(new Uint8Array(data))
      return res
    }
  }

  class Book extends Comic {
    constructor (bookIssueId) {
      super('book_viewer_3', protoType('BookViewer3Request'), protoType('BookViewer3Response'))
      this.requestBody = {
        deviceInfo: this.requestBody.deviceInfo,
        bookIssueId,
        consumePaidPoint: 0,
        purchaseRequest: false,
      }
    }
  }

  class Magazine extends Comic {
    constructor (magazineIssueId) {
      super('magazine_viewer_3', protoType('MagazineViewer3Request'), protoType('MagazineViewer3Response'))
      this.requestBody = {
        deviceInfo: this.requestBody.deviceInfo,
        magazineIssueId,
        consumePaidPoint: 0,
        purchaseRequest: false,
      }
    }
  }

  class Manga extends Comic {
    constructor (chapterId) {
      super('web_manga_viewer_2', protoType('WebMangaViewer2Request'), protoType('WebMangaViewer2Response'))
      this.requestBody = {
        deviceInfo: this.requestBody.deviceInfo,
        chapterId,
        consumePoint: {
          event: 0,
          paid: 0,
        },
        useTicket: false,
      }
    }

    async fetchMetadata() {
      await super.fetchMetadata()
      // web_manga_viewer_2 nests pages/title under `viewerData`
      const { viewerData } = this.metadata
      this.metadata.pages = viewerData?.pages ?? []
      this.metadata.viewerTitle = viewerData?.viewerTitle ?? ''
    }
  }

  let comic
  async function initialize() {
    const path = new URL(window.location.href).pathname.split('/')
    const type = path[path.length - 3]
    const id = path[path.length - 1]
    switch (type.toLowerCase()) {
      case 'book':
        comic = new Book(id)
        break
      case 'magazine':
        comic = new Magazine(id)
        break
      case 'manga':
        comic = new Manga(id)
        break
    }
    await comic.fetchMetadata()
  }

  // Returns the image as a binary string
  async function decryptImage({imageUrl, encryptionKey, iv}) {
    const data = await fetchImage(imageUrl)
    if (!imageUrl.includes('.enc')) {
      return bytesToBinaryString(data)
    }
    return bytesToBinaryString(await decryptAesCbc(data, encryptionKey, iv))
  }

  $(document).ready($ => {
    const downloadIcon = 'https://raw.githubusercontent.com/Terrails/Comic-Fuz-Downloader/main/icons/download.png'
    const loadingIcon = 'https://raw.githubusercontent.com/Terrails/Comic-Fuz-Downloader/main/icons/loading.gif'
    // const downloadIcon = 'http://localhost:5000/icons/download.png'
    // const loadingIcon = 'http://localhost:5000/icons/loading.gif'
    const divDownload = $(`
      <div id="downloader"></div>
    `)
    const path = new URL(window.location.href).pathname.split('/')
    const is_manga = (path[path.length - 3].toLowerCase()) === 'manga'
    if (is_manga) {
      divDownload.css({
        "grid-area": 'rright',
        display: 'flex',
        "align-items": 'center',
        gap: '24px',
        color: '#929ea5',
      })
    } else {
      divDownload.css({
        'margin-left': '24px',
        flex: '1 1',
        color: '#2c3438',
        width: 'fit-content',
      })
    }

    const spanDownloadButton = $(`
      <span id="downloadButton">
        <img id="downloaderIcon" src="${downloadIcon}">
        <img id="downloadingIcon" src="${loadingIcon}">
        <span id="downloaderText">Initializing</span>
      </span>
    `)
    spanDownloadButton.css({
      cursor: 'pointer',
    })
    spanDownloadButton.on('click', async () => {
      setDownloaderBusy()
      try {
        await downloadAsZip(comic.metadata, +$('#downloadFrom').val(), +$('#downloadTo').val())
        setDownloaderReady()
      } catch (error) {
        console.error(error)
        setDownloaderReady(error.message)
      }
    })

    const spanDownloadRange = $(`
      <span id="downloadRange">
        <input id="downloadFrom" type="number">~<input id="downloadTo" type="number">
      </span>
    `)
    spanDownloadRange.children('input').css({
      width: '3rem',
    })


    function initRange() {
      if (!comic.metadata) {
        throw new Error('No metadata')
      }
      const maxLength = comic.metadata.pages.filter(({image}) => !!image).length
      spanDownloadRange.children('input').attr({
        min: 1,
        max: maxLength,
      })

      $('#downloadFrom').val(1)
      $('#downloadFrom').on('input', debounce(() => {
        if (!$('#downloadFrom').val()) return

        const max = Math.min(+$('#downloadFrom').attr('max'), +$('#downloadTo').val())
        if (+$('#downloadFrom').val() < +$('#downloadFrom').attr('min')) {
          $('#downloadFrom').val($('#downloadFrom').attr('min'))
        } else if (+$('#downloadFrom').val() > max) {
          $('#downloadFrom').val(max)
        }
      }, 300))

      $('#downloadTo').val(maxLength)
      $('#downloadTo').on('input', debounce(() => {
        if (!$('#downloadTo').val()) return

        const min = Math.max(+$('#downloadTo').attr('min'), +$('#downloadFrom').val())
        if (+$('#downloadTo').val() > +$('#downloadTo').attr('max')) {
          $('#downloadTo').val($('#downloadTo').attr('max'))
        } else if (+$('#downloadTo').val() < min) {
          $('#downloadTo').val(min)
        }
      }, 300))
    }

    divDownload.append(spanDownloadButton)
    divDownload.append(spanDownloadRange)


    function setDownloaderReady(msg) {
      $('#downloaderIcon').show()
      $('#downloadingIcon').hide()
      setText(msg || 'Download')
    }

    function setDownloaderBusy() {
      $('#downloaderIcon').hide()
      $('#downloadingIcon').show()
    }

    function setText(text) {
      $('#downloaderText').text(text)
    }

    function updateDownloadProgress(progress) {
      setText(`Loading: ${progress.done}/${progress.total}`)
    }

    function checkAndLoad() {
      if ($('#downloader').length === 0) {
        if (is_manga) {
          $('div[class^="InternalViewerFooter_footer__wrapper__"]:first').append(divDownload)
        } else {
          $('div[class^="ViewerFooter_footer__buttons__"]:first').append(divDownload)
        }
      }
    }

    const maxRetry = 10
    ;(async () => {
      for (let i = 0; i < maxRetry; ++i) {
        const old_ui = !is_manga && $('div[class^="ViewerFooter_footer__"]').length
        const new_ui = is_manga && $('div[class^="InternalViewerFooter_footer__wrapper__"]').length
        if (old_ui || new_ui) {

          if (old_ui) {
            const zoomContainer = $('div[class^="ViewerFooter_footer__zoomContainer__"]:first').attr('class')
            $('head').append(`<style type="text/css">
                .${zoomContainer} {
                  flex: 0 1 270px;
                }
              </style>`)
          } else {
            const footer = $('div[class^="InternalViewerFooter_footer__wrapper__"]:first').attr('class')
            $('head').append(`<style type="text/css">
                .${footer} {
                  grid-template-areas: "left center right rright";
                  grid-template-columns: auto 1fr auto auto;
                }
              </style>`)
          }

          checkAndLoad()
          $(document).on('click', checkAndLoad)
          setDownloaderBusy()
          setText('Initializing...')
          try {
            await initialize()
            initRange()
            setDownloaderReady()
          } catch (err) {
            console.error('[Comic Fuz Downloader]', err)
            setDownloaderReady('Initialization failed!')
          }
          break
        } else {
          await delay(500)
        }
      }
    })()

    async function downloadAsZip(metadata, pageFrom, pageTo) {
      if (!metadata) {
        throw new Error('Failed to load data!')
      } else if (!pageFrom || !pageTo || pageFrom > pageTo) {
        throw new Error('Incorrect Range!')
      }

      const zipName = getNameFromMetadata(metadata)
      const zip = new JSZip()
      if (metadata.tableOfContents){
        zip.file('TableOfContents.txt', JSON.stringify(metadata.tableOfContents, null, '  '))
      }

      const progress = {
        total: 0,
        done: 0,
      }
      const promises = []
      const images = metadata.pages.slice(pageFrom - 1, pageTo)
      for (let i = 0; i < images.length; i++) {
        await delay(i > 0 ? 100 : 0)
        const {image} = images[i]
        if (image) {
          progress.total++
          promises.push(getImageToZip(image, zip, progress, pageFrom + i))
        }
      }
      await Promise.all(promises)

      const content = await zip.generateAsync({ type: 'blob' }, ({ percent }) => {
        setText(`Packaging: ${percent.toFixed(2)}%`)
      })
      saveBlob(content, `${zipName}.zip`)
    }

    function getNameFromMetadata(metadata) {
      if (metadata.bookIssue) {
        return metadata.bookIssue.bookIssueName.trim()
      } else if (metadata.viewerTitle) {
        return metadata.sns?.body?.match(/(?<=「).*(?=」)/)?.[0]?.trim() ?? metadata.viewerTitle.trim()
      } else if (metadata.magazineIssue) {
        return metadata.magazineIssue.magazineName.trim() + ' ' + metadata.magazineIssue.magazineIssueName.trim()
      }
    }

    async function getImageToZip(image, zip, progress, index) {
      const fileName = `${index.toString().padStart(3, '0')}.jpeg`
      try {
        const imageData = await decryptImage(image)
        const imageData72Dpi = modifyExif(imageData)
        addImageToZip(fileName, imageData72Dpi, zip)
      } catch (err) {
        console.error(err)
      }
      if (progress) {
        progress.done++
        updateDownloadProgress(progress)
      }
    }

    function addImageToZip(name, binaryData, zip) {
      zip.file(name, binaryData, {
        binary: true,
      })
    }

    // Sets the image resolution to 72 DPI; keeps the image unchanged if that fails
    function modifyExif(imageString) {
      try {
        const exif = piexif.load(imageString)

        exif['0th'][piexif.ImageIFD.XResolution] = [720000,10000]
        exif['0th'][piexif.ImageIFD.YResolution] = [720000,10000]

        return piexif.insert(piexif.dump(exif), imageString)
      } catch (err) {
        console.warn('[Comic Fuz Downloader] Could not set image DPI', err)
        return imageString
      }
    }
  })
})()
