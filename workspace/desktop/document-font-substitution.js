'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vendor = path.join(__dirname, '..', 'vendor', 'node_modules');
const { SaxesParser } = require(path.join(vendor, 'saxes'));
const JSZip = require(path.join(vendor, 'jszip'));
const { loadSafeArchive, readEntryLimited, MAX_XML_PART_BYTES, MAX_ENTRY_BYTES, MAX_UNCOMPRESSED_BYTES } = require('./document-font-inspector');

const supported = new Set(['docx', 'pptx', 'xlsx', 'hwpx']);
const fontKey = (name) => String(name || '').trim().normalize('NFKC').toLowerCase();
const drawing = new Set(['rpr', 'defrpr', 'endpararpr', 'latin', 'ea', 'cs', 'sym', 'font']);
const escape = (value) => value.replace(/[&<>"']/g, (c) => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'}[c]));

function canReplace(format, part, tag, parent, attr) {
  if (format === 'pptx') return attr === 'typeface' && drawing.has(tag);
  if (format === 'docx') return (tag === 'rfonts' && ['ascii','hansi','eastasia','cs'].includes(attr)) ||
    (part.startsWith('word/theme/') && drawing.has(tag) && attr === 'typeface') ||
    (part === 'word/fonttable.xml' && tag === 'font' && attr === 'name');
  if (format === 'xlsx') return ((tag === 'rfont' || tag === 'name' && parent === 'font') && attr === 'val') ||
    (part.startsWith('xl/theme/') && drawing.has(tag) && attr === 'typeface');
  return ['fontface','fontname','fontfamily','typeface','facename','font-face','font-name','font-family'].includes(attr) ||
    ((tag.includes('font') || tag.includes('face')) && ['face','name'].includes(attr));
}

function rewriteXml(xml, part, format, mapping, counts) {
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) throw new Error('안전하지 않은 XML 문서 선언입니다.');
  const parser = new SaxesParser({ xmlns: true, position: true });
  const stack = []; const patches = [];
  parser.on('opentag', (tag) => {
    const local = tag.local.toLowerCase();
    const parent = stack.at(-1);
    stack.push(local);
    const replacements = new Map();
    for (const attr of Object.values(tag.attributes)) {
      const key = fontKey(attr.value);
      if (!mapping.has(key) || !canReplace(format, part, local, parent, attr.local.toLowerCase())) continue;
      replacements.set(attr.name, { key, value: escape(mapping.get(key)) });
    }
    if (!replacements.size) return;
    const end = parser.position;
    const start = xml.lastIndexOf('<', end - 1);
    const fragment = xml.slice(start, end);
    let applied = 0;
    const next = fragment.replace(/([^\s=<>/]+)(\s*=\s*)(["'])(.*?)\3/gs, (all, attr, gap, quote) => {
      const item = replacements.get(attr);
      if (!item) return all;
      counts.set(item.key, (counts.get(item.key) || 0) + 1); applied++;
      return attr + gap + quote + item.value + quote;
    });
    if (start < 0 || applied !== replacements.size) throw new Error('글꼴이 쓰인 XML 위치를 확인하지 못했습니다.');
    patches.push({ start, end, next });
  });
  parser.on('closetag', () => stack.pop());
  parser.write(xml).close();
  let offset = 0; const output = [];
  for (const patch of patches) { output.push(xml.slice(offset, patch.start), patch.next); offset = patch.end; }
  return patches.length ? output.join('') + xml.slice(offset) : xml;
}

async function createFontSubstitutedCopy(source, destination, format, mapping) {
  if (!supported.has(format)) throw new Error('이 파일 형식은 안전한 글꼴 대체를 지원하지 않습니다.');
  const entries = await loadSafeArchive(await fs.readFile(source));
  const zip = new JSZip(); const counts = new Map();
  const prefix = { docx: 'word/', pptx: 'ppt/', xlsx: 'xl/', hwpx: 'contents/' }[format];
  // HWPX requires an uncompressed mimetype entry at the beginning of its package.
  const ordered = [...entries].sort((a, b) => Number(b.name === 'mimetype') - Number(a.name === 'mimetype'));
  let expandedBytes = 0;
  for (const item of ordered) {
    if (item.entry.dir) continue;
    const key = item.name.toLowerCase();
    const xmlPart = key.startsWith(prefix) && key.endsWith('.xml');
    const bytes = await readEntryLimited(item.entry, Math.min(xmlPart ? MAX_XML_PART_BYTES : MAX_ENTRY_BYTES, MAX_UNCOMPRESSED_BYTES - expandedBytes));
    expandedBytes += bytes.length;
    if (xmlPart) {
      const xml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      zip.file(item.name, rewriteXml(xml, key, format, mapping, counts), { createFolders: false });
    } else {
      zip.file(item.name, bytes, { createFolders: false, ...(key === 'mimetype' ? { compression: 'STORE' } : {}) });
    }
  }
  await fs.writeFile(destination, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), { flag: 'wx' });
  return counts;
}

module.exports = { supported, fontKey, rewriteXml, createFontSubstitutedCopy };
