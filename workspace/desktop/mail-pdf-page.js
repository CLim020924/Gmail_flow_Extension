const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');

const MAX_BYTES = 18 * 1024 * 1024;
let parser;

const defaultVendorRoot = path.join(__dirname, '..', 'vendor', 'node_modules');

function validatePages(first, last = first, maxCount = 9999) {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last > 9999 || last < first || last - first >= maxCount) {
    throw new Error('PDF 페이지 범위를 확인해주세요.');
  }
}

async function withMailPdf(bytes, vendorRoot, run, signal) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 5 || bytes.length > MAX_BYTES || Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') {
    throw new Error('18MB 이하의 올바른 PDF 파일만 열 수 있습니다.');
  }
  const root = path.join(vendorRoot, 'pdfjs-dist');
  const api = await (parser ||= import(pathToFileURL(path.join(root, 'legacy', 'build', 'pdf.mjs')).href));
  const directory = (name) => path.join(root, name).replaceAll('\\', '/') + '/';
  const task = api.getDocument({
    data: new Uint8Array(bytes), stopAtErrors: true, useWorkerFetch: false, useWasm: false,
    enableXfa: false, useSystemFonts: false, isEvalSupported: false,
    cMapUrl: directory('cmaps'), cMapPacked: true,
    standardFontDataUrl: directory('standard_fonts')
  });
  let timer;
  const abort = () => { void task.destroy().catch(() => {}); };
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', abort, { once: true });
    return await Promise.race([task.promise.then(run), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF 페이지 읽기 시간이 초과되었습니다.')), 15_000);
    })]);
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('암호가 걸린 PDF는 열 수 없습니다.');
    if (error.name === 'InvalidPDFException' || error.name === 'FormatError') throw new Error('PDF가 손상되었거나 읽을 수 없는 형식입니다.');
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    clearTimeout(timer);
    await task.destroy().catch(() => {});
  }
}

function requirePage(page, count) {
  if (page > count) throw new Error(`${page}쪽이 없습니다. 총 ${count}쪽입니다.`);
}

async function readMailPdfRange(bytes, first, last, vendorRoot = defaultVendorRoot) {
  validatePages(first, last, 20);
  return withMailPdf(bytes, vendorRoot, async (pdf) => {
    requirePage(last, pdf.numPages);
    const lines = [];
    let length = 0;
    for (let number = first; number <= last; number++) {
      const before = lines.length;
      const page = await pdf.getPage(number);
      const content = await page.getTextContent({ disableNormalization: true });
      let current = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        length += item.str.length;
        if (length > 100_000 || lines.length > 5000) throw new Error('지정한 페이지의 텍스트가 너무 많습니다.');
        current += item.str;
        if (item.hasEOL) { if (current.trim()) lines.push(current.trim()); current = ''; }
      }
      if (current.trim()) lines.push(current.trim());
      page.cleanup();
      if (lines.length === before) throw new Error(`${number}쪽에서 텍스트를 읽지 못했습니다. 스캔 PDF는 지원하지 않습니다.`);
    }
    if (!lines.length) throw new Error('지정한 페이지에서 텍스트를 읽지 못했습니다. 스캔 PDF는 지원하지 않습니다.');
    return lines;
  });
}

function readMailPdfPage(bytes, pageNumber, vendorRoot) {
  return readMailPdfRange(bytes, pageNumber, pageNumber, vendorRoot);
}

async function renderMailPdfPreview(bytes, pageNumber, lastPage, vendorRoot = defaultVendorRoot, signal) {
  validatePages(pageNumber, lastPage || pageNumber);
  return withMailPdf(bytes, vendorRoot, async (pdf) => {
    requirePage(lastPage || pageNumber, pdf.numPages);
    const page = await pdf.getPage(pageNumber);
    signal?.throwIfAborted();
    const base = page.getViewport({ scale: 1 });
    if (!(base.width > 0 && base.height > 0)) throw new Error('PDF 페이지 크기를 확인할 수 없습니다.');
    const viewport = page.getViewport({ scale: Math.min(1120 / base.width, 1560 / base.height) });
    const { createCanvas } = createRequire(path.join(vendorRoot, 'pdfjs-dist', 'package.json'))('@napi-rs/canvas');
    const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
    const rendering = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, annotationMode: 0 });
    const cancel = () => rendering.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await rendering.promise;
      signal?.throwIfAborted();
      return { pageCount: pdf.numPages, png: (await canvas.encode('png')).toString('base64') };
    } finally { signal?.removeEventListener('abort', cancel); }
  }, signal);
}

module.exports = { readMailPdfPage, readMailPdfRange, renderMailPdfPreview };
