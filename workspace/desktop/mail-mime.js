const crypto = require('node:crypto');

function safeMailHtml(value) {
  return String(value || '')
    .replace(/<(script|iframe|object|embed|form|input|button|link|meta)[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|iframe|object|embed|form|input|button|link|meta)\b[^>]*\/?\s*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function mimeDraft({ to, subject, body, bodyHtml }) {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(String(subject || ''), 'utf8').toString('base64')}?=`;
  const boundary = `cmoe-${crypto.randomBytes(16).toString('hex')}`;
  const images = [];
  const html = safeMailHtml(bodyHtml || String(body || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'))
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const src = tag.match(/\ssrc="data:image\/(png|jpeg|gif);base64,([A-Za-z0-9+/]+={0,2})"/i);
      if (!src || src[2].length > 700000 || images.length >= 3) return '';
      const type = src[1].toLowerCase();
      const bytes = Buffer.from(src[2], 'base64');
      const valid = type === 'png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : type === 'jpeg' ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
          : /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'));
      if (!valid || bytes.length > 512 * 1024) return '';
      const id = `${crypto.randomBytes(16).toString('hex')}@cmoe-workspace`;
      images.push({ id, type, bytes });
      const width = Number(tag.match(/\swidth="(\d{1,4})"/i)?.[1]);
      const sized = Number.isInteger(width) && width >= 30 && width <= 1600;
      return `<img src="cid:${id}" alt="본문 이미지"${sized ? ` width="${width}"` : ''} style="${sized ? `width:${width}px;` : ''}max-width:100%;height:auto">`;
    });
  const related = `cmoe-related-${crypto.randomBytes(16).toString('hex')}`;
  const fold = (buffer) => (buffer.toString('base64').match(/.{1,76}/g) || []).join('\r\n');
  const mime = [
    `To: ${String(to || '').split(/[\r\n]/, 1)[0].trim()}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    ...(images.length ? [`Content-Type: multipart/related; type="multipart/alternative"; boundary="${related}"`, '', `--${related}`] : []),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '', `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64', '',
    Buffer.from(String(body || ''), 'utf8').toString('base64'),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64', '',
    Buffer.from(`<div>${html}</div>`, 'utf8').toString('base64'),
    `--${boundary}--`,
    ...images.flatMap(({ id, type, bytes }) => [`--${related}`, `Content-Type: image/${type}`, `Content-ID: <${id}>`, 'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', fold(bytes)]),
    ...(images.length ? [`--${related}--`] : [])
  ].join('\r\n');
  return Buffer.from(mime, 'utf8').toString('base64url');
}

module.exports = { safeMailHtml, mimeDraft };
