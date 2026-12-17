'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('../vendor/node_modules/jszip');
const { PDFDocument } = require('../desktop/vendor/pdf-lib.min.js');
const { DocumentTools, DOCUMENT_CONVERSION_INPUT_KIND } = require('../desktop/document-tools');
const { rewriteXml, createFontSubstitutedCopy } = require('../desktop/document-font-substitution');

(async () => {
  const text = '<w:r xmlns:w="urn:w"><w:rFonts w:ascii="Old &amp; Font" w:eastAsia="Other Font"/><w:t>Old &amp; Font</w:t></w:r>';
  const mapping = new Map([['old & font', 'Arial'], ['other font', '맑은 고딕']]);
  const counts = new Map();
  const rewritten = rewriteXml(text, 'word/document.xml', 'docx', mapping, counts);
  assert.match(rewritten, /w:ascii="Arial" w:eastAsia="맑은 고딕"/);
  assert.match(rewritten, /<w:t>Old &amp; Font<\/w:t>/);
  assert.equal(counts.size, 2);
  assert.match(rewriteXml('<h:font xmlns:h="urn:h" face="Other Font" id="1"/>', 'contents/header.xml', 'hwpx', mapping, new Map()), /face="맑은 고딕"/);
  assert.match(rewriteXml('<a:latin xmlns:a="urn:a" typeface="Other Font"/>', 'ppt/slides/slide1.xml', 'pptx', mapping, new Map()), /typeface="맑은 고딕"/);
  assert.match(rewriteXml('<fonts><font><name val="Other Font"/></font></fonts>', 'xl/styles.xml', 'xlsx', mapping, new Map()), /<name val="맑은 고딕"/);
  assert.throws(() => rewriteXml('<!DOCTYPE w><w/>', 'word/document.xml', 'docx', mapping, new Map()));

  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cmoe-font-test-'));
  const output = path.join(temp, 'output');
  const source = path.join(temp, 'source.docx');
  let tools;
  try {
    await fs.mkdir(output);
    const zip = new JSZip();
    zip.file('word/document.xml', text, { createFolders: false });
    zip.file('[Content_Types].xml', '<Types/>', { createFolders: false });
    const original = await zip.generateAsync({ type: 'nodebuffer' });
    await fs.writeFile(source, original);
    const copy = path.join(temp, 'copy.docx');
    await createFontSubstitutedCopy(source, copy, 'docx', mapping);
    assert.equal(await (await JSZip.loadAsync(await fs.readFile(copy))).file('word/document.xml').async('string'), rewritten);
    tools = new DocumentTools({ userDataPath: temp, shell: { openPath: async () => '' } });
    tools.capabilities = async () => ({ dependencies: { microsoftWord: { installed: true, available: true, status: 'ready' } } });
    tools.installedFontFamilies = async () => ['Arial', '맑은 고딕'];
    tools.documentFontRequirements = async (inputs) => ({
      requiredFonts: inputs[0].entry.filePath === source ? ['Old & Font','Other Font'] : [],
      reports: [{ token: inputs[0].token, missingFonts: ['Old & Font','Other Font'] }],
      inspectorRequiredDependencies: [], inspectionUnavailable: []
    });
    tools.runNativeDocumentConversion = async (_engine, plans) => {
      assert.notEqual(plans[0].inputPath, source);
      const file = await JSZip.loadAsync(await fs.readFile(plans[0].inputPath));
      assert.equal(await file.file('word/document.xml').async('string'), rewritten);
      const pdf = await PDFDocument.create(); pdf.addPage();
      await fs.writeFile(plans[0].outputPath, await pdf.save());
      return [{ index: 0, ok: true }];
    };
    const owner = 19;
    const payload = { fileTokens: [tools.issueToken(owner, DOCUMENT_CONVERSION_INPUT_KIND, source)], outputToken: tools.issueToken(owner, 'output-directory', output), targetExtension: 'pdf' };
    assert.equal((await tools.convertDocumentBatch(owner, payload)).blocked, true);
    await assert.rejects(tools.convertDocumentBatch(owner, { ...payload, fontMode: 'substitute', fontMapping: [{from: 'Old & Font', to: 'Uninstalled'}] }), /설치된 대체/);
    const staged = await tools.convertDocumentBatch(owner, { ...payload, fontMode: 'substitute', fontMapping: [{from: 'Old & Font', to: 'Arial'}, {from: 'Other Font', to: '맑은 고딕'}] });
    assert.ok(staged.previewBatchToken, JSON.stringify(staged));
    assert.deepEqual(await fs.readdir(output), []);
    assert.equal(staged.results[0].fontChanges.length, 2);
    await assert.rejects(tools.saveFontPreview(owner + 1, staged), /미리보기/);
    await assert.rejects(tools.saveFontPreview(owner, staged), /미리보기/);
    const previewToken = staged.results[0].outputFileToken;
    await tools.openOutputFile(owner, previewToken);
    const previewBytes = await fs.readFile(tools.resolveToken(owner, previewToken, 'output-file').filePath);
    const saved = await tools.saveFontPreview(owner, staged);
    assert.equal(saved.completed, 1, JSON.stringify(saved));
    assert.deepEqual(await fs.readFile(path.join(output, saved.results[0].outputName)), previewBytes);
    assert.deepEqual(await fs.readFile(source), original);
    tools.documentFontRequirements = async (inputs) => ({
      requiredFonts: [], reports: inputs.map((item) => ({ token: item.token, checked: false, inspectionUnavailable: true })),
      inspectorRequiredDependencies: ['rhwp'], inspectionUnavailable: [{ token: inputs[0].token }]
    });
    tools.documentInspectorDependencyAvailability = () => ({ dependencyId: 'rhwp', blocked: true });
    assert.equal((await tools.convertDocumentBatch(owner, payload)).blocked, true);
    tools.runNativeDocumentConversion = async (_engine, plans) => {
      assert.notEqual(plans[0].inputPath, source);
      assert.deepEqual(await fs.readFile(plans[0].inputPath), original);
      const pdf = await PDFDocument.create(); pdf.addPage();
      await fs.writeFile(plans[0].outputPath, await pdf.save());
      return [{ index: 0, ok: true }];
    };
    const unknown = await tools.convertDocumentBatch(owner, { ...payload, fontMode: 'automatic' });
    assert.ok(unknown.previewBatchToken, JSON.stringify(unknown));
    assert.equal(unknown.results[0].autoFontReview.inspectionUnavailable, true);
    assert.equal((await fs.readdir(output)).length, 1, 'The auto preview must not write into the destination.');
    await assert.rejects(tools.saveFontPreview(owner, unknown), /미리보기/);
    await tools.openOutputFile(owner, unknown.results[0].outputFileToken);
    const autoSaved = await tools.saveFontPreview(owner, unknown);
    assert.equal(autoSaved.completed, 1);
    assert.notEqual(saved.results[0].outputName, autoSaved.results[0].outputName, 'Automatic output must not overwrite a previous PDF.');
    assert.deepEqual(await fs.readFile(source), original);
  } finally {
    if (tools) await tools.discardFontPreview(19);
    await fs.rm(temp, { recursive: true, force: true });
  }
  console.log('Document font substitution preview tests passed.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
