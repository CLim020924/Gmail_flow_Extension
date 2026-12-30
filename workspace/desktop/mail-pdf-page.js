const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAX_BYTES = 18 * 1024 * 1024;
let parser;

async function readMailPdfPage(bytes, pageNumber, vendorRoot = path.join(__dirname, '..', 'vendor', 'node_modules')) {
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 9999) throw new Error('PDF 페이지 번호를 1 이상으로 입력해주세요.');
  if (!(bytes instanceof Uint8Array) || bytes.length < 5 || bytes.length > MAX_BYTES || Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') {
    throw new Error('18MB 이하의 올바른 PDF 파일만 내부 검사를 할 수 있습니다.');
  }
  const root = path.join(vendorRoot, 'pdfjs-dist');
  const api = await (parser ||= import(pathToFileURL(path.join(root, 'legacy', 'build', 'pdf.mjs')).href));
  const directory = (name) => path.join(root, name).replaceAll('\\', '/') + '/';
  const task = api.getDocument({
    data: new Uint8Array(bytes), stopAtErrors: true, useWorkerFetch: false, useWasm: false,
    enableXfa: false, useSystemFonts: false,
    cMapUrl: directory('cmaps'), cMapPacked: true,
    standardFontDataUrl: directory('standard_fonts')
  });
  let timer;
  try {
    const read = async () => {
      const pdf = await task.promise;
      if (pageNumber > pdf.numPages) throw new Error(`${pageNumber}쪽이 없습니다. 총 ${pdf.numPages}쪽입니다.`);
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent({ disableNormalization: true });
      const lines = [];
      let current = '';
      let length = 0;
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        length += item.str.length;
        if (length > 100_000 || lines.length > 5000) throw new Error('지정한 페이지의 텍스트가 너무 많습니다.');
        current += item.str;
        if (item.hasEOL) { if (current.trim()) lines.push(current.trim()); current = ''; }
      }
      if (current.trim()) lines.push(current.trim());
      if (!lines.length) throw new Error('지정한 페이지에서 텍스트를 읽지 못했습니다. 스캔 PDF는 지원하지 않습니다.');
      return lines;
    };
    return await Promise.race([read(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF 페이지 읽기 시간이 초과되었습니다.')), 15_000);
    })]);
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('암호가 걸린 PDF는 내부 검사할 수 없습니다.');
    if (error.name === 'InvalidPDFException' || error.name === 'FormatError') throw new Error('PDF가 손상되었거나 읽을 수 없는 형식입니다.');
    throw error;
  } finally {
    clearTimeout(timer);
    await task.destroy().catch(() => {});
  }
}

module.exports = { readMailPdfPage };
