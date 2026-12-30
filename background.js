if (!globalThis.GmailFlowOnlineScheduler) {
  if (typeof importScripts === 'function') importScripts('online-scheduler-client.js');
  else if (typeof require === 'function') globalThis.GmailFlowOnlineScheduler = require('./online-scheduler-client.js');
}
if (!globalThis.GmailFlowMailDeliveryPolicy) {
  if (typeof importScripts === 'function') importScripts('mail-delivery-policy.js');
  else if (typeof require === 'function') globalThis.GmailFlowMailDeliveryPolicy = require('./mail-delivery-policy.js');
}
if (!globalThis.GmailFlowCore) {
  if (typeof importScripts === 'function') importScripts('core.js');
  else if (typeof require === 'function') globalThis.GmailFlowCore = require('./core.js');
}

const BATCHES_KEY = 'mailBatches';
const BATCH_CANCEL_REQUESTS_KEY = 'mailBatchCancelRequests';
const ONLINE_SCHEDULER_CONFIG_KEY = 'onlineSchedulerConfig';
const ONLINE_DELIVERY_POLICY_VERSION = 3;
const QUEUE_ALARM = 'gmail-flow-queue';
const MAX_ATTEMPTS = GmailFlowMailDeliveryPolicy.policy.maxAttempts;
const BATCH_SIZE = 40;
const OAUTH_PLACEHOLDER = 'replace-with-google-oauth-client';
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const CLOUD_SYNC_FILE = 'gmail-flow-sync-v1.json';
const API_TIMEOUT_MS = 60 * 1000;
const DRIVE_TIMEOUT_MS = 120 * 1000;
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;
const MAX_ATTACHMENT_COUNT = 100;
const MAIL_MUTATION_MESSAGES = new Set([
  'resume-after-auth',
  'enqueue-mail-batch',
  'update-draft-batch',
  'check-draft-batch-status',
  'cancel-mail-batch',
  'delete-mail-batch',
  'online-scheduler-test',
  'online-scheduler-config-save'
]);
let queueRunning = false;
let queueRunPromise = null;
let queuePausedForQuit = false;
let mailBatchOperationTail = Promise.resolve();
let cancelStorageTail = Promise.resolve();
let cancelOperationTail = Promise.resolve();
const activeMailBatchOperations = new Set();
const activeCancelStorageOperations = new Set();
const activeCancelOperations = new Set();
const cancelRequestedBatches = new Set();

const nowIso = () => new Date().toISOString();
const isTerminal = (status) => ['completed', 'failed', 'unconfirmed', 'canceled'].includes(status);
const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

function networkTimeoutError(timeoutMs, cause) {
  const error = new Error(`네트워크 응답이 ${Math.ceil(timeoutMs / 1000)}초 안에 오지 않았습니다. 연결을 확인한 뒤 다시 시도해주세요.`);
  error.name = 'NetworkTimeoutError';
  error.code = 'NETWORK_TIMEOUT';
  error.timeoutMs = timeoutMs;
  if (cause) error.cause = cause;
  return error;
}

async function fetchAndReadWithTimeout(input, init = {}, { timeoutMs = API_TIMEOUT_MS, read } = {}) {
  const { signal: callerSignal, ...requestInit } = init || {};
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) onCallerAbort();
  else callerSignal?.addEventListener?.('abort', onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(networkTimeoutError(timeoutMs));
  }, timeoutMs);
  try {
    const response = await fetch(input, { ...requestInit, signal: controller.signal });
    const body = typeof read === 'function' ? await read(response) : undefined;
    return { response, body };
  } catch (error) {
    if (timedOut && !callerSignal?.aborted) {
      if (error?.code === 'NETWORK_TIMEOUT') throw error;
      throw networkTimeoutError(timeoutMs, error);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener?.('abort', onCallerAbort);
  }
}

function mailQueueShutdownError() {
  const error = new Error('앱 종료 준비 중에는 메일 작업을 변경할 수 없습니다. 종료를 취소한 뒤 다시 시도해주세요.');
  error.code = 'APP_SHUTTING_DOWN';
  return error;
}

function trackOperation(activeOperations, operation) {
  activeOperations.add(operation);
  const remove = () => activeOperations.delete(operation);
  operation.then(remove, remove);
  return operation;
}

function runMailBatchOperation(operation) {
  const result = mailBatchOperationTail.then(() => operation());
  mailBatchOperationTail = result.catch(() => {});
  return trackOperation(activeMailBatchOperations, result);
}

async function waitForMailBatchOperations() {
  let failure = null;
  while (true) {
    const observedTail = mailBatchOperationTail;
    const observedQueueRun = queueRunPromise;
    const observedCancelOperation = cancelOperationTail;
    const observedCancelStorage = cancelStorageTail;
    const activeOperations = [
      ...activeMailBatchOperations,
      ...activeCancelOperations,
      ...activeCancelStorageOperations
    ];
    if (observedQueueRun && !activeOperations.includes(observedQueueRun)) activeOperations.push(observedQueueRun);
    const results = await Promise.allSettled([observedTail, observedCancelOperation, observedCancelStorage, ...activeOperations]);
    const rejected = results.find((result) => result.status === 'rejected');
    if (!failure && rejected) failure = rejected.reason;
    if (observedTail === mailBatchOperationTail
      && observedCancelOperation === cancelOperationTail
      && observedCancelStorage === cancelStorageTail
      && !queueRunPromise
      && !activeMailBatchOperations.size
      && !activeCancelOperations.size
      && !activeCancelStorageOperations.size) {
      if (failure) throw failure;
      return { idle: true };
    }
  }
}

function runAccountOperation(operation) {
  const runner = chrome.identity?.runAccountOperation;
  return typeof runner === 'function' ? runner(operation) : operation();
}

async function getBatches() {
  const result = await chrome.storage.local.get(BATCHES_KEY);
  return Array.isArray(result[BATCHES_KEY]) ? result[BATCHES_KEY] : [];
}

async function saveBatches(batches) {
  await chrome.storage.local.set({ [BATCHES_KEY]: batches });
}

async function getOnlineSchedulerConfig() {
  const result = await chrome.storage.local.get(ONLINE_SCHEDULER_CONFIG_KEY);
  const stored = result[ONLINE_SCHEDULER_CONFIG_KEY] || {};
  return { ...GmailFlowOnlineScheduler.normalizeConfig(stored), verifiedAt: String(stored.verifiedAt || '') };
}

async function saveOnlineSchedulerConfig(config) {
  const normalized = GmailFlowOnlineScheduler.normalizeConfig({ ...config, mode: 'online' });
  GmailFlowOnlineScheduler.validateConfig(normalized);
  const saved = { ...normalized, verifiedAt: '' };
  await chrome.storage.local.set({ [ONLINE_SCHEDULER_CONFIG_KEY]: saved });
  return { ...saved, secretConfigured: Boolean(normalized.secret) };
}

async function requestOnlineScheduler(action, payload = {}, config = null) {
  return GmailFlowOnlineScheduler.request(config || await getOnlineSchedulerConfig(), action, payload);
}

function assertOnlineDeliveryPolicy(health) {
  if (Number(health?.deliveryPolicyVersion || 0) >= ONLINE_DELIVERY_POLICY_VERSION) return health;
  const error = new Error('온라인 예약 발송 스크립트가 이전 버전입니다. 설치 파일에 포함된 online-scheduler-setup의 Code.gs로 Apps Script를 갱신하고 웹 앱을 새 버전으로 다시 배포한 뒤 연결 테스트를 해주세요.');
  error.code = 'ONLINE_SCHEDULER_UPDATE_REQUIRED';
  throw error;
}

async function getCancelRequests() {
  const result = await chrome.storage.local.get(BATCH_CANCEL_REQUESTS_KEY);
  return Array.isArray(result[BATCH_CANCEL_REQUESTS_KEY]) ? result[BATCH_CANCEL_REQUESTS_KEY].map(String) : [];
}

function updateCancelRequests(mutator) {
  const result = cancelStorageTail.then(async () => {
    const requests = new Set(await getCancelRequests());
    await mutator(requests);
    await chrome.storage.local.set({ [BATCH_CANCEL_REQUESTS_KEY]: [...requests] });
    return requests;
  });
  cancelStorageTail = result.catch(() => {});
  return trackOperation(activeCancelStorageOperations, result);
}

function runCancelOperation(operation) {
  const result = cancelOperationTail.then(() => operation());
  cancelOperationTail = result.catch(() => {});
  return trackOperation(activeCancelOperations, result);
}

function getOAuthClientId() {
  return chrome.runtime.getManifest().oauth2?.client_id || '';
}

function assertOAuthConfigured() {
  const clientId = getOAuthClientId();
  if (!clientId || clientId.includes(OAUTH_PLACEHOLDER)) {
    const error = new Error('이 설치본에서 Google 로그인을 준비할 수 없습니다. 최신 설치본을 다시 설치해주세요.');
    error.code = 'OAUTH_NOT_CONFIGURED';
    throw error;
  }
}

async function getToken(interactive = false, scopes = [GMAIL_SCOPE]) {
  assertOAuthConfigured();
  try {
    const result = await chrome.identity.getAuthToken({ interactive, scopes });
    const token = typeof result === 'string' ? result : result?.token;
    if (!token) throw new Error('Gmail 인증 토큰을 받지 못했습니다.');
    return token;
  } catch (cause) {
    const error = new Error(cause?.message || 'Gmail 계정 연결이 필요합니다.');
    error.code = cause?.code || 'AUTH_REQUIRED';
    throw error;
  }
}

function accountMismatchError(expectedEmail, actualEmail) {
  const error = new Error(`이 작업은 ${expectedEmail} 계정으로 만든 작업입니다. 현재 연결된 ${actualEmail || '다른'} 계정에서는 실행할 수 없습니다.`);
  error.code = 'ACCOUNT_MISMATCH';
  return error;
}

async function gmailFetchWithToken(token, path, options = {}) {
  const { response, body: text } = await fetchAndReadWithTimeout(`https://gmail.googleapis.com/gmail/v1/users/me${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  }, {
    timeoutMs: API_TIMEOUT_MS,
    read: (targetResponse) => targetResponse.text()
  });
  if (response.status === 401) {
    await chrome.identity.removeCachedAuthToken({ token });
  }
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const error = new Error(data?.error?.message || `Gmail API 오류 (${response.status})`);
    error.status = response.status;
    error.code = response.status === 401 ? 'AUTH_REQUIRED' : 'GMAIL_API_ERROR';
    error.reasons = (data?.error?.errors || []).map((entry) => entry?.reason).filter(Boolean);
    error.reason = error.reasons[0] || '';
    error.retryAfterMs = GmailFlowMailDeliveryPolicy.parseRetryAfter(response.headers?.get?.('retry-after'));
    throw error;
  }
  return data;
}

async function verifiedGmailContext(expectedEmail = '') {
  const token = await getToken(false, [GMAIL_SCOPE]);
  const profile = await gmailFetchWithToken(token, '/profile');
  const actualEmail = normalizeEmail(profile?.emailAddress);
  if (!actualEmail) {
    const error = new Error('현재 Gmail 계정 정보를 확인하지 못했습니다. 계정을 다시 연결해주세요.');
    error.code = 'AUTH_REQUIRED';
    throw error;
  }
  const normalizedExpected = normalizeEmail(expectedEmail);
  if (normalizedExpected && normalizedExpected !== actualEmail) throw accountMismatchError(normalizedExpected, actualEmail);
  return {
    email: actualEmail,
    request: (path, options = {}) => gmailFetchWithToken(token, path, options)
  };
}

async function gmailFetch(path, options = {}) {
  const context = await verifiedGmailContext();
  return context.request(path, options);
}

async function driveFetchDetailedWithToken(token, path, options = {}) {
  const { response, body: data } = await fetchAndReadWithTimeout(`https://www.googleapis.com${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
  }, {
    timeoutMs: DRIVE_TIMEOUT_MS,
    read: async (targetResponse) => {
      const contentType = targetResponse.headers?.get?.('content-type') || '';
      return contentType.includes('application/json') ? targetResponse.json() : targetResponse.text();
    }
  });
  if (response.status === 401) {
    await chrome.identity.removeCachedAuthToken({ token });
  }
  if (!response.ok) {
    const message = data?.error?.message || `Google Drive API 오류 (${response.status})`;
    const error = new Error(response.status === 403 && /accessNotConfigured|has not been used|disabled/i.test(JSON.stringify(data))
      ? '이 설치본에서 Google Drive 연결을 준비할 수 없습니다. 최신 설치본을 다시 설치해주세요.'
      : message);
    error.status = response.status;
    error.code = response.status === 401 || response.status === 403 && /insufficient/i.test(JSON.stringify(data))
      ? 'DRIVE_AUTH_REQUIRED'
      : [404, 409, 412].includes(response.status) ? 'DRIVE_PRECONDITION_FAILED' : 'DRIVE_API_ERROR';
    throw error;
  }
  return { data, etag: response.headers?.get?.('etag') || '' };
}

async function verifiedDriveContext(expectedEmail, interactive = false) {
  const normalizedExpected = normalizeEmail(expectedEmail);
  if (!normalizedExpected) {
    const error = new Error('Google Drive 작업을 실행할 계정 정보를 확인하지 못했습니다. 계정을 다시 연결해주세요.');
    error.code = 'ACCOUNT_IDENTITY_REQUIRED';
    throw error;
  }
  const token = await getToken(interactive, [GMAIL_SCOPE, DRIVE_APPDATA_SCOPE]);
  const profile = await gmailFetchWithToken(token, '/profile');
  const actualEmail = normalizeEmail(profile?.emailAddress);
  if (!actualEmail) {
    const error = new Error('Google Drive 권한을 받은 계정 정보를 확인하지 못했습니다. 계정을 다시 연결해주세요.');
    error.code = 'AUTH_REQUIRED';
    throw error;
  }
  if (actualEmail !== normalizedExpected) throw accountMismatchError(normalizedExpected, actualEmail);
  return {
    email: actualEmail,
    requestDetailed: (path, options = {}) => driveFetchDetailedWithToken(token, path, options),
    request: async (path, options = {}) => (await driveFetchDetailedWithToken(token, path, options)).data
  };
}

function normalizeCloudFileIdentity(file) {
  if (!file?.id && !file?.fileId) return null;
  return {
    id: String(file.id || file.fileId),
    modifiedTime: String(file.modifiedTime || ''),
    version: String(file.version || ''),
    etag: String(file.etag || '')
  };
}

function cloudFileIdentityMatches(expectedFile, actualFile) {
  if (!expectedFile || typeof expectedFile !== 'object') return false;
  const expected = normalizeCloudFileIdentity(expectedFile);
  const actual = normalizeCloudFileIdentity(actualFile);
  if (expectedFile.exists === false || !expected) return !actual;
  if (!actual || expected.id !== actual.id) return false;
  if (expected.etag && (!actual.etag || expected.etag !== actual.etag)) return false;
  if (expected.version && (!actual.version || expected.version !== actual.version)) return false;
  if (expected.modifiedTime && expected.modifiedTime !== actual.modifiedTime) return false;
  return Boolean(expected.etag || expected.version || expected.modifiedTime);
}

function cloudSyncConflictError(message, expectedFile, actualFile) {
  const error = new Error(message || '다른 PC에서 Google Drive 데이터가 변경되었습니다. 최신 데이터를 다시 확인해주세요.');
  error.code = 'CLOUD_SYNC_CONFLICT';
  error.expectedFile = normalizeCloudFileIdentity(expectedFile);
  error.actualFile = normalizeCloudFileIdentity(actualFile);
  return error;
}

async function readCloudSyncFileIdentity(drive, fileId) {
  const fields = encodeURIComponent('id,name,modifiedTime,size,version');
  const result = await drive.requestDetailed(`/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}`);
  return normalizeCloudFileIdentity({ ...result.data, etag: result.etag });
}

async function findCloudSyncFile(drive) {
  const query = encodeURIComponent(`name='${CLOUD_SYNC_FILE}' and trashed=false`);
  const fields = encodeURIComponent('files(id,name,modifiedTime,size,version)');
  const result = await drive.request(`/drive/v3/files?spaces=appDataFolder&q=${query}&orderBy=modifiedTime%20desc&pageSize=10&fields=${fields}`);
  const candidates = Array.isArray(result.files) ? result.files : [];
  if (candidates.length > 1) throw cloudSyncConflictError('Google Drive에 동기화 파일이 여러 개 있어 자동으로 하나를 선택할 수 없습니다.', null, candidates[0]);
  const candidate = candidates[0];
  if (!candidate?.id) return null;
  try {
    return await readCloudSyncFileIdentity(drive, candidate.id);
  } catch (error) {
    if (error?.code === 'DRIVE_PRECONDITION_FAILED') throw cloudSyncConflictError('', candidate, null);
    throw error;
  }
}

async function downloadCloudSnapshot(drive) {
  const file = await findCloudSyncFile(drive);
  if (!file) return { file: null, snapshot: null };
  let snapshot;
  try {
    snapshot = await drive.request(`/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, file.etag ? { headers: { 'If-Match': file.etag } } : {});
  } catch (error) {
    if (error?.code === 'DRIVE_PRECONDITION_FAILED') throw cloudSyncConflictError('', file, await findCloudSyncFile(drive));
    throw error;
  }
  let verifiedFile;
  try {
    verifiedFile = await readCloudSyncFileIdentity(drive, file.id);
  } catch (error) {
    if (error?.code === 'DRIVE_PRECONDITION_FAILED') throw cloudSyncConflictError('', file, null);
    throw error;
  }
  if (!cloudFileIdentityMatches(file, verifiedFile)) throw cloudSyncConflictError('', file, verifiedFile);
  return { file: verifiedFile, snapshot: typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot };
}

async function verifyCloudSyncFile(drive, expectedFile) {
  const actualFile = await findCloudSyncFile(drive);
  if (!cloudFileIdentityMatches(expectedFile, actualFile)) throw cloudSyncConflictError('', expectedFile, actualFile);
  return { file: actualFile };
}

async function uploadCloudSnapshot(drive, snapshot, expectedFile) {
  const snapshotAccount = normalizeEmail(snapshot?.accountEmail);
  if (!snapshotAccount || snapshotAccount !== drive.email) {
    const error = new Error(snapshotAccount
      ? `Google Drive 동기화 데이터의 계정(${snapshot.accountEmail})이 현재 연결된 계정(${drive.email})과 다릅니다.`
      : 'Google Drive 동기화 데이터의 계정 정보를 확인할 수 없습니다.');
    error.code = 'ACCOUNT_MISMATCH';
    throw error;
  }
  const serialized = JSON.stringify(snapshot);
  if (new TextEncoder().encode(serialized).length > 10 * 1024 * 1024) throw new Error('동기화 데이터가 10MB를 초과했습니다. 명단 크기를 줄여주세요.');
  if (!expectedFile || typeof expectedFile !== 'object') {
    const error = new Error('마지막으로 확인한 Google Drive 파일 정보가 없어 안전하게 저장할 수 없습니다. 최신 데이터를 다시 불러와주세요.');
    error.code = 'CLOUD_SYNC_BASELINE_REQUIRED';
    throw error;
  }
  const existing = await findCloudSyncFile(drive);
  if (!cloudFileIdentityMatches(expectedFile, existing)) throw cloudSyncConflictError('', expectedFile, existing);
  if (existing) {
    if (!existing.etag) {
      const error = new Error('Google Drive 파일의 안전한 저장 조건(ETag)을 확인하지 못했습니다. 최신 데이터를 다시 불러와주세요.');
      error.code = 'CLOUD_SYNC_BASELINE_REQUIRED';
      throw error;
    }
    try {
      const result = await drive.requestDetailed(`/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=media&fields=id%2CmodifiedTime%2Cversion`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'If-Match': existing.etag },
        body: serialized
      });
      let file = normalizeCloudFileIdentity({ ...result.data, etag: result.etag });
      if (!file?.etag && !file?.version && !file?.modifiedTime) file = await readCloudSyncFileIdentity(drive, existing.id);
      return { file };
    } catch (error) {
      if (error?.code === 'DRIVE_PRECONDITION_FAILED') throw cloudSyncConflictError('', expectedFile, await findCloudSyncFile(drive));
      throw error;
    }
  }
  const boundary = `gmail-flow-${crypto.randomUUID()}`;
  const body = [
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: CLOUD_SYNC_FILE, parents: ['appDataFolder'] })}`,
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${serialized}`,
    `--${boundary}--`
  ].join('\r\n');
  const result = await drive.requestDetailed('/upload/drive/v3/files?uploadType=multipart&fields=id%2CmodifiedTime%2Cversion', {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body
  });
  const created = normalizeCloudFileIdentity({ ...result.data, etag: result.etag });
  const file = await findCloudSyncFile(drive);
  if (!file || created?.id && created.id !== file.id) throw cloudSyncConflictError('동기화 파일을 만드는 동안 다른 PC에서도 파일이 생성되었습니다.', { exists: false }, file);
  return { file };
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function utf8Base64(value) {
  return bytesToBase64(new TextEncoder().encode(String(value ?? '')));
}

function base64Url(value) {
  return utf8Base64(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function safeHeader(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeSubject(value) {
  const subject = safeHeader(value);
  return subject ? `=?UTF-8?B?${utf8Base64(subject)}?=` : '';
}

function foldBase64(value) {
  return String(value || '').match(/.{1,76}/g)?.join('\r\n') || '';
}

function normalizeAttachments(input) {
  const attachments = Array.isArray(input) ? input : [];
  if (attachments.length > MAX_ATTACHMENT_COUNT) throw new Error('첨부파일은 한 번에 100개 이하만 추가할 수 있습니다.');
  let totalBytes = 0;
  return attachments.map((attachment) => {
    const name = String(attachment?.name || '').trim();
    if (!name || name.length > 255 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('첨부파일 이름이 올바르지 않습니다.');
    const data = String(attachment?.data || '');
    if (data.length > Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 4 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('첨부파일 데이터가 올바르지 않거나 너무 큽니다.');
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    const decodedBytes = (data.length / 4) * 3 - padding;
    const declaredBytes = Number(attachment?.size);
    if (Number.isFinite(declaredBytes) && declaredBytes >= 0 && declaredBytes !== decodedBytes) throw new Error('첨부파일 크기 정보가 실제 데이터와 다릅니다. 파일을 다시 선택해주세요.');
    totalBytes += decodedBytes;
    if (totalBytes > MAX_ATTACHMENT_BYTES) throw new Error('첨부파일 전체 크기는 18MB 이하여야 합니다.');
    const requestedType = String(attachment?.type || '').trim();
    const type = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(requestedType) ? requestedType : 'application/octet-stream';
    return { id: String(attachment?.id || ''), name, type, size: decodedBytes, data };
  });
}

function prepareBatchAttachments(payload) {
  const attachments = normalizeAttachments(payload.attachments);
  const personal = payload.items.some((item) => item.recipientAttachments || item.recipientAttachmentRequired);
  if (!personal) return { attachments, items: payload.items, personal };
  const commonContent = new Set(attachments.map((file) => file.data));
  const addresses = new Set();
  const usedNames = new Set();
  let batchBytes = 0;
  const items = payload.items.map((item) => {
    const email = String(item.email || '').trim().toLowerCase();
    if (!GmailFlowCore.isValidEmail(email) || addresses.has(email) || !Array.isArray(item.recipientAttachments) || !item.recipientAttachments.length) {
      throw new Error('대상별 첨부는 중복 없는 이메일과 모든 대상의 확인된 파일이 필요합니다.');
    }
    addresses.add(email);
    const files = normalizeAttachments(item.recipientAttachments);
    normalizeAttachments([...attachments, ...files]);
    for (const file of files) {
      const key = file.name.normalize('NFC').toLowerCase();
      if (commonContent.has(file.data)) throw new Error('대상별 파일과 같은 파일이 공통 첨부에도 있습니다. 공통 첨부에서 제거해주세요.');
      if (!file.size || usedNames.has(key)) throw new Error('대상별 첨부 파일이 비어 있거나 중복됩니다.');
      usedNames.add(key);
      batchBytes += file.size;
    }
    if (usedNames.size > 1000 || batchBytes > 40 * 1024 * 1024) throw new Error('대상별 첨부는 한 작업에 1,000개, 총 40MB까지 추가할 수 있습니다.');
    return { ...item, recipientAttachments: files, recipientAttachmentRequired: true };
  });
  return { attachments, items, personal };
}

function attachmentsForRecipient(common, item) {
  if (item.recipientAttachmentRequired && !item.recipientAttachments?.length) throw new Error('대상별 첨부 파일을 찾을 수 없어 메일을 처리하지 않았습니다.');
  return item.recipientAttachments ? normalizeAttachments([...(common || []), ...item.recipientAttachments]) : (common || []);
}

function createRawMessage(item, attachments = []) {
  const headers = [];
  if (item.email) headers.push(`To: ${safeHeader(item.email)}`);
  headers.push(`Subject: ${encodeSubject(item.subject)}`);
  headers.push('MIME-Version: 1.0');
  if (item.bodyHtml) {
    const { html, images } = GmailFlowCore.splitInlineImages(item.bodyHtml, crypto.randomUUID());
    const plain = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', foldBase64(utf8Base64(item.body || ''))];
    const multipart = (type, parts) => {
      const boundary = `gmail-flow-${crypto.randomUUID()}`;
      return [`Content-Type: multipart/${type}; boundary="${boundary}"`, '', ...parts.flatMap((part) => [`--${boundary}`, ...part]), `--${boundary}--`];
    };
    const htmlPart = ['Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', foldBase64(utf8Base64(html))];
    const rich = images.length ? multipart('related', [htmlPart, ...images.map((image) => [`Content-Type: ${image.type}`, `Content-ID: <${image.id}>`, 'Content-Disposition: inline', 'Content-Transfer-Encoding: base64', '', foldBase64(image.data)])]) : htmlPart;
    const alternative = multipart('alternative', [plain, rich]);
    const parts = attachments.length ? multipart('mixed', [alternative, ...attachments.map((attachment) => [`Content-Type: ${safeHeader(attachment.type) || 'application/octet-stream'}`, `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(safeHeader(attachment.name))}`, 'Content-Transfer-Encoding: base64', '', foldBase64(attachment.data)])]) : alternative;
    return base64Url([...headers, ...parts].join('\r\n'));
  }
  if (!attachments.length) {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push('Content-Transfer-Encoding: base64');
    return base64Url(`${headers.join('\r\n')}\r\n\r\n${foldBase64(utf8Base64(item.body || ''))}`);
  }
  const boundary = `gmail-flow-${crypto.randomUUID()}`;
  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const parts = [
    `--${boundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${foldBase64(utf8Base64(item.body || ''))}`
  ];
  attachments.forEach((attachment) => {
    const encodedName = encodeURIComponent(safeHeader(attachment.name));
    parts.push(`--${boundary}\r\nContent-Type: ${safeHeader(attachment.type) || 'application/octet-stream'}; name*=UTF-8''${encodedName}\r\nContent-Disposition: attachment; filename*=UTF-8''${encodedName}\r\nContent-Transfer-Encoding: base64\r\n\r\n${foldBase64(attachment.data)}`);
  });
  parts.push(`--${boundary}--`);
  return base64Url(`${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`);
}

function renderTemplate(template, variables = {}) {
  return String(template || '').replace(/{{\s*([^{}]+?)\s*}}/g, (_match, name) => String(variables[String(name).trim()] ?? ''));
}

async function getOrCreateLabelId(name, cache, request = gmailFetch) {
  const normalized = String(name || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (cache.has(normalized)) return cache.get(normalized);
  const list = await request('/labels');
  const existing = (list.labels || []).find((label) => label.name === normalized);
  if (existing) {
    cache.set(normalized, existing.id);
    return existing.id;
  }
  const created = await request('/labels', {
    method: 'POST',
    body: JSON.stringify({ name: normalized, labelListVisibility: 'labelShow', messageListVisibility: 'show' })
  });
  cache.set(normalized, created.id);
  return created.id;
}

async function applyLabel(messageId, labelName, cache, request = gmailFetch) {
  if (!messageId || !labelName) return;
  const labelId = await getOrCreateLabelId(labelName, cache, request);
  if (!labelId) return;
  await request(`/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds: [labelId], removeLabelIds: [] })
  });
}

async function removeLabel(messageId, labelName, cache, request = gmailFetch) {
  if (!messageId || !labelName) return;
  const labelId = await getOrCreateLabelId(labelName, cache, request);
  if (!labelId) return;
  await request(`/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds: [], removeLabelIds: [labelId] })
  });
}

async function createDraft(item, labelNames, labelCache, attachments, request = gmailFetch) {
  const draft = await request('/drafts', {
    method: 'POST',
    body: JSON.stringify({ message: { raw: createRawMessage(item, attachments) } })
  });
  for (const labelName of labelNames.filter(Boolean)) await applyLabel(draft.message?.id, labelName, labelCache, request);
  return {
    draftId: draft.id,
    messageId: draft.message?.id || '',
    threadId: draft.message?.threadId || '',
    externalDraftState: 'synced',
    externalDraftCheckedAt: nowIso()
  };
}

async function updateDraftBatch(batchId, payload = {}) {
  const batches = await getBatches();
  const batch = batches.find((entry) => entry.id === batchId);
  if (!batch) throw new Error('수정할 작업 기록을 찾을 수 없습니다.');
  if (batch.method !== '임시 저장') throw new Error('임시 저장으로 만든 메일만 일괄 수정할 수 있습니다.');
  if (batch.currentItemId) throw new Error('현재 처리 중인 작업은 완료된 후 수정해주세요.');

  const subjectTemplate = String(payload.subjectTemplate || '');
  const bodyTemplate = String(payload.bodyTemplate || '');
  const bodyHtmlTemplate = String(payload.bodyHtmlTemplate || '');
  const postscriptTemplate = String(payload.postscriptTemplate || '');
  const attachments = normalizeAttachments(payload.attachments);
  const oldAttachments = Array.isArray(batch.attachments) ? batch.attachments : [];
  const candidates = batch.items.filter((item) => item.draftId);
  if (!candidates.length) throw new Error('수정할 수 있는 Gmail 초안이 없습니다.');
  const commonContent = new Set(attachments.map((file) => file.data));
  if (candidates.some((item) => item.recipientAttachments?.some((file) => commonContent.has(file.data)))) {
    throw new Error('대상별 파일과 같은 파일을 공통 첨부에 넣을 수 없습니다.');
  }

  const account = await verifiedGmailContext(batch.senderEmail);
  if (!batch.senderEmail) batch.senderEmail = account.email;

  batch.draftEdit = {
    status: 'processing', total: candidates.length, processed: 0,
    updated: 0, skipped: 0, failed: 0, startedAt: nowIso(), completedAt: ''
  };
  await saveBatches(batches);
  const labelCache = new Map();

  for (const item of candidates) {
    const nextItem = {
      ...item,
      bodyHtml: GmailFlowCore.renderRichMail(bodyHtmlTemplate, item.variables || {}, postscriptTemplate),
      subject: renderTemplate(subjectTemplate, item.variables),
      body: [renderTemplate(bodyTemplate, item.variables).trim(), renderTemplate(postscriptTemplate, item.variables).trim()].filter(Boolean).join('\n\n')
    };
    try {
      const draft = await account.request(`/drafts/${encodeURIComponent(item.draftId)}`, {
        method: 'PUT',
        body: JSON.stringify({ message: { raw: createRawMessage(nextItem, attachmentsForRecipient(attachments, item)) } })
      });
      item.subject = nextItem.subject;
      item.body = nextItem.body;
      item.bodyHtml = nextItem.bodyHtml;
      item.messageId = draft.message?.id || item.messageId || '';
      item.threadId = draft.message?.threadId || item.threadId || '';
      item.externalDraftState = 'synced';
      item.externalDraftCheckedAt = nowIso();
      item.attachments = attachments;
      item.error = '';
      item.draftEditError = '';
      item.updatedAt = nowIso();
      if (batch.label && item.messageId) {
        try { await applyLabel(item.messageId, batch.label, labelCache, account.request); } catch (_) {}
      }
      batch.draftEdit.updated += 1;
    } catch (error) {
      item.attachments ??= oldAttachments;
      item.draftEditError = error?.status === 404
        ? 'Gmail에서 이미 전송되었거나 삭제된 초안입니다.'
        : (error?.message || '초안을 수정하지 못했습니다.');
      if (error?.status === 404) batch.draftEdit.skipped += 1;
      else batch.draftEdit.failed += 1;
      if (error?.code === 'AUTH_REQUIRED' || error?.code === 'ACCOUNT_MISMATCH') {
        batch.draftEdit.status = 'waiting-auth';
        batch.draftEdit.processed += 1;
        await saveBatches(batches);
        throw error;
      }
    }
    batch.draftEdit.processed += 1;
    await saveBatches(batches);
  }

  batch.subjectTemplate = subjectTemplate;
  batch.bodyTemplate = bodyTemplate;
  batch.bodyHtmlTemplate = bodyHtmlTemplate;
  batch.postscriptTemplate = postscriptTemplate;
  batch.attachments = attachments;
  batch.updatedAt = nowIso();
  batch.draftEdit.status = 'completed';
  batch.draftEdit.completedAt = batch.updatedAt;
  await saveBatches(batches);
  return { batchId, ...batch.draftEdit };
}

async function checkDraftBatchStatus(batchId) {
  const batches = await getBatches();
  const batch = batches.find((entry) => entry.id === batchId);
  if (!batch) throw new Error('확인할 작업 기록을 찾을 수 없습니다.');
  if (batch.method !== '임시 저장') throw new Error('임시메일 작업만 Gmail 상태를 확인할 수 있습니다.');

  const account = await verifiedGmailContext(batch.senderEmail);
  if (!batch.senderEmail) batch.senderEmail = account.email;

  const draftIndex = new Map();
  let pageToken = '';
  do {
    const query = new URLSearchParams({ maxResults: '500' });
    if (pageToken) query.set('pageToken', pageToken);
    const page = await account.request(`/drafts?${query.toString()}`);
    (page.drafts || []).forEach((draft) => draftIndex.set(draft.id, draft));
    pageToken = page.nextPageToken || '';
  } while (pageToken);

  const checkedAt = nowIso();
  const result = { synced: 0, modified: 0, missing: 0, total: 0, checkedAt };
  batch.items.forEach((item) => {
    if (!item.draftId) return;
    result.total += 1;
    const current = draftIndex.get(item.draftId);
    if (!current) item.externalDraftState = 'missing';
    else if (item.messageId && current.message?.id && current.message.id !== item.messageId) item.externalDraftState = 'modified';
    else item.externalDraftState = 'synced';
    item.externalDraftCheckedAt = checkedAt;
    result[item.externalDraftState] += 1;
  });
  batch.draftStatusCheckedAt = checkedAt;
  batch.draftStatusSummary = result;
  await saveBatches(batches);
  return { batchId, ...result };
}

async function sendMessage(item, attachments, request = gmailFetch) {
  const message = await request('/messages/send', {
    method: 'POST',
    body: JSON.stringify({ raw: createRawMessage(item, attachments) })
  });
  return { messageId: message.id || '', threadId: message.threadId || '' };
}

async function sendDraft(item, request = gmailFetch) {
  const message = await request('/drafts/send', {
    method: 'POST',
    body: JSON.stringify({ id: item.draftId })
  });
  return { messageId: message.id || '', threadId: message.threadId || '' };
}

async function verifySentRecord(item, request = gmailFetch) {
  if (!item.messageId) {
    const error = new Error('Gmail 발송 결과의 메시지 ID가 없어 보낸편지함 기록을 확인할 수 없습니다.');
    error.code = 'SENT_RECORD_ID_MISSING';
    throw error;
  }
  const message = await request(`/messages/${encodeURIComponent(item.messageId)}?format=metadata&fields=id,threadId,labelIds,internalDate`);
  if (!Array.isArray(message?.labelIds) || !message.labelIds.includes('SENT')) {
    const error = new Error('Gmail 보낸편지함에서 아직 해당 메일을 확인하지 못했습니다.');
    error.code = 'SENT_RECORD_NOT_FOUND';
    throw error;
  }
  return {
    messageId: message.id || item.messageId,
    threadId: message.threadId || item.threadId || '',
    sentRecordState: 'confirmed',
    sentRecordCheckedAt: nowIso(),
    sentRecordInternalDate: message.internalDate || ''
  };
}

function isDeliveryStep(batch, item) {
  return batch.method === '즉시 발송' && item.status === 'queued'
    || batch.method === '예약 발송' && item.status === 'scheduled';
}

function canProcess(batch, item, now) {
  if (isTerminal(item.status) || item.status === 'waiting-auth') return false;
  if (item.nextAttemptAt && new Date(item.nextAttemptAt).getTime() > now) return false;
  if (item.status === 'verifying') return true;
  if (isDeliveryStep(batch, item) && batch.nextSendAt && new Date(batch.nextSendAt).getTime() > now) return false;
  if (item.status === 'scheduled') return new Date(item.scheduledAt).getTime() <= now;
  return item.status === 'queued';
}

async function processItem(batch, item, labelCache, request) {
  const previousStatus = item.status;
  const deliveryStep = isDeliveryStep(batch, item);
  try {
    if (previousStatus === 'verifying') {
      Object.assign(item, await verifySentRecord(item, request));
      item.status = 'completed';
    } else if (batch.method === '임시 저장') {
      Object.assign(item, await createDraft(item, [batch.label], labelCache, attachmentsForRecipient(batch.attachments, item), request));
      item.status = 'completed';
    } else if (batch.method === '즉시 발송') {
      Object.assign(item, await sendMessage(item, attachmentsForRecipient(batch.attachments, item), request));
      item.status = 'verifying';
      item.sentRecordState = 'checking';
      item.verificationAttempts = 0;
      item.nextAttemptAt = new Date(Date.now() + 2_000).toISOString();
      try {
        Object.assign(item, await verifySentRecord(item, request));
        item.status = 'completed';
      } catch (verificationError) {
        item.error = verificationError?.message || 'Gmail 보낸편지함 기록을 확인하고 있습니다.';
      }
    } else if (previousStatus === 'queued') {
      Object.assign(item, await createDraft(item, [batch.label, batch.scheduleLabel], labelCache, attachmentsForRecipient(batch.attachments, item), request));
      item.status = 'scheduled';
    } else if (previousStatus === 'scheduled') {
      Object.assign(item, await sendDraft(item, request));
      await removeLabel(item.messageId, batch.scheduleLabel, labelCache, request);
      item.status = 'verifying';
      item.sentRecordState = 'checking';
      item.verificationAttempts = 0;
      item.nextAttemptAt = new Date(Date.now() + 2_000).toISOString();
      try {
        Object.assign(item, await verifySentRecord(item, request));
        item.status = 'completed';
      } catch (verificationError) {
        item.error = verificationError?.message || 'Gmail 보낸편지함 기록을 확인하고 있습니다.';
      }
    }
    if (item.status === 'completed') {
      item.error = '';
      item.nextAttemptAt = '';
    } else if (item.status !== 'verifying') item.error = '';
    item.updatedAt = nowIso();
    return { sent: deliveryStep };
  } catch (error) {
    item.error = error?.message || '알 수 없는 오류';
    item.updatedAt = nowIso();
    if (previousStatus === 'verifying') {
      item.verificationAttempts = Number(item.verificationAttempts || 0) + 1;
      if (item.verificationAttempts >= 10) {
        item.status = 'unconfirmed';
        item.sentRecordState = 'unconfirmed';
        item.nextAttemptAt = '';
        item.error = 'Gmail API 발송 응답은 받았지만 보낸편지함 기록을 끝내 확인하지 못했습니다. 중복 발송 방지를 위해 실패 대상 재전송에는 포함하지 않습니다.';
      } else {
        item.status = 'verifying';
        item.sentRecordState = 'checking';
        item.nextAttemptAt = new Date(Date.now() + Math.min(60_000, 2_000 * (2 ** Math.min(5, item.verificationAttempts - 1)))).toISOString();
      }
      return { verifying: true };
    }
    if (error?.code === 'AUTH_REQUIRED' || error?.code === 'OAUTH_NOT_CONFIGURED' || error?.code === 'ACCOUNT_MISMATCH') {
      item.status = 'waiting-auth';
      return { auth: true };
    }
    item.attempts = Number(item.attempts || 0) + 1;
    const failure = GmailFlowMailDeliveryPolicy.classify(error);
    if (failure.network || failure.server) item.deliveryUncertain = true;
    if (!failure.retryable || item.attempts >= MAX_ATTEMPTS) {
      item.status = item.deliveryUncertain ? 'unconfirmed' : 'failed';
      if (item.deliveryUncertain) {
        item.sentRecordState = 'unconfirmed';
        item.error = '네트워크 또는 Gmail 서버 응답이 불완전해 실제 발송 여부를 확정할 수 없습니다. 중복 방지를 위해 미발송 확인 대상 재전송에는 포함하지 않습니다.';
      }
      if (item.status === 'failed' && batch.method === '예약 발송' && item.messageId) {
        try {
          await removeLabel(item.messageId, batch.scheduleLabel, labelCache, request);
          await applyLabel(item.messageId, '예약발송 실패', labelCache, request);
        } catch (_) {}
      }
    }
    else {
      item.status = previousStatus;
      item.nextAttemptAt = new Date(Date.now() + GmailFlowMailDeliveryPolicy.retryDelayMs(error, item.attempts)).toISOString();
    }
    return { retryAt: item.nextAttemptAt || '', rateLimited: failure.rateLimited, retryable: failure.retryable };
  }
}

function deferSenderBatches(batches, senderEmail, nextSendAt) {
  const normalized = normalizeEmail(senderEmail);
  if (!normalized || !nextSendAt) return;
  batches.forEach((batch) => {
    if (normalizeEmail(batch.senderEmail) === normalized && batch.items.some((item) => !isTerminal(item.status))) batch.nextSendAt = nextSendAt;
  });
}

function updateBatchSummary(batch) {
  const completed = batch.items.filter((item) => item.status === 'completed').length;
  const failed = batch.items.filter((item) => item.status === 'failed').length;
  const unconfirmed = batch.items.filter((item) => item.status === 'unconfirmed').length;
  const canceled = batch.items.filter((item) => item.status === 'canceled').length;
  const waitingAuth = batch.items.some((item) => item.status === 'waiting-auth');
  batch.completed = completed;
  batch.failed = failed;
  batch.unconfirmed = unconfirmed;
  batch.updatedAt = nowIso();
  if (completed === batch.items.length) batch.status = 'completed';
  else if (completed + failed + unconfirmed + canceled === batch.items.length) batch.status = failed ? 'failed' : unconfirmed ? 'unconfirmed' : 'canceled';
  else if (waitingAuth) batch.status = 'waiting-auth';
  else if (batch.items.some((item) => item.status === 'verifying')) batch.status = 'verifying';
  else if (batch.items.some((item) => item.status === 'scheduled')) batch.status = 'scheduled';
  else batch.status = 'processing';
}

async function scheduleNextRun(batches) {
  await chrome.alarms.clear(QUEUE_ALARM);
  if (queuePausedForQuit) return;
  const times = [];
  batches.filter((batch) => batch.schedulerMode !== 'online').forEach((batch) => batch.items.forEach((item) => {
    const pacedAt = isDeliveryStep(batch, item) && batch.nextSendAt ? new Date(batch.nextSendAt).getTime() : 0;
    if (item.status === 'queued') times.push(Math.max(item.nextAttemptAt ? new Date(item.nextAttemptAt).getTime() : Date.now() + 1000, pacedAt));
    if (item.status === 'scheduled') times.push(Math.max(new Date(item.scheduledAt).getTime(), item.nextAttemptAt ? new Date(item.nextAttemptAt).getTime() : 0, pacedAt));
    if (item.status === 'verifying') times.push(item.nextAttemptAt ? new Date(item.nextAttemptAt).getTime() : Date.now() + 2_000);
  }));
  const next = times.filter(Number.isFinite).sort((a, b) => a - b)[0];
  if (next) await chrome.alarms.create(QUEUE_ALARM, { when: Math.max(next, Date.now() + 1000) });
}

function markBatchWaitingForAccount(batch, error) {
  batch.items.forEach((item) => {
    if (isTerminal(item.status)) return;
    item.resumeStatus = item.status;
    item.status = 'waiting-auth';
    item.error = error?.message || '이 작업을 만든 Gmail 계정을 다시 연결해주세요.';
    item.updatedAt = nowIso();
  });
  batch.currentItemId = '';
  updateBatchSummary(batch);
}

async function acknowledgeBatchCancellation(batchId) {
  cancelRequestedBatches.delete(batchId);
  await updateCancelRequests((requests) => requests.delete(batchId));
}

async function cancelBatchInPlace(batch, request = null) {
  let gmailRequest = request;
  if (!gmailRequest && batch.items.some((item) => !isTerminal(item.status) && item.draftId)) {
    try { gmailRequest = (await verifiedGmailContext(batch.senderEmail)).request; } catch (_) {}
  }
  for (const item of batch.items) {
    if (isTerminal(item.status)) continue;
    if (item.status === 'verifying') continue;
    if (item.draftId && gmailRequest) {
      try { await gmailRequest(`/drafts/${encodeURIComponent(item.draftId)}`, { method: 'DELETE' }); } catch (_) {}
    }
    item.status = 'canceled';
    item.error = '';
    item.updatedAt = nowIso();
  }
  batch.currentItemId = '';
  updateBatchSummary(batch);
}

async function processQueueExclusive() {
  queueRunning = true;
  try {
    const batches = await getBatches();
    (await getCancelRequests()).forEach((batchId) => cancelRequestedBatches.add(batchId));
    const labelCache = new Map();
    let processed = 0;
    const now = Date.now();
    for (const batch of batches) {
      if (batch.schedulerMode === 'online') continue;
      if (cancelRequestedBatches.has(batch.id)) {
        await cancelBatchInPlace(batch);
        await saveBatches(batches);
        await acknowledgeBatchCancellation(batch.id);
        continue;
      }
      if (batch.items.every((item) => isTerminal(item.status))) continue;
      let account;
      try {
        account = await verifiedGmailContext(batch.senderEmail);
        if (!batch.senderEmail) batch.senderEmail = account.email;
      } catch (error) {
        if (batch.items.some((item) => !isTerminal(item.status))) {
          markBatchWaitingForAccount(batch, error);
          await saveBatches(batches);
        }
        continue;
      }
      for (const item of batch.items) {
        if (processed >= BATCH_SIZE) break;
        if (cancelRequestedBatches.has(batch.id)) {
          await cancelBatchInPlace(batch, account.request);
          await saveBatches(batches);
          await acknowledgeBatchCancellation(batch.id);
          break;
        }
        if (!canProcess(batch, item, now)) continue;
        const statusBeforeProcessing = item.status;
        batch.currentItemId = item.id;
        batch.status = 'processing';
        batch.updatedAt = nowIso();
        await saveBatches(batches);
        const outcome = await processItem(batch, item, labelCache, account.request);
        if (outcome?.sent) {
          const sendIntervalMs = GmailFlowMailDeliveryPolicy.normalizeSendIntervalMs(batch.sendIntervalMs);
          deferSenderBatches(batches, batch.senderEmail, new Date(Date.now() + sendIntervalMs).toISOString());
        }
        else if (outcome?.rateLimited && outcome.retryAt) deferSenderBatches(batches, batch.senderEmail, outcome.retryAt);
        processed += 1;
        if (cancelRequestedBatches.has(batch.id)) {
          const createdUnsentDraft = item.draftId && (batch.method === '임시 저장' || (batch.method === '예약 발송' && statusBeforeProcessing === 'queued'));
          if (createdUnsentDraft) {
            try { await account.request(`/drafts/${encodeURIComponent(item.draftId)}`, { method: 'DELETE' }); } catch (_) {}
            item.status = 'canceled';
            item.error = '';
          }
          batch.items.forEach((pendingItem) => {
            if (!isTerminal(pendingItem.status) && pendingItem.id !== item.id) pendingItem.status = 'canceled';
          });
          await acknowledgeBatchCancellation(batch.id);
        }
        batch.currentItemId = '';
        updateBatchSummary(batch);
        await saveBatches(batches);
      }
      updateBatchSummary(batch);
      if (processed >= BATCH_SIZE) break;
    }
    await saveBatches(batches);
    const knownBatchIds = new Set(batches.map((batch) => batch.id));
    for (const batchId of [...cancelRequestedBatches]) if (!knownBatchIds.has(batchId)) await acknowledgeBatchCancellation(batchId);
    await scheduleNextRun(batches);
    return { processed };
  } finally {
    queueRunning = false;
  }
}

function processQueue() {
  if (queuePausedForQuit) return Promise.resolve({ paused: true });
  if (queueRunPromise) return queueRunPromise;
  const operation = runMailBatchOperation(() => runAccountOperation(processQueueExclusive));
  queueRunPromise = operation;
  const clear = () => { if (queueRunPromise === operation) queueRunPromise = null; };
  operation.then(clear, clear);
  return operation;
}

async function prepareMailQueueForQuit() {
  queuePausedForQuit = true;
  await chrome.alarms.clear(QUEUE_ALARM);
  await waitForMailBatchOperations();
  return { idle: true, paused: true };
}

async function resumeMailQueueAfterQuitCanceled() {
  queuePausedForQuit = false;
  const batches = await getBatches();
  if ((await getCancelRequests()).length || batches.some((batch) => batch.items.some((item) => item.status === 'queued' || item.status === 'scheduled' || item.status === 'verifying'))) return processQueue();
  await scheduleNextRun(batches);
  return { resumed: true };
}

async function enqueueLocalBatch(payload) {
  const { attachments, items } = prepareBatchAttachments(payload);
  const batchId = await runMailBatchOperation(() => runAccountOperation(async () => {
    const account = await verifiedGmailContext(payload.senderEmail);
    const batches = await getBatches();
    const createdAt = nowIso();
    const batch = {
      id: crypto.randomUUID(),
      name: String(payload.name || payload.label || payload.subject || payload.method || '메일 작업').trim(),
      method: payload.method,
      senderEmail: account.email,
      sendIntervalMs: GmailFlowMailDeliveryPolicy.normalizeSendIntervalMs(payload.sendIntervalMs),
      attachments,
      subjectTemplate: String(payload.subjectTemplate ?? payload.subject ?? ''),
      bodyTemplate: String(payload.bodyTemplate ?? ''),
      bodyHtmlTemplate: String(payload.bodyHtmlTemplate ?? ''),
      postscriptTemplate: String(payload.postscriptTemplate ?? ''),
      label: payload.method === '즉시 발송' ? '' : String(payload.label || '').trim(),
      scheduleLabel: payload.method === '예약 발송' && payload.scheduledAt
        ? `예약_${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(payload.scheduledAt)).replace(' ', '_').replace(':', '시')}분`
        : '',
      scheduledAt: payload.scheduledAt || '',
      status: 'queued',
      total: payload.items.length,
      completed: 0,
      failed: 0,
      createdAt,
      updatedAt: createdAt,
      items: items.map((item, index) => ({
        ...item,
        id: `${crypto.randomUUID()}-${index + 1}`,
        status: 'queued',
        attempts: 0,
        error: '',
        draftId: '',
        messageId: '',
        threadId: '',
        scheduledAt: payload.scheduledAt || '',
        createdAt,
        updatedAt: createdAt
      }))
    };
    batches.unshift(batch);
    await saveBatches(batches);
    return batch.id;
  }));
  await processQueue();
  return runMailBatchOperation(async () => {
    const updated = (await getBatches()).find((item) => item.id === batchId);
    if (!updated) throw new Error('등록한 메일 작업을 다시 찾지 못했습니다.');
    return updated;
  });
}

function mergeOnlineBatch(localBatch, remoteBatch) {
  const localItems = new Map((localBatch?.items || []).map((item) => [item.id, item]));
  return {
    ...localBatch,
    ...remoteBatch,
    schedulerMode: 'online',
    onlineJobId: remoteBatch.onlineJobId || remoteBatch.id || localBatch?.onlineJobId || localBatch?.id,
    attachments: localBatch?.attachments || [],
    items: (remoteBatch.items || []).map((item) => {
      const previous = localItems.get(item.id);
      return previous?.email === item.email && previous?.recipientAttachments?.length
        ? { ...item, recipientAttachmentRequired: true, recipientAttachments: previous.recipientAttachments }
        : item;
    }),
    subjectTemplate: localBatch?.subjectTemplate || '',
    bodyTemplate: localBatch?.bodyTemplate || '',
    bodyHtmlTemplate: localBatch?.bodyHtmlTemplate || '',
    postscriptTemplate: localBatch?.postscriptTemplate || ''
  };
}

async function enqueueOnlineBatch(payload) {
  if (payload.items.length > 100) throw new Error('온라인 예약은 한 번에 최대 100명입니다. 명단을 100명 이하씩 나누어 등록해주세요.');
  const prepared = prepareBatchAttachments(payload);
  const account = await verifiedGmailContext(payload.senderEmail);
  const config = await getOnlineSchedulerConfig();
  GmailFlowOnlineScheduler.validateConfig(config);
  if (!config.verifiedAt) throw new Error('설정에서 온라인 예약 발송 연결 테스트를 먼저 완료해주세요.');
  const health = assertOnlineDeliveryPolicy(await requestOnlineScheduler('health', {}, config));
  if (prepared.personal && health.recipientAttachmentVersion !== 1) throw new Error('대상별 첨부로 예약하려면 최신 Apps Script로 갱신해야 합니다. 예약 초안은 생성하지 않았습니다.');
  const rich = payload.items.some((item) => item.bodyHtml);
  if (rich && health.richBodyVersion !== 1) throw new Error('서식 예약 발송을 지원하는 Apps Script로 갱신하고 연결 테스트를 다시 실행해주세요.');
  const inlineImages = new Map();
  const items = rich ? prepared.items.map((item) => {
    const { html, images } = GmailFlowCore.splitInlineImages(item.bodyHtml);
    let bodyHtml = html;
    for (const image of images) {
      const key = `${image.type}:${image.data}`;
      if (!inlineImages.has(key)) inlineImages.set(key, { ...image, id: `inline${inlineImages.size + 1}` });
      bodyHtml = bodyHtml.replace(`src="cid:${image.id}"`, `src="cid:${inlineImages.get(key).id}"`);
    }
    return { ...item, bodyHtml };
  }) : prepared.items;
  const { attachments } = prepared;
  const createdAt = nowIso();
  const jobId = crypto.randomUUID();
  const remoteBatch = await requestOnlineScheduler('enqueue', {
    job: {
      id: jobId,
      name: String(payload.name || payload.label || payload.subject || '예약 발송').trim(),
      senderEmail: account.email,
      scheduledAt: payload.scheduledAt,
      sendIntervalMs: GmailFlowMailDeliveryPolicy.normalizeSendIntervalMs(payload.sendIntervalMs),
      attachments,
      items,
      ...(rich ? { inlineImages: [...inlineImages.values()] } : {})
    }
  }, config);
  const localDetails = {
    id: jobId,
    name: String(payload.name || payload.label || payload.subject || '예약 발송').trim(),
    method: '예약 발송',
    senderEmail: account.email,
    sendIntervalMs: GmailFlowMailDeliveryPolicy.normalizeSendIntervalMs(payload.sendIntervalMs),
    scheduledAt: payload.scheduledAt,
    createdAt,
    updatedAt: createdAt,
    attachments,
    ...(prepared.personal ? { items: prepared.items } : {}),
    subjectTemplate: String(payload.subjectTemplate ?? payload.subject ?? ''),
    bodyTemplate: String(payload.bodyTemplate ?? ''),
    bodyHtmlTemplate: String(payload.bodyHtmlTemplate ?? ''),
    postscriptTemplate: String(payload.postscriptTemplate ?? '')
  };
  const batch = mergeOnlineBatch(localDetails, remoteBatch);
  const batches = await getBatches();
  batches.unshift(batch);
  await saveBatches(batches);
  return batch;
}

async function enqueueBatch(payload) {
  if (payload.method === '예약 발송') return enqueueOnlineBatch(payload);
  return enqueueLocalBatch(payload);
}

async function syncOnlineBatches() {
  const batches = await getBatches();
  const online = batches.filter((batch) => batch.schedulerMode === 'online' && !isTerminal(batch.status));
  if (!online.length) return { synced: 0, batches };
  const result = await requestOnlineScheduler('status', { jobIds: online.map((batch) => batch.onlineJobId || batch.id) });
  const remoteById = new Map((result?.jobs || []).map((batch) => [String(batch.onlineJobId || batch.id), batch]));
  let synced = 0;
  const merged = batches.map((batch) => {
    if (batch.schedulerMode !== 'online') return batch;
    const remote = remoteById.get(String(batch.onlineJobId || batch.id));
    if (!remote) return batch;
    synced += 1;
    return mergeOnlineBatch(batch, remote);
  });
  await saveBatches(merged);
  return { synced, checkedAt: result?.checkedAt || nowIso(), batches: merged };
}

async function cancelOnlineBatch(batch) {
  const remote = await requestOnlineScheduler('cancel', { jobId: batch.onlineJobId || batch.id });
  const batches = await getBatches();
  const index = batches.findIndex((item) => item.id === batch.id);
  if (index >= 0) batches[index] = mergeOnlineBatch(batches[index], remote);
  await saveBatches(batches);
  return index >= 0 ? batches[index] : remote;
}

async function resumeWaitingAuth() {
  await runMailBatchOperation(() => runAccountOperation(async () => {
    const account = await verifiedGmailContext();
    const batches = await getBatches();
    batches.forEach((batch) => {
      if (!batch.senderEmail) batch.senderEmail = account.email;
      const matches = normalizeEmail(batch.senderEmail) === account.email;
      batch.items.forEach((item) => {
        if (item.status !== 'waiting-auth') return;
        if (!matches) {
          item.error = accountMismatchError(normalizeEmail(batch.senderEmail), account.email).message;
          return;
        }
        item.status = item.resumeStatus || (item.draftId && batch.method === '예약 발송' ? 'scheduled' : 'queued');
        item.resumeStatus = '';
        item.error = '';
      });
      updateBatchSummary(batch);
    });
    await saveBatches(batches);
  }));
  return processQueue();
}

async function requestBatchCancellation(batchId) {
  const batches = await getBatches();
  const batch = batches.find((item) => item.id === batchId);
  if (!batch) throw new Error('작업을 찾을 수 없습니다.');
  if (batch.items.every((item) => isTerminal(item.status))) return batch;
  if (batch.schedulerMode === 'online') return cancelOnlineBatch(batch);
  cancelRequestedBatches.add(batchId);
  await updateCancelRequests((requests) => requests.add(batchId));
  await chrome.alarms.create(QUEUE_ALARM, { when: Date.now() + 1000 });
  return { ...batch, status: 'canceling' };
}

async function deleteBatch(batchId) {
  const batches = await getBatches();
  const batch = batches.find((item) => item.id === batchId);
  if (!batch) return;
  if (!batch.items.every((item) => isTerminal(item.status))) throw new Error('진행 중인 작업은 먼저 취소해야 합니다.');
  await saveBatches(batches.filter((item) => item.id !== batchId));
}

async function connectionStatus() {
  const configured = !getOAuthClientId().includes(OAUTH_PLACEHOLDER);
  if (!configured) return { configured: false, connected: false, email: '', rememberedEmail: '' };
  try {
    const account = await verifiedGmailContext();
    return { configured: true, connected: true, email: account.email, rememberedEmail: account.email };
  } catch (error) {
    let rememberedEmail = '';
    try {
      const profile = await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' });
      rememberedEmail = profile?.email || '';
    } catch (_) {}
    return { configured: true, connected: false, email: '', rememberedEmail, error: error.message, errorCode: error.code || 'AUTH_REQUIRED' };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (queuePausedForQuit && MAIL_MUTATION_MESSAGES.has(message.type)) throw mailQueueShutdownError();
    if (message.type === 'connection-status') return connectionStatus();
    if (message.type === 'online-scheduler-config-get') {
      const config = await getOnlineSchedulerConfig();
      return { ...config, secretConfigured: Boolean(config.secret) };
    }
    if (message.type === 'online-scheduler-config-save') return saveOnlineSchedulerConfig(message.config || {});
    if (message.type === 'online-scheduler-test') {
      const config = message.config ? GmailFlowOnlineScheduler.normalizeConfig({ ...message.config, mode: 'online' }) : await getOnlineSchedulerConfig();
      GmailFlowOnlineScheduler.validateConfig(config);
      const health = await requestOnlineScheduler('health', {}, config);
      assertOnlineDeliveryPolicy(health);
      const account = await verifiedGmailContext();
      if (health.senderEmail && normalizeEmail(health.senderEmail) !== account.email) throw accountMismatchError(account.email, normalizeEmail(health.senderEmail));
      const verifiedAt = nowIso();
      await chrome.storage.local.set({ [ONLINE_SCHEDULER_CONFIG_KEY]: { ...config, verifiedAt } });
      return { ...health, verifiedAt };
    }
    if (message.type === 'sync-online-mail-batches') return syncOnlineBatches();
    if (message.type === 'authorize-drive-sync') {
      const drive = await verifiedDriveContext(message.expectedAccount, true);
      return { authorized: true, email: drive.email };
    }
    if (message.type === 'cloud-sync-download') return downloadCloudSnapshot(await verifiedDriveContext(message.expectedAccount));
    if (message.type === 'cloud-sync-verify') return verifyCloudSyncFile(await verifiedDriveContext(message.expectedAccount), message.expectedFile);
    if (message.type === 'cloud-sync-upload') return uploadCloudSnapshot(await verifiedDriveContext(message.expectedAccount), message.snapshot, message.expectedFile);
    if (message.type === 'process-queue') return processQueue();
    if (message.type === 'flush-mail-queue') return waitForMailBatchOperations();
    if (message.type === 'prepare-mail-queue-for-quit') return prepareMailQueueForQuit();
    if (message.type === 'resume-mail-queue-after-quit-canceled') return resumeMailQueueAfterQuitCanceled();
    if (message.type === 'resume-after-auth') return resumeWaitingAuth();
    if (message.type === 'enqueue-mail-batch') return enqueueBatch(message.payload);
    if (message.type === 'update-draft-batch') return runMailBatchOperation(() => runAccountOperation(() => updateDraftBatch(message.batchId, message.payload)));
    if (message.type === 'check-draft-batch-status') return runMailBatchOperation(() => runAccountOperation(() => checkDraftBatchStatus(message.batchId)));
    if (message.type === 'cancel-mail-batch') return runCancelOperation(() => requestBatchCancellation(message.batchId));
    if (message.type === 'delete-mail-batch') return runMailBatchOperation(() => deleteBatch(message.batchId));
    throw new Error('지원하지 않는 요청입니다.');
  })().then((data) => sendResponse({ ok: true, data })).catch((error) => sendResponse({ ok: false, error: error.message, code: error.code || '' }));
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === QUEUE_ALARM) void processQueue().catch(console.error);
});

async function restoreMailQueueSchedule() {
  if ((await getCancelRequests()).length) return processQueue();
  return scheduleNextRun(await getBatches());
}

chrome.runtime.onStartup.addListener(() => restoreMailQueueSchedule().catch(console.error));
chrome.runtime.onInstalled.addListener(() => restoreMailQueueSchedule().catch(console.error));

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createRawMessage, fetchAndReadWithTimeout, networkTimeoutError, normalizeAttachments };
}
