const assert = require('node:assert/strict');
const { matchRecipientAttachments, parseAttachmentPageRange, verifyRecipientPdfLines } = require('../../core');
const { readMailPdfPage } = require('../desktop/mail-pdf-page');
const { PDFDocument, StandardFonts } = require('../desktop/vendor/pdf-lib.min.js');

const people = [
  { value: '김민수(경영기획팀)', email: 'planning@example.com' },
  { value: '김민수(운영지원팀)', email: 'operations@example.com' }
];
const files = [
  { name: '수료증_김 민 수 (운영지원팀)_최종.PDF' },
  { name: '수료증_김민수(경영기획팀)_최종.docx' }
];
const rule = { prefix: '수료증_', suffix: '_최종' };
assert.deepEqual(parseAttachmentPageRange('2'), { first: 2, last: 2 });
assert.deepEqual(parseAttachmentPageRange('2 - 4'), { first: 2, last: 4 });
assert.equal(parseAttachmentPageRange('   '), null);
for (const invalid of ['4-2', '0', '2,3', '1-22', '1.5', '10000']) assert.throws(() => parseAttachmentPageRange(invalid, 20), /페이지/);
const result = matchRecipientAttachments(people, files, rule);
assert.deepEqual(result.errors, []);
assert.deepEqual(result.groups.map((group) => group.files[0]), files.toReversed());
const grouped = [{ name: 'A_김민수(경영기획팀).pdf' }, { name: '김민수(운영지원팀)_Z.pdf' }];
const fileRules = new Map([[grouped[0], { prefix: 'A_', label: '묶음 1' }], [grouped[1], { suffix: '_Z', label: '묶음 2' }]]);
assert.deepEqual(matchRecipientAttachments(people, grouped, { fileRules }).groups.map((group) => group.files[0]), grouped);
assert.deepEqual(matchRecipientAttachments(people, grouped, { fileRules }).errors, []);
assert.ok(matchRecipientAttachments(people, grouped, { fileRules: new Map([[grouped[0], { suffix: '_Z', label: '묶음 2' }]]) }).errors.some((error) => error.startsWith('묶음 2 · ')));
for (const bad of ['수료증_김민수_최종.pdf', '수료증_김민수(운영지원팀)님_최종.pdf', '수료증_김민수(운영지원팀)_최종_다름.pdf']) {
  assert.ok(matchRecipientAttachments(people, [files[1], { name: bad }], rule).errors.length);
}
assert.ok(matchRecipientAttachments(people, [...files, files[0]], rule).errors.length);
assert.ok(matchRecipientAttachments([people[0], { ...people[1], value: '김 민수 경영기획팀' }], files, rule).errors.length);
assert.ok(matchRecipientAttachments([people[0], { ...people[1], email: people[0].email }], files, rule).errors.length);
const korean = { expected: result.groups[0].key, identities: result.groups.map((group) => group.key), label: '성명' };
assert.ok(verifyRecipientPdfLines(['담당자: 김민수(운영지원팀)', '성 명：김민수 (경영기획팀)'], korean));
assert.equal(verifyRecipientPdfLines(['성명: 김민수(경영기획팀) 님'], korean), false);
assert.equal(verifyRecipientPdfLines(['성명: 김민수(경영기획팀)', '성명: 김민수(운영지원팀)'], korean), false);
assert.equal(verifyRecipientPdfLines(['성명: 김민수(경영기획팀)�'], korean), false);
assert.equal(verifyRecipientPdfLines(['김민수', '(경영기획팀)'], { ...korean, label: '' }), false);

(async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const name of ['Alex Kim (Operations)', 'Alex Kim (Planning)']) {
    const page = pdf.addPage([595, 842]);
    page.drawText('Certificate', { x: 50, y: 780, font });
    page.drawText(`Name: ${name}`, { x: 50, y: 740, font });
  }
  pdf.addPage([595, 842]);
  const bytes = await pdf.save();
  const english = { expected: 'AlexKimPlanning', identities: ['AlexKimPlanning', 'AlexKimOperations'], label: 'Name' };
  assert.equal(verifyRecipientPdfLines(await readMailPdfPage(bytes, 1), english), false);
  assert.equal(verifyRecipientPdfLines(await readMailPdfPage(bytes, 2), english), true);
  await assert.rejects(readMailPdfPage(bytes, 3), /텍스트를 읽지 못했습니다/);
  await assert.rejects(readMailPdfPage(bytes, 4), /4쪽이 없습니다/);
  await assert.rejects(readMailPdfPage(Uint8Array.of(1, 2), 1), /올바른 PDF/);
  console.log('Recipient attachment exact matching and actual selected-page PDF text tests passed.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
