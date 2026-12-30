const assert = require('node:assert/strict');
const path = require('node:path');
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
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
