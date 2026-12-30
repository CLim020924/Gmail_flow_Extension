const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

let now = Date.parse('2026-11-12T00:00:00.000Z');
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(value) { super(arguments.length ? value : now); }
  static now() { return now; }
}

const properties = new Map();
const files = new Map();
const folders = new Map();
const drafts = new Map();
const triggers = [];
let nextId = 1;
let sentCount = 0;
const sleepCalls = [];

class Range {
  constructor(sheet, row, column, rows, columns) { Object.assign(this, { sheet, row, column, rows, columns }); }
  setValues(values) {
    for (let r = 0; r < this.rows; r += 1) {
      while (this.sheet.values.length < this.row + r) this.sheet.values.push([]);
      for (let c = 0; c < this.columns; c += 1) this.sheet.values[this.row + r - 1][this.column + c - 1] = values[r][c];
    }
    return this;
  }
  getValues() {
    return Array.from({ length: this.rows }, (_, r) => Array.from({ length: this.columns }, (_, c) => this.sheet.values[this.row + r - 1]?.[this.column + c - 1] ?? ''));
  }
}

class Sheet {
  constructor() { this.values = []; }
  getLastRow() { return this.values.length; }
  getRange(row, column, rows, columns) { return new Range(this, row, column, rows, columns); }
  appendRow(values) { this.values.push([...values]); }
  deleteRow(row) { this.values.splice(row - 1, 1); }
  hideSheet() {}
}

const sheet = new Sheet();
const spreadsheet = {
  getId: () => 'spreadsheet-1',
  getUrl: () => 'https://docs.google.com/spreadsheets/d/spreadsheet-1',
  getSheetByName: (name) => name === '_gmail_flow_online_queue' && sheet.values.length ? sheet : null,
  insertSheet: () => sheet
};

function makeFile(name, content) {
  const id = `file-${nextId++}`;
  const file = {
    id, name, content, trashed: false,
    getId: () => id,
    setContent(value) { file.content = value; return file; },
    getBlob: () => ({ getDataAsString: () => file.content }),
    setTrashed(value) { file.trashed = value; }
  };
  files.set(id, file);
  return file;
}

function makeDraft(to, subject, body, options) {
  const id = `draft-${nextId++}`;
  const draft = {
    id, to, subject, body, options, deleted: false, sent: false,
    getId: () => id,
    deleteDraft() { draft.deleted = true; drafts.delete(id); },
    send() {
      draft.sent = true; drafts.delete(id); sentCount += 1;
      return { getId: () => `message-${id}`, getThread: () => ({ getId: () => `thread-${id}` }) };
    }
  };
  drafts.set(id, draft);
  return draft;
}

const context = vm.createContext({
  Date: FakeDate,
  Set,
  Map,
  JSON,
  Math,
  Object,
  Array,
  String,
  Number,
  Boolean,
  Error,
  PropertiesService: { getScriptProperties: () => ({
    getProperty: (key) => properties.get(key) || '',
    setProperty: (key, value) => properties.set(key, value)
  }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  SpreadsheetApp: {
    create: () => spreadsheet,
    openById: () => spreadsheet
  },
  DriveApp: {
    createFolder: (name) => {
      const id = `folder-${nextId++}`;
      const folder = { id, name, getId: () => id, getUrl: () => `https://drive.google.com/drive/folders/${id}`, createFile: (fileName, content) => makeFile(fileName, content) };
      folders.set(id, folder);
      return folder;
    },
    getFolderById: (id) => folders.get(id),
    getFileById: (id) => files.get(id)
  },
  GmailApp: { createDraft: (to, subject, body, options) => makeDraft(to, subject, body, options), getDraft: (id) => drafts.get(id) || null },
  Utilities: {
    getUuid: () => `uuid-${nextId++}-abcdefghijklmnopqrstuvwxyz`,
    base64Decode: (value) => Buffer.from(value, 'base64'),
    newBlob: (bytes, type, name) => ({ bytes, type, name }),
    sleep: (milliseconds) => sleepCalls.push(milliseconds)
  },
  ScriptApp: {
    getProjectTriggers: () => triggers,
    newTrigger: (handler) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => triggers.push({ getHandlerFunction: () => handler }) }) }) }),
    deleteTrigger: (trigger) => triggers.splice(triggers.indexOf(trigger), 1),
    getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/test/exec' }),
    getOAuthToken: () => 'apps-script-oauth-token'
  },
  UrlFetchApp: {
    fetch: (url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer apps-script-oauth-token');
      const id = decodeURIComponent(String(url).match(/\/messages\/([^?]+)/)?.[1] || 'message');
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ id, threadId: `thread-${id}`, labelIds: ['SENT'], internalDate: String(now) }) };
    }
  },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'sender@example.com' }), getScriptTimeZone: () => 'Asia/Seoul' },
  ContentService: {
    MimeType: { JSON: 'json' },
    createTextOutput: (content) => ({ content, setMimeType() { return this; }, getContent() { return this.content; } })
  },
  MimeType: { PLAIN_TEXT: 'text/plain' }
});

vm.runInContext(fs.readFileSync(require.resolve('../apps-script/Code.gs'), 'utf8'), context, { filename: 'Code.gs' });

assert.equal(context.isAmbiguousSendError_(new Error('Backend error: connection timed out')), true);
assert.equal(context.isAmbiguousSendError_(new Error('Service invoked too many times: Gmail')), false);

function post(payload) {
  return JSON.parse(context.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
}

const setup = context.setupOnlineScheduler();
assert.equal(setup.senderEmail, 'sender@example.com');
assert.equal(triggers.length, 1);
assert.ok(setup.secret.length >= 24);

const unauthorized = post({ action: 'health', secret: 'wrong' });
assert.equal(unauthorized.ok, false);
assert.equal(unauthorized.code, 'UNAUTHORIZED');

const job = {
  id: 'job-1', name: '테스트 예약', senderEmail: 'sender@example.com', scheduledAt: '2026-11-12T00:02:00.000Z', attachments: [],
  sendIntervalMs: 5000,
  inlineImages: [{ id: 'inline1', type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL9sAAAAASUVORK5CYII=' }],
  items: [{ id: 'item-1', email: 'to@example.com', subject: '제목', body: '본문', bodyHtml: '<table><tr><td>12</td></tr></table><img src="cid:inline1">', variables: { 이름: '테스트' } }]
};
const enqueued = post({ action: 'enqueue', secret: setup.secret, job });
assert.equal(enqueued.ok, true);
assert.equal(enqueued.data.status, 'scheduled');
assert.equal(drafts.size, 1);
assert.match(drafts.values().next().value.options.htmlBody, /<table/);
assert.ok(drafts.values().next().value.options.inlineImages.inline1);

const duplicate = post({ action: 'enqueue', secret: setup.secret, job });
assert.equal(duplicate.ok, true);
assert.equal(drafts.size, 1, 'idempotent enqueue must not create another draft');

now = Date.parse('2026-11-12T00:03:00.000Z');
context.runScheduledJobs();
assert.equal(sentCount, 1);
assert.equal(drafts.size, 0);
const completed = post({ action: 'status', secret: setup.secret, jobIds: ['job-1'] });
assert.equal(completed.data.jobs[0].status, 'completed');
assert.match(completed.data.jobs[0].items[0].messageId, /^message-draft-/);
assert.equal(completed.data.jobs[0].items[0].sentRecordState, 'confirmed');
assert.deepEqual(sleepCalls, [], 'a single recipient does not need an interval wait');

const pacedJob = {
  ...job, id: 'job-paced', scheduledAt: '2026-11-12T00:03:01.000Z', sendIntervalMs: 10000,
  items: Array.from({ length: 14 }, (_, index) => ({ id: `paced-${index + 1}`, email: `paced-${index + 1}@example.com`, subject: '제목', body: '본문', variables: {} }))
};
assert.equal(post({ action: 'enqueue', secret: setup.secret, job: pacedJob }).ok, true);
now += 2_000;
context.runScheduledJobs();
let pacedStatus = post({ action: 'status', secret: setup.secret, jobIds: ['job-paced'] }).data.jobs[0];
assert.equal(pacedStatus.completed, 12, 'one trigger run must cap a job to the safe delivery slice');
assert.equal(pacedStatus.status, 'scheduled');
assert.equal(sleepCalls.filter((value) => value === 10000).length, 11, 'the selected ten-second spacing is applied between sends');
now += 60 * 1000;
context.runScheduledJobs();
pacedStatus = post({ action: 'status', secret: setup.secret, jobIds: ['job-paced'] }).data.jobs[0];
assert.equal(pacedStatus.completed, 14);
assert.equal(pacedStatus.status, 'completed');

now = Date.parse('2026-11-12T00:04:00.000Z');
const cancelJob = { ...job, id: 'job-2', scheduledAt: '2026-11-12T00:10:00.000Z' };
assert.equal(post({ action: 'enqueue', secret: setup.secret, job: cancelJob }).ok, true);
assert.equal(drafts.size, 1);
const canceled = post({ action: 'cancel', secret: setup.secret, jobId: 'job-2' });
assert.equal(canceled.data.status, 'canceled');
assert.equal(drafts.size, 0);

const personalFile = { name: 'planning.pdf', type: 'application/pdf', data: 'cGxhbm5pbmc=' };
const personalJob = { ...job, id: 'job-personal', scheduledAt: '2026-11-12T00:11:00.000Z', items: [
  { id: 'plan', email: 'planning@example.com', recipientAttachmentRequired: true, recipientAttachments: [personalFile] },
  { id: 'ops', email: 'operations@example.com', recipientAttachmentRequired: true, recipientAttachments: [{ ...personalFile, name: 'operations.pdf', data: 'b3Bz' }] }
] };
const missingFile = { ...personalJob, items: [personalJob.items[0], { ...personalJob.items[1], recipientAttachments: [] }] };
assert.equal(post({ action: 'enqueue', secret: setup.secret, job: missingFile }).ok, false);
assert.equal(drafts.size, 0, 'validate the whole personal job before creating any Gmail draft');
const accepted = post({ action: 'enqueue', secret: setup.secret, job: personalJob });
assert.equal(accepted.ok, true);
const personalDrafts = [...drafts.values()];
assert.deepEqual(personalDrafts.map(({ to, options }) => [to, Array.from(options.attachments, (file) => file.name)]), [
  ['planning@example.com', ['planning.pdf']], ['operations@example.com', ['operations.pdf']]
]);
assert.equal(accepted.data.items[0].recipientAttachmentRequired, true);
assert.equal(accepted.data.items[0].recipientAttachments, undefined, 'Apps Script must not persist attachment bytes in its status data');

if (process.env.CMOE_ATTACHMENT_FIXTURES) {
  const path = require('node:path');
  const root = process.env.CMOE_ATTACHMENT_FIXTURES;
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'fixture.json'), 'utf8'));
  post({ action: 'cancel', secret: setup.secret, jobId: personalJob.id });
  const ids = [];
  const bytesByName = new Map();
  for (let start = 0; start < 300; start += 100) {
    const id = `fixture-${start}`;
    ids.push(id);
    const items = manifest.roster.slice(start, start + 100).map((row) => ({ id: row.email, email: row.email, subject: '가상 예약 발송', body: '시험', recipientAttachmentRequired: true, recipientAttachments: row.files.map((name) => {
      const data = fs.readFileSync(path.join(root, '가상 PDF', name)).toString('base64');
      bytesByName.set(name, data);
      return { name, type: 'application/pdf', data };
    }) }));
    const result = post({ action: 'enqueue', secret: setup.secret, job: { ...job, id, inlineImages: [], attachments: [], items, sendIntervalMs: 5000, scheduledAt: new Date(now + 10_000).toISOString() } });
    assert.equal(result.ok, true, JSON.stringify(result.error));
  }
  let count = 0;
  const expected = new Map(manifest.roster.map((row) => [row.email, row.files]));
  assert.equal(drafts.size, 300);
  for (const { to, options } of drafts.values()) {
    const names = expected.get(to);
    assert.match(to, /@cmoe-test\.invalid$/);
    assert.deepEqual(Array.from(options.attachments, (file) => file.name).sort(), names.slice().sort());
    for (const file of options.attachments) assert.equal(file.bytes.toString('base64'), bytesByName.get(file.name));
    count += options.attachments.length;
  }
  const previousSent = sentCount;
  for (let i = 0; i < 40 && drafts.size; i++) {
    now += 60_000;
    context.runScheduledJobs();
  }
  assert.equal(sentCount - previousSent, 300);
  assert.equal(count, manifest.total_files);
  assert.equal(post({ action: 'status', secret: setup.secret, jobIds: ids }).data.jobs.reduce((sum, j) => sum + j.completed, 0), 300);
  console.log(`Simulated Apps Script triggers: 3 jobs, 300 recipients, ${count} exact attachment filenames and PDF byte matches.`);
}

console.log('apps-script scheduler tests passed');
