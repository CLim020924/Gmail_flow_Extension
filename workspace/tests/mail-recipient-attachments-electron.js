const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { app, BrowserWindow, ipcMain } = require('electron');
const { GmailFlowHost } = require('../desktop/gmail-flow-host');
const { PDFDocument, StandardFonts } = require('../desktop/vendor/pdf-lib.min.js');

app.setPath('userData', path.join(app.getPath('temp'), `cmoe-mail-attachment-test-${process.pid}`));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const host = new GmailFlowHost({ app, BrowserWindow, ipcMain, rootPath: path.join(__dirname, '../..') });
  host.storage = { get: async () => ({}), set: async () => ({}) };
  host.dispatchRuntimeMessage = async () => ({ ok: true, data: {} });
  host.registerIpc();
  ipcMain.handle('mail:installed-fonts', () => []);

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText('Name: Alex Kim (Operations)', { font });
  pdf.addPage().drawText('Name: Alex Kim (Planning)', { font });
  const bytes = Array.from(await pdf.save());
  const win = new BrowserWindow({ show: false, webPreferences: { preload: host.preloadPath, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadFile(host.pagePath);
  const result = await win.webContents.executeJavaScript(`(async () => {
    const bytes = Uint8Array.from(${JSON.stringify(bytes)});
    const file = new File([bytes], 'Cert_Alex Kim (Planning).pdf', { type: 'application/pdf' });
    const work = { items: [{ type: 'roster', email: 'planning@example.com' }], validation: { rows: [{ name: 'Alex Kim (Planning)' }] } };
    const options = { column: 'name', prefix: 'Cert_', suffix: '', checkPdf: true, label: 'Name', page: 2 };
    const right = await prepareRecipientAttachments(work, options, [file], []);
    const wrong = await prepareRecipientAttachments(work, { ...options, page: 1 }, [file], []);
    const absent = await prepareRecipientAttachments(work, { ...options, page: 3 }, [file], []);
    const dialog = reviewRecipientAttachmentResult(wrong, true, options);
    const blocked = document.querySelector('#acceptRecipientAttachments').disabled;
    document.querySelector('#recipientAttachmentReview').close('close');
    return { right: right.errors, wrong: wrong.errors, absent: absent.errors,
      matchedBytes: right.items[0]?.recipientAttachments[0]?.size === bytes.length, blocked, allowed: await dialog };
  })()`);
  assert.deepEqual(result.right, []);
  assert.match(result.wrong[0], /1쪽/);
  assert.match(result.absent[0], /3쪽이 없습니다/);
  assert.equal(result.matchedBytes, true);
  assert.equal(result.blocked, true);
  assert.equal(result.allowed, false);
  console.log('Electron recipient attachment UI and selected-page PDF IPC checks passed.');
  if (process.env.CMOE_ATTACHMENT_FIXTURES) await exerciseCorpus(host);
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });

async function exerciseCorpus(host) {
  const root = process.env.CMOE_ATTACHMENT_FIXTURES;
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'fixture.json'), 'utf8'));
  const fixtureFiles = new Set(manifest.roster.flatMap((row) => row.files));
  const scratch = await fs.mkdtemp(path.join(app.getPath('temp'), 'cmoe-recipient-folders-'));
  const fileSets = [];
  for (const [index, tail] of manifest.tails.entries()) {
    const folder = path.join(scratch, `group-${index + 1}`);
    await fs.mkdir(folder);
    const members = [...fixtureFiles].filter((name) => name.endsWith(`${tail}.pdf`));
    fileSets.push(await Promise.all(members.map(async (name) => {
      const out = path.join(folder, name);
      await fs.copyFile(path.join(root, '가상 PDF', name), out); return out;
    })));
  }
  const duplicate = path.join(scratch, 'group-2', path.basename(fileSets[0][0]));
  const unwanted = path.join(scratch, 'group-2', 'Wrong-extra.pdf');
  await fs.copyFile(fileSets[0][0], duplicate);
  await fs.copyFile(fileSets[0][0], unwanted);
  const csv = (await fs.readFile(path.join(root, '명단.csv'), 'utf8')).replace(/^\uFEFF/, '');
  const preload = host.preloadPath;
  const win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    await win.loadFile(host.pagePath);
    const js = (script) => win.webContents.executeJavaScript(script);
    const ready = await js(`(async () => { const end = Date.now()+6000; while (!document.querySelector('[data-group-files]') && Date.now()<end) await new Promise((resolve)=>setTimeout(resolve,20)); document.querySelector('#recipientAttachmentEnabled').click(); return document.querySelectorAll('[data-group-files]').length; })()`);
    assert.equal(ready, 1);
    const driver = win.webContents.debugger;
    driver.attach('1.3');
    try {
      const selectFiles = async (index, files, count, note) => {
        const { root: dom } = await driver.sendCommand('DOM.getDocument');
        const { nodeId } = await driver.sendCommand('DOM.querySelector', { nodeId: dom.nodeId, selector: `#recipientAttachmentGroups section:nth-child(${index + 1}) [data-group-files]` });
        assert.ok(nodeId, `File picker for group ${index+1} is missing`);
        await driver.sendCommand('DOM.setFileInputFiles', { nodeId, files });
        const result = await js(`(async () => { const end = Date.now()+15000; while (recipientFilesBusy && Date.now()<end) await new Promise((resolve)=>setTimeout(resolve,20)); return { count: recipientFileSelection().files.length, note: $('#recipientAttachmentSelection').textContent }; })()`);
        assert.equal(result.count, count, result.note);
        if (note) assert.ok(result.note.includes(note), result.note);
      };
      const split = Math.floor(fileSets[0].length / 2);
      await selectFiles(0, fileSets[0].slice(0, split), split);
      await selectFiles(0, fileSets[0].slice(split), fileSets[0].length);
      await js(`$('#addRecipientAttachmentGroup').click()`);
      await selectFiles(1, [...fileSets[1], duplicate, unwanted], fileSets[0].length + fileSets[1].length + 1, '중복 1개 제외');
      const afterRemoval = await js(`document.querySelector('button[aria-label="Wrong-extra.pdf 제거"]').click(); recipientFileSelection().files.length`);
      assert.equal(afterRemoval, fileSets[0].length + fileSets[1].length);
      await js(`$('#addRecipientAttachmentGroup').click()`);
      await selectFiles(2, fileSets[2], manifest.total_files);
    } finally { driver.detach(); }
    const result = await win.webContents.executeJavaScript(`(async () => { try {
      const manifest = ${JSON.stringify(manifest)};
      const csv = ${JSON.stringify(csv)};
      applyTable(parseDelimited(csv));
      const column = state.columns.find((x) => x.name === '매칭 이름');
      const email = state.columns.find((x) => x.name === '이메일');
      email.role = 'email';
      const work = getCurrentWork();
      if (!work.validation.valid || work.items.length !== 300 || !column) throw new Error(JSON.stringify(work.validation.errors));
      [...document.querySelectorAll('[data-group-suffix]')].forEach((field, index) => { field.value = manifest.tails[index]; field.dispatchEvent(new Event('input')); });
      const { files, fileRules } = recipientFileSelection();
      const mode = { column: column.id, fileRules, label: '성명', page: 2 };
      const results = [];
      for (const checkPdf of [false, true]) {
        const prepared = await prepareRecipientAttachments(work, { ...mode, checkPdf }, files, []);
        if (prepared.errors.length) throw new Error(prepared.errors.slice(0, 5).join(' | '));
        const got = new Map(prepared.items.map((item) => [item.email, item.recipientAttachments.map((file) => file.name).sort()]));
        for (const row of manifest.roster) {
          if (JSON.stringify(got.get(row.email)) !== JSON.stringify(row.files.slice().sort())) throw new Error('Fixture routing mismatch: '+row.email);
        }
        results.push({ checkPdf, recipients: prepared.items.length, attachments: prepared.items.reduce((n,item) => n+item.recipientAttachments.length,0) });
      }
      return results;
    } catch (error) { return { error: String(error.stack || error) }; } })()`);
    if (result?.error) throw new Error(result.error);
    assert.deepEqual(result, [false, true].map((checkPdf) => ({ checkPdf, recipients: 300, attachments: manifest.total_files })));
    console.log('CMOE multiple folder selections, duplicate exclusion, individual removal, group rules and attachment checks:', JSON.stringify(result));
  } finally { win.destroy(); await fs.rm(scratch, { recursive: true, force: true }); }
}
