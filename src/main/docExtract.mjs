/**
 * Reads a curriculum document (Word .docx or PDF) for the lecture video: its text as blocks (headings,
 * paragraphs, points) and, for Word files, the pictures in it (board diagrams) in the order they appear.
 * .docx is a zip of XML files: read here with zlib, no library. PDF text comes from pdf.js (vendor/pdfjs).
 */
import zlib from 'node:zlib';
import { blocksFromPages, classifyLine } from '../shared/lectureScript.mjs';

export const MAX_DOCUMENT_BYTES = 40 * 1024 * 1024;
const MAX_XML_BYTES = 60 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024; // Claude takes pictures up to 5 MB in base64
const MAX_IMAGES = 20;

function docError(lang, vi, en) {
  return Object.assign(new Error(lang === 'en' ? en : vi), { code: 'document_unreadable' });
}

/* ------------------------------------------------------------------ zip */

/** The entries of a zip file: Map(name -> () => Buffer), read only when asked. */
export function readZipEntries(buf) {
  const minEocd = Math.max(0, buf.length - 0xffff - 22);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    entries.set(name, {
      size,
      read(maxBytes) {
        if (size > maxBytes) throw new Error(`zip entry too large: ${name}`);
        if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('bad zip entry');
        const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
        const data = buf.subarray(start, start + compSize);
        if (method === 0) return Buffer.from(data);
        if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });
        throw new Error(`unsupported zip method ${method}`);
      },
    });
  }
  return entries;
}

/* ----------------------------------------------------------------- docx */

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = s =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return XML_ENTITIES[e.toLowerCase()] || '';
  });

const attr = (tag, name) => {
  const m = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : '';
};

/** Heading levels of the document's styles: styleId -> 0 (title) | 1..3, from word/styles.xml. */
function headingStyles(stylesXml) {
  const levels = new Map();
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g)) {
    const id = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'w:styleId');
    const nameTag = /<w:name\b[^>]*>/.exec(m[0]);
    const name = nameTag ? attr(nameTag[0], 'w:val') : '';
    const outline = /<w:outlineLvl w:val="(\d)"/.exec(m[0]);
    const h = /^heading\s*(\d)$/i.exec(name) || /^heading(\d)$/i.exec(id);
    if (/^title$/i.test(name) || /^title$/i.test(id)) levels.set(id, 0);
    else if (h) levels.set(id, Math.min(3, Number(h[1])));
    else if (outline && Number(outline[1]) <= 2) levels.set(id, Number(outline[1]) + 1);
  }
  return levels;
}

/** Text blocks and pictures of a .docx file. */
export function extractDocx(buf, lang = 'vi') {
  let entries;
  try {
    entries = readZipEntries(buf);
  } catch {
    throw docError(lang, 'File Word bị hỏng hoặc không phải định dạng .docx.', 'The Word file is damaged or is not a .docx file.');
  }
  const docEntry = entries.get('word/document.xml');
  if (!docEntry) throw docError(lang, 'Không tìm thấy nội dung trong file Word.', 'No content found in the Word file.');
  const xml = docEntry.read(MAX_XML_BYTES).toString('utf8');
  const styles = entries.has('word/styles.xml') ? headingStyles(entries.get('word/styles.xml').read(MAX_XML_BYTES).toString('utf8')) : new Map();
  const rels = new Map();
  if (entries.has('word/_rels/document.xml.rels')) {
    for (const m of entries.get('word/_rels/document.xml.rels').read(MAX_XML_BYTES).toString('utf8').matchAll(/<Relationship\b[^>]*>/g)) {
      rels.set(attr(m[0], 'Id'), attr(m[0], 'Target'));
    }
  }

  const blocks = [];
  const imageTargets = [];
  for (const pm of xml.matchAll(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/g)) {
    const p = pm[0];
    for (const im of p.matchAll(/r:embed="([^"]+)"/g)) {
      const target = rels.get(im[1]);
      if (target && !imageTargets.includes(target)) imageTargets.push(target);
    }
    const text = decodeXml(
      p
        .replace(/<w:tab\b[^>]*\/>/g, '<w:t> </w:t>')
        .replace(/<w:br\b[^>]*\/>/g, '<w:t> </w:t>')
        .match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g)
        ?.map(t => t.replace(/<[^>]+>/g, ''))
        .join('') || '',
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const styleTag = /<w:pStyle\b[^>]*>/.exec(p);
    const level = styleTag ? styles.get(attr(styleTag[0], 'w:val')) : undefined;
    if (level === 0) blocks.push({ type: 'para', text, title: true });
    else if (level) blocks.push({ type: 'heading', level, text });
    else if (/<w:numPr\b/.test(p) && !/^([IVX]+|\d{1,2})\.\s/.test(text)) blocks.push({ type: 'list', text });
    else blocks.push(classifyLine(text));
  }

  const images = [];
  for (const target of imageTargets) {
    if (images.length >= MAX_IMAGES) break;
    const name = `word/${target.replace(/^\.?\//, '').replace(/^word\//, '')}`;
    const ext = (/\.(\w+)$/.exec(name)?.[1] || '').toLowerCase();
    const mediaType = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
    const entry = entries.get(name);
    if (!mediaType || !entry || entry.size > MAX_IMAGE_BYTES) continue;
    try {
      images.push({ mediaType, base64: entry.read(MAX_IMAGE_BYTES).toString('base64') });
    } catch {}
  }
  return { blocks, images };
}

/* ------------------------------------------------------------------ pdf */

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      // in Node pdf.js runs its worker in this thread: hand it the worker module so it needs no file name
      if (!globalThis.pdfjsWorker) globalThis.pdfjsWorker = await import('../../vendor/pdfjs/pdf.worker.min.mjs');
      const mod = await import('../../vendor/pdfjs/pdf.min.mjs');
      try {
        mod.setVerbosityLevel?.(0);
      } catch {}
      return mod;
    })();
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

/** The text lines of each page of a PDF. */
export async function extractPdfPages(buf, lang = 'vi') {
  const pdfjs = await loadPdfjs();
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buf), disableFontFace: true, isEvalSupported: false, useSystemFonts: false }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') throw docError(lang, 'File PDF có mật khẩu, không đọc được.', 'The PDF is password protected.');
    throw docError(lang, 'File PDF bị hỏng hoặc không đọc được.', 'The PDF is damaged or cannot be read.');
  }
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const lines = [];
      let cur = '';
      let lastY = null;
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        const y = Math.round(item.transform?.[5] ?? 0);
        if (lastY !== null && Math.abs(y - lastY) > 2) {
          lines.push(cur);
          cur = '';
        }
        cur += item.str;
        lastY = y;
        if (item.hasEOL) {
          lines.push(cur);
          cur = '';
          lastY = null;
        }
      }
      lines.push(cur);
      pages.push(lines.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean));
      page.cleanup?.();
    }
  } finally {
    await doc.destroy?.().catch?.(() => {});
  }
  return pages;
}

/**
 * Reads a document: { kind: 'pdf' | 'docx', blocks, images, pageCount, charCount }. Old Word files
 * (.doc) are refused with a message: they are a binary format, to save again as .docx.
 */
export async function extractDocument(bytes, fileName, lang = 'vi') {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length > MAX_DOCUMENT_BYTES) throw docError(lang, 'File quá lớn (tối đa 40 MB).', 'The file is too large (maximum 40 MB).');
  const name = String(fileName || '').toLowerCase();
  const isPdf = name.endsWith('.pdf') || buf.subarray(0, 5).toString('latin1') === '%PDF-';
  if (isPdf) {
    const pages = await extractPdfPages(buf, lang);
    const blocks = blocksFromPages(pages);
    return { kind: 'pdf', blocks, images: [], pageCount: pages.length, charCount: blocks.reduce((n, b) => n + b.text.length, 0) };
  }
  if (name.endsWith('.doc') && buf.readUInt32LE(0) === 0xe011cfd0) {
    throw docError(
      lang,
      'File Word cũ (.doc) chưa đọc được. Hãy mở file trong Word và lưu lại dạng .docx (Lưu thành › Word Document).',
      'Old Word files (.doc) cannot be read. Open the file in Word and save it as .docx.',
    );
  }
  if (buf.readUInt32LE(0) !== 0x04034b50) throw docError(lang, 'Chỉ nhận file Word (.docx) hoặc PDF.', 'Only Word (.docx) or PDF files are accepted.');
  const { blocks, images } = extractDocx(buf, lang);
  return { kind: 'docx', blocks, images, pageCount: 0, charCount: blocks.reduce((n, b) => n + b.text.length, 0) };
}

/** The document as plain text for Claude: headings marked with #, points with •. */
export function blocksToText(blocks) {
  return (blocks || [])
    .map(b => {
      if (b.type === 'heading') return `\n${'#'.repeat(b.level + 1)} ${b.text}`;
      if (b.type === 'list') return `• ${b.text}`;
      if (b.type === 'note') return `[${b.label || 'GHI NHỚ'}] ${b.text}`;
      return b.text;
    })
    .join('\n')
    .trim();
}
