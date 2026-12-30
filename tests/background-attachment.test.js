const assert = require('node:assert/strict');

const data = {};
let runtimeListener;
let sentRaw = '';
const authRequests = [];
let profileEmail = 'chrome-default@example.com';
let tokenProfileEmail = 'sender@example.com';
let driveTokenProfileEmail = 'sender@example.com';
let alarmListener;
const alarmCreates = [];
let blockNextMailBatchRead = false;
let releaseBlockedMailBatchRead;
let failNextCancelRequestWrite = false;
const isGmailProfileRequest = (url) => String(url).endsWith('/gmail/v1/users/me/profile');
const isSentRecordRequest = (url) => /\/gmail\/v1\/users\/me\/messages\/[^?]+\?format=metadata/.test(String(url));
const sentRecordResponse = (url) => {
  const id = decodeURIComponent(String(url).match(/\/messages\/([^?]+)/)?.[1] || 'sent-message');
  return { ok: true, status: 200, text: async () => JSON.stringify({ id, threadId: `thread-${id}`, labelIds: ['SENT'], internalDate: String(Date.now()) }) };
};
const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const gmailProfileResponse = (options = {}) => {
  const authorization = options?.headers?.Authorization || options?.headers?.authorization || '';
  const emailAddress = authorization === 'Bearer drive-token' ? driveTokenProfileEmail : tokenProfileEmail;
  return { ok: true, status: 200, text: async () => JSON.stringify({ emailAddress }) };
};

global.chrome = {
  storage: { local: {
    get: async (key) => {
      if (key === 'mailBatches' && blockNextMailBatchRead) {
        blockNextMailBatchRead = false;
        await new Promise((resolve) => { releaseBlockedMailBatchRead = resolve; });
      }
      return { [key]: data[key] };
    },
    set: async (values) => {
      if (failNextCancelRequestWrite && Object.hasOwn(values, 'mailBatchCancelRequests')) {
        failNextCancelRequestWrite = false;
        throw new Error('simulated cancel persistence failure');
      }
      Object.assign(data, values);
    }
  } },
  identity: {
    getAuthToken: async (request) => {
      authRequests.push(request);
      return { token: request?.scopes?.includes(DRIVE_APPDATA_SCOPE) ? 'drive-token' : 'test-token' };
    },
    removeCachedAuthToken: async () => {},
    getProfileUserInfo: async () => ({ email: profileEmail })
  },
  runtime: {
    getManifest: () => ({ oauth2: { client_id: 'configured-client' } }),
    onMessage: { addListener: (listener) => { runtimeListener = listener; } },
    onStartup: { addListener: () => {} },
    onInstalled: { addListener: () => {} }
  },
  alarms: {
    clear: async () => true,
    create: async (name, info) => { alarmCreates.push({ name, info }); },
    onAlarm: { addListener: (listener) => { alarmListener = listener; } }
  }
};

global.fetch = async (url, options) => {
  if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
  sentRaw = JSON.parse(options.body).message.raw;
  return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'draft-1', message: { id: 'message-1', threadId: 'thread-1' } }) };
};

require('../background.js');
const { createRawMessage } = require('../background.js');
const { renderRichMail } = require('../core.js');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL9sAAAAASUVORK5CYII=';
const richHtml = renderRichMail(`<table><tr><td style="color:#123456">{이름}</td></tr></table><img src="data:image/png;base64,${png}">`, { 이름: '<나>' }, '추신');
const richMime = Buffer.from(createRawMessage({ email: 'to@example.com', body: '본문', bodyHtml: richHtml }, [{ name:'note.txt', type:'text/plain', data:'aGk=' }]), 'base64url').toString('utf8');
assert.match(richMime, /multipart\/mixed/);
assert.match(richMime, /multipart\/alternative/);
assert.match(richMime, /multipart\/related/);
assert.match(richMime, /Content-Disposition: inline/);
assert.match(richMime, /Content-Disposition: attachment/);
const cid = richMime.match(/Content-ID: <([^>]+)>/)[1];
const part = richMime.match(/Content-Type: text\/html;[^\r\n]+\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/)[1];
const html = Buffer.from(part.replace(/\s/g, ''), 'base64').toString('utf8');
assert.ok(html.includes(`cid:${cid}`) && html.includes('&lt;나&gt;') && html.includes('color:#123456') && html.includes('추신'));

function send(message) {
  return new Promise((resolve) => runtimeListener(message, {}, resolve));
}

(async () => {
  const response = await send({
    type: 'enqueue-mail-batch',
    payload: {
      name: 'attachment test', method: '임시 저장', senderEmail: 'sender@example.com', label: '', scheduledAt: '',
      attachments: [{ name: '테스트 문서.txt', type: 'text/plain', size: 5, data: Buffer.from('hello').toString('base64') }],
      subjectTemplate: '첨부 테스트', bodyTemplate: '본문', postscriptTemplate: '',
      items: [{ email: 'to@example.com', subject: '첨부 테스트', body: '본문', variables: { 이름: '홍길동' } }]
    }
  });
  assert.equal(response.ok, true);
  const mime = Buffer.from(sentRaw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.match(mime, /Content-Type: multipart\/mixed/);
  assert.match(mime, /filename\*=UTF-8''%ED%85%8C%EC%8A%A4%ED%8A%B8%20%EB%AC%B8%EC%84%9C.txt/);
  assert.match(mime, /aGVsbG8=/);
  assert.equal(data.mailBatches[0].completed, 1);
  assert.equal(data.mailBatches[0].bodyTemplate, '본문');
  assert.equal(data.mailBatches[0].senderEmail, tokenProfileEmail, 'batch identity must come from the fixed Gmail token profile, not Chrome default profile metadata');
  assert.notEqual(profileEmail, tokenProfileEmail, 'test precondition: Chrome default profile differs from the OAuth token account');

  data.mailBatches[0].items.push({
    id: 'missing-item', status: 'completed', draftId: 'missing-draft', messageId: 'missing-message', threadId: '',
    email: 'missing@example.com', subject: '기존 제목', body: '기존 본문', variables: { 이름: '삭제됨' }
  });
  data.mailBatches[0].total = 2;
  data.mailBatches[0].completed = 2;
  let updatedRaw = '';
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    if (url.endsWith('/drafts/missing-draft')) {
      return { ok: false, status: 404, text: async () => JSON.stringify({ error: { message: 'Requested entity was not found.' } }) };
    }
    assert.match(url, /\/drafts\/draft-1$/);
    assert.equal(options.method, 'PUT');
    updatedRaw = JSON.parse(options.body).message.raw;
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'draft-1', message: { id: 'message-2', threadId: 'thread-2' } }) };
  };
  const updateResponse = await send({
    type: 'update-draft-batch',
    batchId: data.mailBatches[0].id,
    payload: { subjectTemplate: '안내 {{이름}}', bodyTemplate: '{{이름}}님 수정 본문', postscriptTemplate: '추신', attachments: [] }
  });
  assert.equal(updateResponse.ok, true);
  assert.equal(updateResponse.data.updated, 1);
  assert.equal(updateResponse.data.skipped, 1);
  const updatedMime = Buffer.from(updatedRaw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.match(updatedMime, /Subject: =\?UTF-8\?B\?/);
  const updatedBody = Buffer.from(updatedMime.split('\r\n\r\n').at(-1).replace(/\s/g, ''), 'base64').toString('utf8');
  assert.equal(updatedBody, '홍길동님 수정 본문\n\n추신');
  assert.equal(data.mailBatches[0].items[0].subject, '안내 홍길동');
  assert.equal(data.mailBatches[0].items[0].messageId, 'message-2');
  assert.match(data.mailBatches[0].items[1].draftEditError, /전송되었거나 삭제된/);

  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    assert.match(url, /\/drafts\?maxResults=500$/);
    assert.equal(options.method, undefined);
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ drafts: [{ id: 'draft-1', message: { id: 'message-edited-in-gmail', threadId: 'thread-2' } }] })
    };
  };
  const statusResponse = await send({ type: 'check-draft-batch-status', batchId: data.mailBatches[0].id });
  assert.equal(statusResponse.ok, true);
  assert.equal(statusResponse.data.modified, 1);
  assert.equal(statusResponse.data.missing, 1);
  assert.equal(data.mailBatches[0].items[0].externalDraftState, 'modified');
  assert.equal(data.mailBatches[0].items[1].externalDraftState, 'missing');

  let releaseSend;
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    if (isSentRecordRequest(url)) return sentRecordResponse(url);
    return new Promise((resolve) => {
    releaseSend = () => resolve({ ok: true, status: 200, text: async () => JSON.stringify({ id: 'sent-1', threadId: 'sent-thread-1' }) });
    });
  };
  const enqueuePromise = send({
    type: 'enqueue-mail-batch',
    payload: {
      name: 'cancel test', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [],
      items: [
        { email: 'one@example.com', subject: 'one', body: 'one', variables: {} },
        { email: 'two@example.com', subject: 'two', body: 'two', variables: {} }
      ]
    }
  });
  while (!data.mailBatches?.[0]?.currentItemId || !releaseSend) await new Promise((resolve) => setTimeout(resolve, 1));
  const cancelResponse = await send({ type: 'cancel-mail-batch', batchId: data.mailBatches[0].id });
  assert.equal(cancelResponse.ok, true);
  releaseSend();
  const canceledEnqueue = await enqueuePromise;
  assert.equal(canceledEnqueue.ok, true);
  assert.deepEqual(data.mailBatches[0].items.map((item) => item.status), ['completed', 'canceled']);

  let pacedLocalSendCount = 0;
  let pacedRaw = '';
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    if (isSentRecordRequest(url)) return sentRecordResponse(url);
    pacedRaw = JSON.parse(options.body).raw;
    pacedLocalSendCount += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: `paced-local-${pacedLocalSendCount}`, threadId: `paced-thread-${pacedLocalSendCount}` }) };
  };
  const pacedLocalResponse = await send({
    type: 'enqueue-mail-batch',
    payload: {
      name: 'paced local', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [],
      sendIntervalMs: 10000,
      items: [
        { email: 'paced-one@example.com', subject: 'one', body: 'one', bodyHtml: richHtml, variables: {} },
        { email: 'paced-two@example.com', subject: 'two', body: 'two', variables: {} }
      ]
    }
  });
  assert.equal(pacedLocalResponse.ok, true);
  const pacedLocalBatch = data.mailBatches.find((batch) => batch.name === 'paced local');
  assert.equal(pacedLocalSendCount, 1, 'a local queue run must not burst-send consecutive recipients');
  assert.match(Buffer.from(pacedRaw, 'base64url').toString('utf8'), /Content-Disposition: inline/);
  assert.deepEqual(pacedLocalBatch.items.map((item) => item.status), ['completed', 'queued']);
  assert.equal(pacedLocalBatch.items[0].sentRecordState, 'confirmed', 'success requires a Gmail SENT record lookup');
  assert(new Date(pacedLocalBatch.nextSendAt).getTime() >= Date.now() + 9_000, 'the next recipient must wait for the selected interval');
  assert(alarmCreates.some(({ info }) => Number(info?.when) >= new Date(pacedLocalBatch.nextSendAt).getTime()), 'the remaining recipient must be resumed by a durable alarm');
  pacedLocalBatch.nextSendAt = '';
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    return { ok: false, status: 400, headers: { get: () => '' }, text: async () => JSON.stringify({ error: { message: 'Invalid recipient', errors: [{ reason: 'invalidArgument' }] } }) };
  };
  assert.equal((await send({ type: 'process-queue' })).ok, true);
  assert.deepEqual(pacedLocalBatch.items.map((item) => item.status), ['completed', 'failed']);
  assert.equal(pacedLocalBatch.status, 'failed', 'a mixed completed/failed batch must finish as failed instead of remaining active forever');

  let unconfirmedSendCount = 0;
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    if (isSentRecordRequest(url)) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'unconfirmed-message', threadId: 'unconfirmed-thread', labelIds: [] }) };
    }
    unconfirmedSendCount += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'unconfirmed-message', threadId: 'unconfirmed-thread' }) };
  };
  assert.equal((await send({
    type: 'enqueue-mail-batch',
    payload: { name: 'sent record pending', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'pending@example.com', subject: 'pending', body: 'pending', variables: {} }] }
  })).ok, true);
  const sentRecordPendingBatch = data.mailBatches.find((batch) => batch.name === 'sent record pending');
  assert.equal(sentRecordPendingBatch.items[0].status, 'verifying');
  assert.equal(unconfirmedSendCount, 1);
  sentRecordPendingBatch.items[0].nextAttemptAt = '';
  assert.equal((await send({ type: 'process-queue' })).ok, true);
  assert.equal(unconfirmedSendCount, 1, 'a SENT lookup retry must never send the message a second time');
  data.mailBatches = data.mailBatches.filter((batch) => batch.id !== sentRecordPendingBatch.id);

  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    throw new TypeError('fetch failed after the request may have left this PC');
  };
  assert.equal((await send({
    type: 'enqueue-mail-batch',
    payload: { name: 'ambiguous network result', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'unknown@example.com', subject: 'unknown', body: 'unknown', variables: {} }] }
  })).ok, true);
  const ambiguousBatch = data.mailBatches.find((batch) => batch.name === 'ambiguous network result');
  assert.equal(ambiguousBatch.items[0].status, 'queued');
  ambiguousBatch.items[0].attempts = 7;
  ambiguousBatch.items[0].nextAttemptAt = '';
  assert.equal((await send({ type: 'process-queue' })).ok, true);
  assert.equal(ambiguousBatch.items[0].status, 'unconfirmed', 'an exhausted network failure must remain unknown, not become a confirmed non-delivery');
  assert.equal(ambiguousBatch.items[0].deliveryUncertain, true);
  data.mailBatches = data.mailBatches.filter((batch) => batch.id !== ambiguousBatch.id);

  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    return {
      ok: false, status: 429, headers: { get: (name) => String(name).toLowerCase() === 'retry-after' ? '120' : '' },
      text: async () => JSON.stringify({ error: { message: 'Quota exceeded for quota metric Total Query Cost', errors: [{ reason: 'userRateLimitExceeded' }] } })
    };
  };
  const quotaResponse = await send({
    type: 'enqueue-mail-batch',
    payload: { name: 'quota retry', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'quota@example.com', subject: 'quota', body: 'quota', variables: {} }] }
  });
  assert.equal(quotaResponse.ok, true);
  const quotaBatch = data.mailBatches.find((batch) => batch.name === 'quota retry');
  assert.equal(quotaBatch.items[0].status, 'queued');
  assert.equal(quotaBatch.items[0].attempts, 1);
  assert(new Date(quotaBatch.items[0].nextAttemptAt).getTime() >= Date.now() + 119_000, 'Gmail Retry-After must control the retry time');
  assert.equal(quotaBatch.nextSendAt, quotaBatch.items[0].nextAttemptAt, 'rate limiting must pause all batches for the sender');
  quotaBatch.items[0].attempts = 7;
  quotaBatch.items[0].nextAttemptAt = '';
  quotaBatch.nextSendAt = '';
  assert.equal((await send({ type: 'process-queue' })).ok, true);
  assert.equal(quotaBatch.items[0].status, 'failed', 'an explicit Gmail quota rejection remains a confirmed non-delivery after retries');

  let releaseFirstConcurrentSend;
  let concurrentSendCount = 0;
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    if (isSentRecordRequest(url)) return sentRecordResponse(url);
    concurrentSendCount += 1;
    if (concurrentSendCount === 1) {
      return new Promise((resolve) => {
        releaseFirstConcurrentSend = () => resolve({ ok: true, status: 200, text: async () => JSON.stringify({ id: 'concurrent-1', threadId: 'thread-concurrent-1' }) });
      });
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: `concurrent-${concurrentSendCount}`, threadId: `thread-concurrent-${concurrentSendCount}` }) };
  };
  const firstConcurrentEnqueue = send({
    type: 'enqueue-mail-batch',
    payload: { name: 'concurrent first', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'first@example.com', subject: 'first', body: 'first', variables: {} }] }
  });
  while (!releaseFirstConcurrentSend || !data.mailBatches?.find((batch) => batch.name === 'concurrent first')?.currentItemId) await new Promise((resolve) => setTimeout(resolve, 1));
  const secondConcurrentEnqueue = send({
    type: 'enqueue-mail-batch',
    payload: { name: 'concurrent second', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'second@example.com', subject: 'second', body: 'second', variables: {} }] }
  });
  let quitFlushSettled = false;
  const quitFlush = send({ type: 'flush-mail-queue' }).then((response) => { quitFlushSettled = true; return response; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(quitFlushSettled, false, 'quit flush must wait until an API result is saved to the mail batch');
  releaseFirstConcurrentSend();
  const [firstConcurrentResponse, secondConcurrentResponse, quitFlushResponse] = await Promise.all([firstConcurrentEnqueue, secondConcurrentEnqueue, quitFlush]);
  assert.equal(firstConcurrentResponse.ok, true);
  assert.equal(secondConcurrentResponse.ok, true);
  assert.equal(quitFlushResponse.ok, true);
  assert.equal(quitFlushResponse.data.idle, true);
  assert.deepEqual(new Set(data.mailBatches.filter((batch) => batch.name.startsWith('concurrent ')).map((batch) => batch.name)), new Set(['concurrent first', 'concurrent second']), 'a batch enqueued during processing must survive later queue saves');

  tokenProfileEmail = 'other@example.com';
  const mismatchedEnqueue = await send({
    type: 'enqueue-mail-batch',
    payload: { name: 'wrong account', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'wrong@example.com', subject: 'wrong', body: 'wrong', variables: {} }] }
  });
  assert.equal(mismatchedEnqueue.ok, false);
  assert.equal(mismatchedEnqueue.code, 'ACCOUNT_MISMATCH');
  assert.equal(data.mailBatches.some((batch) => batch.name === 'wrong account'), false, 'a batch must not be accepted under a different OAuth profile');
  const waitingBatch = {
    id: 'waiting-old-account', name: 'old account queue', method: '즉시 발송', senderEmail: 'sender@example.com', attachments: [], status: 'waiting-auth', total: 1, completed: 0, failed: 0,
    items: [{ id: 'waiting-old-item', status: 'waiting-auth', attempts: 0, error: 'auth', draftId: '', messageId: '', threadId: '', email: 'recipient@example.com', subject: 'old', body: 'old' }]
  };
  data.mailBatches.unshift(waitingBatch);
  const mismatchedResume = await send({ type: 'resume-after-auth' });
  assert.equal(mismatchedResume.ok, true);
  assert.equal(data.mailBatches.find((batch) => batch.id === waitingBatch.id).items[0].status, 'waiting-auth', 'reconnect with another account must not resume an old account batch');
  data.mailBatches = data.mailBatches.filter((batch) => batch.id !== waitingBatch.id);
  tokenProfileEmail = 'sender@example.com';

  const durableCancelBatch = {
    id: 'durable-cancel', name: 'durable cancel', method: '즉시 발송', senderEmail: 'sender@example.com', attachments: [], status: 'queued', total: 1, completed: 0, failed: 0,
    items: [{ id: 'durable-cancel-item', status: 'queued', attempts: 0, error: '', draftId: '', messageId: '', threadId: '', email: 'cancel@example.com', subject: 'cancel', body: 'cancel' }]
  };
  data.mailBatches.unshift(durableCancelBatch);
  blockNextMailBatchRead = true;
  const durableCancel = send({ type: 'cancel-mail-batch', batchId: durableCancelBatch.id });
  while (!releaseBlockedMailBatchRead) await new Promise((resolve) => setTimeout(resolve, 0));
  let quitPrepareSettled = false;
  const quitPrepare = send({ type: 'prepare-mail-queue-for-quit' }).then((response) => { quitPrepareSettled = true; return response; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(quitPrepareSettled, false, 'quit preparation must wait for a cancellation request that has started but is not durable yet');
  releaseBlockedMailBatchRead();
  assert.equal((await durableCancel).ok, true);
  const quitPrepareResponse = await quitPrepare;
  assert.equal(quitPrepareResponse.ok, true);
  assert.equal(quitPrepareResponse.data.paused, true);
  assert.ok(data.mailBatchCancelRequests.includes(durableCancelBatch.id), 'cancel intent must be durable before quit preparation completes');
  let fetchStartedWhilePaused = false;
  global.fetch = async () => { fetchStartedWhilePaused = true; throw new Error('paused queue must not call Gmail'); };
  alarmListener({ name: 'gmail-flow-queue' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(fetchStartedWhilePaused, false, 'an alarm fired after quit preparation must not start a new Gmail API operation');
  const rejectedWhilePaused = await send({
    type: 'enqueue-mail-batch',
    payload: { name: 'quit race', method: '즉시 발송', senderEmail: 'sender@example.com', label: '', scheduledAt: '', attachments: [], items: [{ email: 'race@example.com', subject: 'race', body: 'race', variables: {} }] }
  });
  assert.equal(rejectedWhilePaused.ok, false);
  assert.equal(rejectedWhilePaused.code, 'APP_SHUTTING_DOWN');
  assert.equal(data.mailBatches.some((batch) => batch.name === 'quit race'), false, 'mail mutations arriving after the quit drain must not enter storage');
  const resumedQueue = await send({ type: 'resume-mail-queue-after-quit-canceled' });
  assert.equal(resumedQueue.ok, true);
  assert.equal(data.mailBatches.find((batch) => batch.id === durableCancelBatch.id).status, 'canceled');
  data.mailBatches = data.mailBatches.filter((batch) => batch.id !== durableCancelBatch.id);

  const failedCancelBatch = {
    id: 'failed-cancel', name: 'failed cancel', method: '즉시 발송', senderEmail: 'sender@example.com', attachments: [], status: 'queued', total: 1, completed: 0, failed: 0,
    items: [{ id: 'failed-cancel-item', status: 'queued', attempts: 0, error: '', draftId: '', messageId: '', threadId: '', email: 'cancel-failure@example.com', subject: 'cancel', body: 'cancel' }]
  };
  data.mailBatches.unshift(failedCancelBatch);
  blockNextMailBatchRead = true;
  failNextCancelRequestWrite = true;
  releaseBlockedMailBatchRead = null;
  const failedCancel = send({ type: 'cancel-mail-batch', batchId: failedCancelBatch.id });
  while (!releaseBlockedMailBatchRead) await new Promise((resolve) => setTimeout(resolve, 0));
  const failedCancelQuit = send({ type: 'prepare-mail-queue-for-quit' });
  releaseBlockedMailBatchRead();
  assert.equal((await failedCancel).ok, false);
  assert.equal((await failedCancelQuit).ok, false, 'quit preparation must fail when an in-flight cancellation cannot be persisted');
  assert.equal((await send({ type: 'resume-mail-queue-after-quit-canceled' })).ok, true);
  assert.equal(data.mailBatches.find((batch) => batch.id === failedCancelBatch.id).status, 'canceled');
  data.mailBatches = data.mailBatches.filter((batch) => batch.id !== failedCancelBatch.id);

  let uploadedBody = '';
  let remoteFile = null;
  let remoteSnapshot = null;
  let patchCount = 0;
  let driveApiRequestCount = 0;
  let changeDuringDownload = false;
  let rejectNextPatchPrecondition = false;
  let duplicateRemoteFile = false;
  const driveResponse = (payload, etag = '') => ({
    ok: true,
    status: 200,
    headers: { get: (name) => String(name).toLowerCase() === 'content-type' ? 'application/json' : String(name).toLowerCase() === 'etag' ? etag : '' },
    json: async () => structuredClone(payload)
  });
  global.fetch = async (url, options = {}) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    driveApiRequestCount += 1;
    assert.equal(options.headers?.Authorization, 'Bearer drive-token', 'each Drive request must keep using the broad token whose account was verified');
    if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
      const files = remoteFile ? [{ ...remoteFile, etag: undefined }] : [];
      if (duplicateRemoteFile) files.push({ ...remoteFile, id: 'cloud-file-duplicate', etag: undefined });
      return driveResponse({ files });
    }
    if (url.includes('/drive/v3/files/cloud-file-1?fields=')) {
      return driveResponse(remoteFile, remoteFile?.etag || '');
    }
    if (url.includes('/drive/v3/files/cloud-file-1?alt=media')) {
      const downloaded = structuredClone(remoteSnapshot);
      if (changeDuringDownload) {
        changeDuringDownload = false;
        remoteFile = { ...remoteFile, modifiedTime: '2026-08-03T00:02:00.000Z', version: '4', etag: 'etag-4' };
        remoteSnapshot = { ...remoteSnapshot, updatedAt: 'remote-changed-during-download' };
      }
      return driveResponse(downloaded, remoteFile?.etag || '');
    }
    if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
      uploadedBody = options.body;
      remoteFile = { id: 'cloud-file-1', modifiedTime: '2026-08-03T00:00:00.000Z', version: '1', etag: 'etag-1' };
      remoteSnapshot = structuredClone(cloudSnapshot);
      return driveResponse(remoteFile, remoteFile.etag);
    }
    if (url.includes('/upload/drive/v3/files/cloud-file-1?uploadType=media')) {
      patchCount += 1;
      assert.equal(options.headers['If-Match'], remoteFile.etag, 'Drive PATCH must use the exact ETag observed before upload');
      if (rejectNextPatchPrecondition) {
        rejectNextPatchPrecondition = false;
        remoteFile = { ...remoteFile, modifiedTime: '2026-08-03T00:01:30.000Z', version: '3', etag: 'etag-3' };
        remoteSnapshot = { ...remoteSnapshot, updatedAt: 'other-pc-between-check-and-patch' };
        return {
          ok: false,
          status: 412,
          headers: { get: (name) => String(name).toLowerCase() === 'content-type' ? 'application/json' : '' },
          json: async () => ({ error: { message: 'Precondition Failed' } })
        };
      }
      remoteSnapshot = JSON.parse(options.body);
      remoteFile = { ...remoteFile, modifiedTime: '2026-08-03T00:01:00.000Z', version: '2', etag: 'etag-2' };
      return driveResponse(remoteFile, remoteFile.etag);
    }
    throw new Error(`Unexpected Drive request: ${url}`);
  };
  const cloudSnapshot = {
    format: 'gmail-flow-cloud-sync',
    schemaVersion: 1,
    accountEmail: tokenProfileEmail,
    data: { savedRosters: [], templates: [], structureTemplates: [], workspaceDraft: null }
  };
  driveTokenProfileEmail = 'other@example.com';
  const mismatchedDriveDownload = await send({ type: 'cloud-sync-download', expectedAccount: tokenProfileEmail });
  assert.equal(mismatchedDriveDownload.ok, false);
  assert.equal(mismatchedDriveDownload.code, 'ACCOUNT_MISMATCH');
  const mismatchedDriveUpload = await send({
    type: 'cloud-sync-upload', snapshot: cloudSnapshot, expectedFile: { exists: false }, expectedAccount: tokenProfileEmail
  });
  assert.equal(mismatchedDriveUpload.ok, false);
  assert.equal(mismatchedDriveUpload.code, 'ACCOUNT_MISMATCH');
  assert.equal(driveApiRequestCount, 0, 'a broad Drive token for another account must be rejected before any Drive API call');
  driveTokenProfileEmail = tokenProfileEmail;

  const authorizeDrive = await send({ type: 'authorize-drive-sync', expectedAccount: tokenProfileEmail });
  assert.equal(authorizeDrive.ok, true);
  assert.equal(authRequests.at(-1).interactive, true);
  assert.ok(authRequests.at(-1).scopes.includes(DRIVE_APPDATA_SCOPE));

  const driveRequestsBeforeMislabeledUpload = driveApiRequestCount;
  const mislabeledUpload = await send({
    type: 'cloud-sync-upload',
    snapshot: { ...cloudSnapshot, accountEmail: 'different-label@example.com' },
    expectedFile: { exists: false },
    expectedAccount: tokenProfileEmail
  });
  assert.equal(mislabeledUpload.ok, false);
  assert.equal(mislabeledUpload.code, 'ACCOUNT_MISMATCH');
  assert.equal(driveApiRequestCount, driveRequestsBeforeMislabeledUpload, 'a snapshot labeled for another account must be rejected before any Drive API call');

  const cloudUpload = await send({
    type: 'cloud-sync-upload', snapshot: cloudSnapshot, expectedFile: { exists: false }, expectedAccount: tokenProfileEmail
  });
  assert.equal(cloudUpload.ok, true);
  assert.equal(cloudUpload.data.file.id, 'cloud-file-1');
  assert.equal(cloudUpload.data.file.version, '1');
  assert.match(uploadedBody, /gmail-flow-sync-v1\.json/);
  assert.match(uploadedBody, /gmail-flow-cloud-sync/);
  assert.ok(authRequests.at(-1).scopes.includes(DRIVE_APPDATA_SCOPE));

  remoteFile = { ...remoteFile, modifiedTime: '2026-08-03T00:00:30.000Z', version: '2', etag: 'etag-other-pc' };
  remoteSnapshot = { ...cloudSnapshot, updatedAt: 'other-pc' };
  const staleUpload = await send({
    type: 'cloud-sync-upload', snapshot: { ...cloudSnapshot, updatedAt: 'stale-local' }, expectedFile: cloudUpload.data.file, expectedAccount: tokenProfileEmail
  });
  assert.equal(staleUpload.ok, false);
  assert.equal(staleUpload.code, 'CLOUD_SYNC_CONFLICT');
  assert.equal(patchCount, 0, 'a stale expected identity must fail before Drive PATCH');
  assert.equal(remoteSnapshot.updatedAt, 'other-pc');

  const currentIdentity = structuredClone(remoteFile);
  const conditionalUpload = await send({
    type: 'cloud-sync-upload', snapshot: { ...cloudSnapshot, updatedAt: 'merged' }, expectedFile: currentIdentity, expectedAccount: tokenProfileEmail
  });
  assert.equal(conditionalUpload.ok, true);
  assert.equal(patchCount, 1);
  assert.equal(remoteSnapshot.updatedAt, 'merged');

  rejectNextPatchPrecondition = true;
  const racedUpload = await send({
    type: 'cloud-sync-upload', snapshot: { ...cloudSnapshot, updatedAt: 'must-not-win' }, expectedFile: conditionalUpload.data.file, expectedAccount: tokenProfileEmail
  });
  assert.equal(racedUpload.ok, false);
  assert.equal(racedUpload.code, 'CLOUD_SYNC_CONFLICT', 'a 412 after metadata verification must become an explicit sync conflict');
  assert.equal(remoteSnapshot.updatedAt, 'other-pc-between-check-and-patch');

  changeDuringDownload = true;
  const racedDownload = await send({ type: 'cloud-sync-download', expectedAccount: tokenProfileEmail });
  assert.equal(racedDownload.ok, false);
  assert.equal(racedDownload.code, 'CLOUD_SYNC_CONFLICT', 'metadata changes during download must not return a mixed snapshot');
  const cloudDownload = await send({ type: 'cloud-sync-download', expectedAccount: tokenProfileEmail });
  assert.equal(cloudDownload.ok, true);
  assert.equal(cloudDownload.data.snapshot.updatedAt, 'remote-changed-during-download');
  assert.equal(cloudDownload.data.file.version, '4');
  const staleVerify = await send({ type: 'cloud-sync-verify', expectedFile: conditionalUpload.data.file, expectedAccount: tokenProfileEmail });
  assert.equal(staleVerify.ok, false);
  assert.equal(staleVerify.code, 'CLOUD_SYNC_CONFLICT', 'remote changes after download must fail revalidation before local apply');
  duplicateRemoteFile = true;
  const duplicateVerify = await send({ type: 'cloud-sync-verify', expectedFile: cloudDownload.data.file, expectedAccount: tokenProfileEmail });
  assert.equal(duplicateVerify.ok, false);
  assert.equal(duplicateVerify.code, 'CLOUD_SYNC_CONFLICT', 'duplicate appData files must never be resolved by arbitrary modified-time ordering');

  data.mailBatches = [];
  const rawMessages = [];
  global.fetch = async (url, options) => {
    if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
    if (isSentRecordRequest(url)) return sentRecordResponse(url);
    const message = JSON.parse(options.body);
    rawMessages.push(Buffer.from(message.message?.raw || message.raw, 'base64url').toString('utf8'));
    const id = `personal-${rawMessages.length}`;
    return { ok: true, status: 200, text: async () => JSON.stringify(url.endsWith('/messages/send') ? { id } : { id, message: { id } }) };
  };
  const groupFiles = ['planning.pdf', 'operations.pdf'].map((name, index) => ({ name, data: Buffer.from(`personal-${index}`).toString('base64') }));
  const recipients = ['planning@example.com', 'operations@example.com'].map((email, index) => ({ email, subject: 'S', body: 'B', recipientAttachments: [groupFiles[index]] }));
  const personal = { method: '임시 저장', senderEmail: tokenProfileEmail, items: recipients, attachments: [{ name: 'common.txt', data: 'Y29tbW9u' }] };
  const rejected = await send({ type: 'enqueue-mail-batch', payload: { ...personal, attachments: [groupFiles[1]] } });
  assert.equal(rejected.ok, false);
  assert.equal(rawMessages.length, 0);
  assert.equal((await send({ type: 'enqueue-mail-batch', payload: { ...personal, items: [recipients[0], { ...recipients[1], recipientAttachments: [] }] } })).ok, false);
  assert.equal(rawMessages.length, 0);
  const drafts = await send({ type: 'enqueue-mail-batch', payload: personal });
  assert.equal(drafts.ok, true);
  assert.equal(rawMessages.length, 2);
  const verifyPersonalMime = (mime, index) => {
    assert.ok(mime.includes(recipients[index].email));
    assert.ok(mime.includes(groupFiles[index].name));
    assert.ok(!mime.includes(groupFiles[1 - index].name));
  };
  rawMessages.forEach(verifyPersonalMime);
  assert.ok(rawMessages.every((mime) => mime.includes('common.txt')));
  const edit = await send({ type: 'update-draft-batch', batchId: drafts.data.id, payload: { subjectTemplate: 'Edited', bodyTemplate: 'Edited', attachments: [] } });
  assert.equal(edit.ok, true);
  rawMessages.slice(2, 4).forEach(verifyPersonalMime);
  assert.ok(rawMessages.slice(2, 4).every((mime) => !mime.includes('common.txt')));
  const immediate = await send({ type: 'enqueue-mail-batch', payload: { ...personal, method: '즉시 발송', items: [recipients[1]] } });
  assert.equal(immediate.ok, true);
  verifyPersonalMime(rawMessages.at(-1), 1);
  if (process.env.CMOE_ATTACHMENT_FIXTURES) {
    const fs = require('node:fs');
    const path = require('node:path');
    const root = process.env.CMOE_ATTACHMENT_FIXTURES;
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'fixture.json'), 'utf8'));
    const items = manifest.roster.map((row) => ({ email: row.email, subject: '가상 즉시 발송', body: '시험', recipientAttachments: row.files.map((name) => ({
      name, type: 'application/pdf', data: fs.readFileSync(path.join(root, '가상 PDF', name)).toString('base64')
    })) }));
    const expected = new Map(items.map((item) => [item.email, item.recipientAttachments]));
    const seen = new Set();
    let files = 0;
    global.fetch = async (url, options) => {
      if (isGmailProfileRequest(url)) return gmailProfileResponse(options);
      if (isSentRecordRequest(url)) return sentRecordResponse(url);
      assert.match(String(url), /\/messages\/send$/);
      const mime = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString('utf8');
      const address = mime.match(/^To: (.*)$/m)[1].trim();
      assert.match(address, /@cmoe-test\.invalid$/);
      assert.ok(!seen.has(address));
      const got = [...mime.matchAll(/filename\*=UTF-8''([^\r\n]+)\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)]
        .map((m) => ({ name: decodeURIComponent(m[1]), data: m[2].replace(/\s/g, '') }));
      assert.deepEqual(got, expected.get(address).map(({ name, data }) => ({ name, data })));
      seen.add(address); files += got.length;
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: `corpus-${seen.size}` }) };
    };
    data.mailBatches = [];
    const clock = Date.now;
    let offset = 0;
    Date.now = () => clock() + offset;
    try {
      const enqueued = await send({ type: 'enqueue-mail-batch', payload: { ...personal, method: '즉시 발송', attachments: [], items } });
      assert.equal(enqueued.ok, true, JSON.stringify(enqueued.error));
      for (let i = 0; i < 350 && seen.size < 300; i++) {
        offset += 10_000;
        assert.equal((await send({ type: 'process-queue' })).ok, true);
      }
      assert.equal(seen.size, 300);
      assert.equal(files, manifest.total_files);
      assert.equal(data.mailBatches[0].completed, 300);
      console.log(`Simulated Gmail immediate send: ${seen.size} recipients, ${files} exact MIME filenames and PDF byte matches.`);
    } finally { Date.now = clock; }
  }
  console.log('background attachment test passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
