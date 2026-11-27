const assert = require('node:assert/strict');
const { mimeDraft, safeMailHtml } = require('../desktop/mail-mime');

const cleaned = safeMailHtml('<table><tr><td style="background:#ff0" onclick="alert(1)">값</td></tr></table><script>alert(2)</script>');
assert.match(cleaned, /<table>/);
assert.doesNotMatch(cleaned, /onclick|script|alert\(2\)/i);

const raw = mimeDraft({ to: 'person@example.com\r\nBcc: attacker@example.com', subject: '표 안내', body: '일반 본문', bodyHtml: cleaned });
const decoded = Buffer.from(raw, 'base64url').toString('utf8');
assert.match(decoded, /Content-Type: multipart\/alternative/);
assert.match(decoded, /Content-Type: text\/html/);
assert.doesNotMatch(decoded, /Bcc:/);
const htmlEncoded = decoded.match(/Content-Type: text\/html;[^\r\n]*\r\nContent-Transfer-Encoding: base64\r\n\r\n([^\r\n]+)/)?.[1];
assert.ok(htmlEncoded);
assert.match(Buffer.from(htmlEncoded, 'base64').toString('utf8'), /background:#ff0/);
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL9sAAAAASUVORK5CYII=';
const withImage = Buffer.from(mimeDraft({ bodyHtml: `<span style="font-size:24px">차트</span><img src="data:image/png;base64,${png}" width="240"><img src="https://example.com/remote.png"><img src="data:image/jpeg;base64,YWJj">` }), 'base64url').toString('utf8');
assert.match(withImage, /Content-Type: multipart\/related/);
const cid = withImage.match(/Content-ID: <([^>]+)>/)[1];
const inlineHtml = Buffer.from(withImage.match(/Content-Type: text\/html;[^\r\n]*\r\nContent-Transfer-Encoding: base64\r\n\r\n([^\r\n]+)/)[1], 'base64').toString();
assert.ok(inlineHtml.includes(`cid:${cid}`));
assert.match(inlineHtml, /font-size:24px/);
assert.match(inlineHtml, /width="240" style="width:240px;max-width:100%;height:auto"/);
const { splitInlineImages } = require('../../core');
assert.match(splitInlineImages(`<img src="data:image/png;base64,${png}" width="240">`).html, /width="240" style="width:240px;max-width:100%;height:auto"/);
assert.doesNotMatch(inlineHtml, /data:image|remote\.png/);
assert.equal((withImage.match(/Content-Disposition: inline/g) || []).length, 1);
console.log('mail-mime tests passed');
