const assert = require('node:assert/strict');

const data = {};
let runtimeListener;
let alarmCreates = 0;
const scriptRequests = [];
const senderEmail = 'scheduler@example.com';

global.chrome = {
  storage: { local: {
    get: async (key) => ({ [key]: data[key] }),
    set: async (values) => Object.assign(data, values)
  } },
  identity: {
    getAuthToken: async () => ({ token: 'gmail-token' }),
    removeCachedAuthToken: async () => {},
    getProfileUserInfo: async () => ({ email: senderEmail })
  },
  runtime: {
    getManifest: () => ({ oauth2: { client_id: 'configured-client' } }),
    onMessage: { addListener: (listener) => { runtimeListener = listener; } },
    onStartup: { addListener: () => {} },
    onInstalled: { addListener: () => {} }
  },
  alarms: {
    clear: async () => true,
    create: async () => { alarmCreates += 1; },
    onAlarm: { addListener: () => {} }
  }
};

let remoteStatus = 'scheduled';
let richBodyVersion = 1;
let recipientAttachmentVersion = 0;
global.fetch = async (url, options = {}) => {
  if (String(url).endsWith('/gmail/v1/users/me/profile')) {
    return { ok: true, status: 200, text: async () => JSON.stringify({ emailAddress: senderEmail }) };
  }
  assert.match(String(url), /^https:\/\/script\.google\.com\//);
  const request = JSON.parse(options.body);
  scriptRequests.push(request);
  if (request.action === 'health') return response({ senderEmail, triggerReady: true, deliveryPolicyVersion: 3, richBodyVersion, recipientAttachmentVersion, sendIntervalMs: 5000, configurableSendInterval: true });
  if (request.action === 'enqueue') return response(remoteJob(request.job));
  if (request.action === 'status') return response({ jobs: [remoteJob({ id: request.jobIds[0], name: '온라인 테스트', senderEmail, scheduledAt: '2030-01-01T00:00:00.000Z', items: [{ id: 'item-1', email: 'to@example.com', subject: '제목', body: '본문', variables: {} }] })], checkedAt: new Date().toISOString() });
  if (request.action === 'cancel') { remoteStatus = 'canceled'; return response(remoteJob({ id: request.jobId, name: '온라인 테스트', senderEmail, scheduledAt: '2030-01-01T00:00:00.000Z', items: [{ id: 'item-1', email: 'to@example.com', subject: '제목', body: '본문', variables: {} }] })); }
  throw new Error(`unexpected action ${request.action}`);
};

function response(dataValue) {
  return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: dataValue }) };
}

function remoteJob(job) {
  const status = remoteStatus;
  const items = (job.items || []).map(({ recipientAttachments, ...item }) => ({ ...item, ...(recipientAttachments ? { recipientAttachmentNames: recipientAttachments.map((file) => file.name) } : {}), status, attempts: 0, error: '', draftId: 'draft-1', scheduledAt: job.scheduledAt }));
  return {
    id: job.id, onlineJobId: job.id, schedulerMode: 'online', name: job.name,
    method: '예약 발송', senderEmail: job.senderEmail, scheduledAt: job.scheduledAt, sendIntervalMs: job.sendIntervalMs,
    status, total: items.length, completed: status === 'completed' ? items.length : 0, failed: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), items
  };
}

require('../background.js');

function send(message) {
  return new Promise((resolve) => runtimeListener(message, {}, resolve));
}

(async () => {
  const config = { mode: 'local', url: 'https://script.google.com/macros/s/test/exec', secret: '12345678901234567890123456789012' };
  const savedConfig = await send({ type: 'online-scheduler-config-save', config });
  assert.equal(savedConfig.ok, true);
  assert.equal(savedConfig.data.mode, 'online', 'legacy local preference must migrate to online-only scheduling');
  const health = await send({ type: 'online-scheduler-test' });
  assert.equal(health.ok, true);
  assert.equal(health.data.triggerReady, true);

  const request = {
    type: 'enqueue-mail-batch',
    payload: {
      name: '온라인 테스트', method: '예약 발송', senderEmail, scheduledAt: '2030-01-01T00:00:00.000Z',
      sendIntervalMs: 10000,
      attachments: [], subjectTemplate: '제목', bodyTemplate: '본문', postscriptTemplate: '',
      items: [{ id: 'item-1', email: 'to@example.com', subject: '제목', body: '본문', variables: {}, bodyHtml: '<table><tr><td>12</td></tr></table><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL9sAAAAASUVORK5CYII=">' }]
    }
  };
  richBodyVersion = 0;
  const incompatible = await send(request);
  assert.equal(incompatible.ok, false);
  assert.equal(scriptRequests.filter((entry) => entry.action === 'enqueue').length, 0);
  richBodyVersion = 1;
  const enqueued = await send(request);
  assert.equal(enqueued.ok, true);
  assert.equal(enqueued.data.schedulerMode, 'online');
  assert.equal(enqueued.data.sendIntervalMs, 10000);
  assert.equal(data.mailBatches[0].status, 'scheduled');
  assert.equal(alarmCreates, 0, 'online jobs must not be armed in the local alarm queue');
  assert.deepEqual(scriptRequests.map((request) => request.action), ['health', 'health', 'health', 'enqueue']);
  const wireJob = scriptRequests.find((entry) => entry.action === 'enqueue').job;
  assert.match(wireJob.items[0].bodyHtml, /<table/);
  assert.match(wireJob.items[0].bodyHtml, /cid:inline1/);
  assert.equal(wireJob.inlineImages.length, 1);
  assert.equal(scriptRequests.find((request) => request.action === 'enqueue').job.sendIntervalMs, 10000);

  const synced = await send({ type: 'sync-online-mail-batches' });
  assert.equal(synced.ok, true);
  assert.equal(synced.data.synced, 1);

  const canceled = await send({ type: 'cancel-mail-batch', batchId: data.mailBatches[0].id });
  assert.equal(canceled.ok, true);
  assert.equal(canceled.data.status, 'canceled');
  assert.equal(data.mailBatches[0].status, 'canceled');
  const personal = { ...request, payload: { ...request.payload, items: [{ ...request.payload.items[0], recipientAttachments: [{ name: 'person.pdf', data: 'cGRm' }] }] } };
  assert.equal((await send(personal)).ok, false);
  assert.equal(scriptRequests.filter((entry) => entry.action === 'enqueue').length, 1, 'old Apps Script must not create drafts missing private files');
  recipientAttachmentVersion = 1;
  const scheduledPersonal = await send(personal);
  assert.equal(scheduledPersonal.ok, true);
  assert.equal(scheduledPersonal.data.items[0].recipientAttachments[0].name, 'person.pdf', 'local retry metadata survives without file bytes in the remote status');
  console.log('background online scheduler test passed');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
