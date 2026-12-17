'use strict';
// Opt-in integration test: uses the installed Word engine, no production documents.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('../vendor/node_modules/jszip');
const { DocumentTools, DOCUMENT_CONVERSION_INPUT_KIND } = require('../desktop/document-tools');

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cmoe-native-font-qa-'));
  const owner = 31;
  let openedPdf;
  // Do not open a visible viewer. Capture exactly the PDF the app asks it to open.
  const tools = new DocumentTools({ userDataPath: temp, shell: { openPath: async (target) => {
    openedPdf = await fs.readFile(target);
    return '';
  } } });
  try {
    const scope = await tools.capabilities(true);
    if (!scope.dependencies?.officeWord?.available && !scope.dependencies?.officeWord?.installed) {
      throw new Error('Native Word is not available: ' + JSON.stringify(scope.dependencies?.officeWord));
    }
    if (scope.dependencies.officeWord.running) throw new Error('Close Word before the isolated fixture test.');
    const fonts = await tools.installedFontFamilies();
    const arial = fonts.find((name) => /^Arial$/i.test(name));
    const korean = fonts.find((name) => /^(Malgun Gothic|맑은 고딕)$/i.test(name));
    assert.ok(arial && korean, 'Windows test needs Arial and Malgun Gothic.');
    assert.ok(!fonts.some((name) => /^Arial Unicode MS$/i.test(name)), 'Arial Unicode MS is installed; this test specifically requires its absence.');
    const source = path.join(temp, 'missing-fonts.docx');
    const output = path.join(temp, 'output');
    await fs.mkdir(output);
    const zip = new JSZip();
    const put = (name, text) => zip.file(name, text, { createFolders: false });
    put('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    put('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    put('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Arial Unicode MS" w:hAnsi="Arial Unicode MS"/></w:rPr><w:t>CMOE font preview: A &amp; B 123</w:t></w:r></w:p><w:p><w:r><w:rPr><w:rFonts w:ascii="CMOE Missing Font 20261217" w:eastAsia="CMOE Missing Font 20261217"/></w:rPr><w:t>한글 글꼴 대체 확인</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>');
    const original = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    await fs.writeFile(source, original);
    const payload = { fileTokens: [tools.issueToken(owner, DOCUMENT_CONVERSION_INPUT_KIND, source)], outputToken: tools.issueToken(owner, 'output-directory', output), targetExtension: 'pdf' };
    const strict = await tools.convertDocumentBatch(owner, payload);
    assert.equal(strict.blocked, true);
    assert.deepEqual([...strict.requiredFonts].sort(), ['Arial Unicode MS', 'CMOE Missing Font 20261217']);
    console.log('Strict mode reproduced the missing Arial Unicode MS and second-font block.');
    const automatic = await tools.convertDocumentBatch(owner, { ...payload, fontMode: 'automatic' });
    assert.ok(automatic.previewBatchToken, JSON.stringify(automatic));
    assert.equal(automatic.results[0].engine, 'word');
    assert.deepEqual(automatic.results[0].autoFontReview.missingFonts.sort(), ['Arial Unicode MS', 'CMOE Missing Font 20261217']);
    assert.deepEqual(automatic.results[0].fontChanges, []);
    assert.deepEqual(await fs.readdir(output), []);
    await assert.rejects(tools.saveFontPreview(owner, automatic), /미리보기/);
    await tools.openOutputFile(owner, automatic.results[0].outputFileToken);
    const autoBytes = openedPdf;
    assert.match(autoBytes.subarray(0, 12).toString(), /^%PDF-/);
    const autoSaved = await tools.saveFontPreview(owner, automatic);
    assert.equal(autoSaved.completed, 1, JSON.stringify(autoSaved));
    assert.deepEqual(await fs.readFile(path.join(output, autoSaved.results[0].outputName)), autoBytes);
    assert.deepEqual(await fs.readFile(source), original);
    console.log('Native Word automatically substituted missing fonts without a user mapping; preview gate, PDF bytes and original verified.');
    await fs.unlink(path.join(output, autoSaved.results[0].outputName));
    const preview = await tools.convertDocumentBatch(owner, { ...payload, fontMode: 'substitute', fontMapping: [{ from: 'Arial Unicode MS', to: arial }, { from: 'CMOE Missing Font 20261217', to: korean }] });
    assert.ok(preview.previewBatchToken, JSON.stringify(preview));
    assert.equal(preview.results[0].engine, 'word');
    assert.deepEqual(await fs.readdir(output), []);
    await assert.rejects(tools.saveFontPreview(owner, preview), /미리보기/);
    await tools.openOutputFile(owner, preview.results[0].outputFileToken);
    assert.match(openedPdf.subarray(0, 12).toString(), /^%PDF-/);
    const saved = await tools.saveFontPreview(owner, preview);
    assert.equal(saved.completed, 1, JSON.stringify(saved));
    assert.deepEqual(await fs.readFile(path.join(output, saved.results[0].outputName)), openedPdf);
    assert.deepEqual(await fs.readFile(source), original);
    const data = openedPdf.toString('latin1');
    assert.match(data, /\/BaseFont\s*\/[^\s/]*Arial/i);
    assert.match(data, /\/BaseFont\s*\/[^\s/]*(Malgun|MalgunGothic)/i);
    console.log(JSON.stringify({ engine: preview.results[0].engine, changes: preview.results[0].fontChanges, pdfBytes: openedPdf.length, originalUnchanged: true, previewMatchesSaved: true, previewOpenedInViewer: false }));
  } finally {
    await tools.discardFontPreview(owner);
    await fs.rm(temp, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
