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
  const win = new BrowserWindow({ show: false, width: 1160, height: 820, webPreferences: { preload: host.preloadPath, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.removeMenu();
  await win.loadFile(host.pagePath);
  const guide = await win.webContents.executeJavaScript(`(async () => {
    const readyBy = Date.now()+6000;
    while (!document.querySelector('[data-group-files]') && Date.now()<readyBy) await new Promise(r=>setTimeout(r,20));
    const dialog = document.querySelector('#attachmentGuideDialog');
    document.querySelector('#openAttachmentGuide').click();
    const topics = [...dialog.querySelectorAll('details')];
    const independent = dialog.open && topics.length === 4 && topics.every(topic => !topic.open);
    topics[1].open = true;
    topics[2].open = true;
    const isolated = !topics[1].open && topics[2].open && !document.querySelector('#recipientAttachmentEnabled').checked;
    dialog.close();
    return independent && isolated;
  })()`);
  assert.equal(guide, true, 'Attachment help must open by itself without changing compose settings');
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
  await verifyReviewDialog(win, bytes);
  if (process.env.CMOE_ATTACHMENT_FIXTURES) await verifyLongPdf();
  if (process.env.CMOE_ATTACHMENT_FIXTURES) await exerciseCorpus(host);
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });

async function verifyLongPdf() {
  const { performance } = require('node:perf_hooks');
  const { randomFillSync } = require('node:crypto');
  const { createCanvas } = require('../vendor/node_modules/@napi-rs/canvas');
  const { renderMailPdfPreview } = require('../desktop/mail-pdf-page');
  const canvas = createCanvas(1800, 1800);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(1800, 1800);
  randomFillSync(pixels.data);
  for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255;
  ctx.putImageData(pixels, 0, 0);
  const large = await PDFDocument.create();
  const image = await large.embedJpg(await canvas.encode('jpeg', 94));
  for (let i=0; i<90; i++) large.addPage([595,842]).drawImage(image, { x: 35, y: 200, width: 520, height: 520 });
  const bytes = await large.save();
  const times = [];
  for (const page of [44,45,46]) {
    const from = performance.now();
    const display = await renderMailPdfPreview(bytes, page, 46);
    assert.equal(display.pageCount, 90);
    assert.ok(display.png.startsWith('iVBORw0KGgo'));
    times.push(Math.round(performance.now() - from));
  }
  assert.ok(Math.max(...times) < 1800, JSON.stringify(times));
  console.log('90-page raster-heavy PDF, only requested pages opened:', JSON.stringify({bytes:bytes.length,pages:[44,45,46],ms:times}));
}

async function verifyReviewDialog(win, bytes) {
  const result = await win.webContents.executeJavaScript(`(async () => { try {
    const data = bytesToBase64(Uint8Array.from(${JSON.stringify(bytes)}));
    const entry = { name: 'A.pdf', id: 'mock-a', data, pdfReview: { preview: { first: 1, last: 2 }, inspect: { first: 2, last: 2 } } };
    const items = [{ email: 'a@example.com', reviewRecipientName: '김민수(경영기획팀)', subject: '첨부 확인', body: '검토용 문서입니다.', recipientAttachments: [entry] },
      { email: 'b@example.com', reviewRecipientName: '김민수(운영지원팀)', subject: '첨부 확인', body: '두 번째 메일입니다.', recipientAttachments: [{ ...entry, id: 'mock-b', name: 'B.pdf', pdfReview: { preview: { first: 2, last: 2 } } }] }];
    const wait = async (test) => { const end=Date.now()+8000; while(!test() && Date.now()<end) await new Promise(r=>setTimeout(r,10)); if(!test()) throw new Error($('#sendReviewPdfStatus').textContent); };
    const assertFullWindow = () => {
      const dialog = $('#sendReviewDialog').getBoundingClientRect();
      const footer = $('.send-review-actions').getBoundingClientRect();
      if (dialog.x !== 0 || dialog.y !== 0 || dialog.width !== innerWidth || dialog.height !== innerHeight || footer.bottom !== dialog.bottom) throw new Error('Review does not fill the app window: '+JSON.stringify({dialog,innerWidth,innerHeight,footerBottom:footer.bottom}));
    };
    for (const method of ['임시 저장','예약 발송','즉시 발송']) {
      const pending=openSendReview(items,method,'','test@example.com',[]);
      assertFullWindow();
      const paneBefore = $('#sendReviewAttachmentPane').getBoundingClientRect();
      const mailBefore = $('.send-review-mail').getBoundingClientRect();
      const rail=$('#sendReviewRosterList');
      if (rail.children.length!==2 || rail.children[0].querySelector('button').textContent!==items[0].reviewRecipientName) throw new Error('Wrong names in roster');
      if ($('#sendReviewIntervalField').hidden!==(method==='임시 저장')) throw new Error('Wrong interval visibility');
      rail.children[0].querySelector('input').click();
      if (!$('#sendReviewApproved').checked || !rail.children[0].classList.contains('is-approved') || !$('#confirmSendReview').disabled) throw new Error('Roster checkbox did not sync');
      $('#sendReviewApproved').click();
      if (rail.children[0].querySelector('input').checked || rail.children[0].classList.contains('is-approved')) throw new Error('Main checkbox did not sync');
      $('#sendReviewAttachmentList button').click();
      await wait(()=>!$('#sendReviewPdfImage').hidden);
      assertFullWindow();
      const paneAfter = $('#sendReviewAttachmentPane').getBoundingClientRect();
      const mailAfter = $('.send-review-mail').getBoundingClientRect();
      const sameBounds = (before, after) => ['x','y','width','height'].every(key => before[key] === after[key]);
      const pdfBounds = $('#sendReviewPdfView').getBoundingClientRect();
      if (!sameBounds(paneBefore,paneAfter) || !sameBounds(mailBefore,mailAfter) || Math.abs(pdfBounds.height - (paneAfter.height - 2)) > 1) throw new Error('Opening the PDF moved the layout or did not fill its pane: '+JSON.stringify({paneBefore,paneAfter,mailBefore,mailAfter,pdfBounds}));
      if (!$('#sendReviewAttachmentListView').hidden || !$('#sendReviewPdfPage').textContent.startsWith('1쪽')) throw new Error('Wrong starting page or pane');
      $('#nextSendReviewPdf').click();
      await wait(()=>!$('#sendReviewPdfImage').hidden);
      if (!$('#sendReviewPdfPage').textContent.startsWith('2쪽') || !$('#nextSendReviewPdf').disabled) throw new Error('Page limit not applied');
      $('#closeSendReviewPdf').click();
      if ($('#sendReviewAttachmentListView').hidden || !$('#sendReviewPdfView').hidden) throw new Error('X did not bring back the list');
      rail.children[1].querySelector('button').click();
      if (!$('#sendReviewTo').textContent.includes('b@example.com') || $('#sendReviewAttachmentList button').textContent!=='B.pdf') throw new Error('Wrong files after recipient change');
      $('#sendReviewAttachmentList button').click();
      await wait(()=>!$('#sendReviewPdfImage').hidden);
      if (!$('#previousSendReviewPdf').disabled || !$('#nextSendReviewPdf').disabled) throw new Error('Single page limit not applied');
      $('#sendReviewApproved').click();
      if (!rail.children[1].classList.contains('is-approved')) throw new Error('Second row not passed');
      $('#cancelSendReview').click(); await pending;
    }
    const noAttachment = openSendReview([{...items[0], recipientAttachments:[]}], '즉시 발송', '', 'test@example.com', []);
    assertFullWindow();
    if (!$('#sendReviewAttachmentPane').hidden) throw new Error('Unexpected attachment pane');
    $('#cancelSendReview').click(); await noAttachment;
    return 'pass';
  } catch(error){return String(error.stack || error);} })()`);
  assert.equal(result, 'pass');
  const desktopSize = win.getContentSize();
  try {
    for (const width of [640, 420]) {
      win.setContentSize(width, 540);
      const narrow = await win.webContents.executeJavaScript(`(async () => {
        const end = Date.now()+2500;
        while ((Math.abs(innerWidth - ${width}) > 2 || Math.abs(innerHeight - 540) > 2) && Date.now()<end) await new Promise(r=>setTimeout(r,25));
        const pending = openSendReview([{email:'a@example.com', reviewRecipientName:'김민수', subject:'검토', body:'본문', recipientAttachments:[{name:'A.pdf'}]}], '임시 저장', '', 'test@example.com', []);
        try {
          const dialog = $('#sendReviewDialog').getBoundingClientRect();
          const footer = $('.send-review-actions').getBoundingClientRect();
          const split = $('.send-review-split');
          const attachment = $('#sendReviewAttachmentPane');
          split.scrollTop = split.scrollHeight;
          return {width:dialog.width,height:dialog.height,viewportWidth:innerWidth,viewportHeight:innerHeight,footerBottom:footer.bottom,scrollWidth:split.scrollWidth,clientWidth:split.clientWidth,scrollTop:split.scrollTop,attachmentBottom:attachment.getBoundingClientRect().bottom,footerTop:footer.top};
        } finally { $('#cancelSendReview').click(); await pending; }
      })()`);
      assert.ok(Math.abs(narrow.viewportWidth-width) <= 2 && Math.abs(narrow.viewportHeight-540) <= 2 &&
        narrow.width === narrow.viewportWidth && narrow.height === narrow.viewportHeight && narrow.footerBottom === narrow.height &&
        narrow.scrollWidth === narrow.clientWidth && narrow.scrollTop > 0 && narrow.attachmentBottom <= narrow.footerTop,
      `Review should fit the ${width}px window and allow reaching the attachment pane: ${JSON.stringify(narrow)}`);
    }
  } finally { win.setContentSize(...desktopSize); }
  console.log('All three review modes: name rail, synchronized green approval, full preview pane, range navigation and X passed.');
}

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
  const win = new BrowserWindow({ show: false, width: 1160, height: 820, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } });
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
      let previewItems = [];
      for (const checkPdf of [false, true]) {
        for (const [index, rule] of [...new Set(fileRules.values())].entries()) {
          rule.inspectRange = checkPdf ? (index === 1 ? '1-2' : '2') : '';
          rule.previewRange = index === 1 ? '1-2' : '2';
        }
        const started = performance.now();
        const prepared = await prepareRecipientAttachments(work, mode, files, []);
        if (prepared.errors.length) throw new Error(prepared.errors.slice(0, 5).join(' | '));
        const got = new Map(prepared.items.map((item) => [item.email, item.recipientAttachments.map((file) => file.name).sort()]));
        for (const row of manifest.roster) {
          if (JSON.stringify(got.get(row.email)) !== JSON.stringify(row.files.slice().sort())) throw new Error('Fixture routing mismatch: '+row.email);
        }
        if (prepared.inspectedFiles !== (checkPdf ? files.length : 0)) throw new Error('Unexpected PDF inspection count');
        results.push({ checkPdf, recipients: prepared.items.length, attachments: prepared.items.reduce((n,item) => n+item.recipientAttachments.length,0), elapsedMs: Math.round(performance.now()-started) });
        if (checkPdf) previewItems = prepared.items;
      }
      void openSendReview(previewItems, '임시 저장', '', 'test@example.com', []);
      const firstTimes = [], cachedTimes = [];
      const view = async () => {
        const started = performance.now();
        $('#sendReviewAttachmentList button').click();
        const end = Date.now()+5000;
        while ($('#sendReviewPdfImage').hidden && Date.now()<end) await new Promise(resolve=>setTimeout(resolve,5));
        if ($('#sendReviewPdfImage').hidden) throw new Error($('#sendReviewPdfStatus').textContent);
        return Math.round(performance.now()-started);
      };
      for (let i=0;i<24;i++) {
        selectSendReviewRecipient(i);
        firstTimes.push(await view());
        $('#closeSendReviewPdf').click();
        cachedTimes.push(await view());
      }
      const p95 = (samples) => [...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1];
      return {results, preview:{count:24,firstP95Ms:p95(firstTimes),cachedP95Ms:p95(cachedTimes),firstMaxMs:Math.max(...firstTimes)}};
    } catch (error) { return { error: String(error.stack || error) }; } })()`);
    if (result?.error) throw new Error(result.error);
    assert.deepEqual(result.results.map(({ elapsedMs, ...counts }) => counts), [false, true].map((checkPdf) => ({ checkPdf, recipients: 300, attachments: manifest.total_files })));
    assert.ok(result.preview.firstP95Ms < 1200 && result.preview.cachedP95Ms < 350, JSON.stringify(result.preview));
    if (process.env.CMOE_REVIEW_SCREENSHOT) {
      await win.webContents.executeJavaScript(`(async()=>{ $('#sendReviewApproved').click(); await new Promise(r=>setTimeout(r,140)); })()`);
      await fs.writeFile(process.env.CMOE_REVIEW_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
    }
    console.log('CMOE multiple folder selections, duplicate exclusion, individual removal, group rules and attachment checks:', JSON.stringify(result));
  } finally { win.destroy(); await fs.rm(scratch, { recursive: true, force: true }); }
}
