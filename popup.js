let cloudStorageWriteTail = Promise.resolve();
const cloudStorageBaselines = new Map();

function cloneCloudStorageValue(value) {
  if (value === undefined) return undefined;
  return structuredClone(value);
}

function defaultCloudStorageValue(key) {
  return key === 'workspaceDraft' ? null : [];
}

async function readRawStorageValue(key, fallback) {
  let value;
  if (globalThis.chrome?.storage?.local) {
    const result = await chrome.storage.local.get(key);
    value = result[key] ?? fallback;
  } else {
    const stored = localStorage.getItem(key);
    value = stored ? JSON.parse(stored) : fallback;
  }
  return CLOUD_SYNC_KEYS.includes(key)
    ? GmailFlowCore.normalizeCloudStorageValue(key, value)
    : value;
}

const storage = {
  async get(key, fallback) {
    const value = await readRawStorageValue(key, fallback);
    if (CLOUD_SYNC_KEYS.includes(key) && !cloudStorageBaselines.has(key)) {
      cloudStorageBaselines.set(key, cloneCloudStorageValue(value));
    }
    return value;
  },
  async set(key, value) {
    const tracksCloudSync = CLOUD_SYNC_KEYS.includes(key) && !cloudSyncApplying;
    const requestedValue = CLOUD_SYNC_KEYS.includes(key)
      ? GmailFlowCore.normalizeCloudStorageValue(key, value)
      : cloneCloudStorageValue(value);
    if (tracksCloudSync) cloudSyncTracker.markDirty();
    const commit = async () => {
      const write = async () => {
        let committedValue = requestedValue;
        if (CLOUD_SYNC_KEYS.includes(key) && !cloudSyncApplying) {
          const latestValue = await readRawStorageValue(key, defaultCloudStorageValue(key));
          const baseline = cloudStorageBaselines.has(key)
            ? cloudStorageBaselines.get(key)
            : cloneCloudStorageValue(latestValue);
          committedValue = GmailFlowCore.mergeCloudStorageValue(key, baseline, requestedValue, latestValue);
        }
        if (globalThis.chrome?.storage?.local) await chrome.storage.local.set({ [key]: committedValue });
        else localStorage.setItem(key, JSON.stringify(committedValue));
        if (CLOUD_SYNC_KEYS.includes(key)) cloudStorageBaselines.set(key, cloneCloudStorageValue(requestedValue));
        return committedValue;
      };
      if (CLOUD_SYNC_KEYS.includes(key)) {
        const operation = cloudStorageWriteTail.catch(() => {}).then(write);
        cloudStorageWriteTail = operation;
        return operation;
      } else {
        return write();
      }
    };
    const committedValue = CLOUD_SYNC_KEYS.includes(key) && !cloudSyncApplying
      ? await withCloudStorageLock(commit)
      : await commit();
    if (tracksCloudSync) armCloudSyncTimer();
    return committedValue;
  }
};

const state = {
  page: 'compose',
  backStack: [],
  columns: [],
  rows: [],
  activeRosterName: '',
  savedRosters: [],
  templates: [],
  structureTemplates: [],
  selectedRosterId: '',
  selectedTemplateId: '',
  selectedStructureTemplateId: '',
  activeTemplateId: '',
  activeStructureTemplateId: '',
  mailBatches: [],
  selectedHistoryBatchId: '',
  selectedHistoryItemId: '',
  emptyDraftEnabled: false,
  connectedEmail: '',
  rememberedEmail: '',
  dataStorageMode: 'local',
  onlineSchedulerConfig: { mode: 'online', url: '', secret: '', verifiedAt: '' },
  cloudSyncMeta: null,
  attachments: [],
  draftEditAttachments: [],
  draftEditBatchId: ''
};

const sendReviewState = { items: [], approved: new Set(), index: 0, senderEmail: '', method: '', scheduledAt: '', attachments: [], intervalSeconds: 5, resolve: null };
const sendPdfPreview = { recipientIndex: -1, file: null, page: 0, first: 1, last: 0, generation: 0, cache: new Map() };
const createRecipientFileGroup = () => ({ id: makeId(), prefix: '', suffix: '', inspectRange: '', previewRange: '', entries: [] });
let recipientFileGroups = [];
let recipientFilesBusy = false;
let composeAttachmentBusy = false;

function patchRecipientFileGroup(id, changes) {
  recipientFileGroups = recipientFileGroups.map((group) => group.id === id ? { ...group, ...changes } : group);
}

function recipientFileSelection(groups = recipientFileGroups) {
  const fileRules = new Map();
  groups.forEach((group, index) => {
    const rule = { prefix: group.prefix, suffix: group.suffix, inspectRange: group.inspectRange, previewRange: group.previewRange, label: `묶음 ${index + 1}` };
    for (const { file } of group.entries) fileRules.set(file, rule);
  });
  return { files: [...fileRules.keys()], fileRules };
}

function renderRecipientFileGroups(note = '', openedId = '') {
  if (!recipientFileGroups.length) recipientFileGroups = [createRecipientFileGroup()];
  const container = $('#recipientAttachmentGroups');
  const previousOpen = new Set([...container.querySelectorAll('details[open]')].map((item) => item.closest('[data-group-id]').dataset.groupId));
  const template = $('#recipientAttachmentGroupTemplate');
  container.replaceChildren(...recipientFileGroups.map((group, index) => {
    const section = template.content.firstElementChild.cloneNode(true);
    section.dataset.groupId = group.id;
    section.querySelector('[data-group-title]').textContent = `파일 묶음 ${index + 1}`;
    const prefix = section.querySelector('[data-group-prefix]');
    const suffix = section.querySelector('[data-group-suffix]');
    prefix.value = group.prefix;
    suffix.value = group.suffix;
    prefix.addEventListener('input', () => patchRecipientFileGroup(group.id, { prefix: prefix.value }));
    suffix.addEventListener('input', () => patchRecipientFileGroup(group.id, { suffix: suffix.value }));
    section.querySelector('[data-group-pdf-settings]').hidden = !window.gmailFlowDesktop?.renderAttachmentPdfPage;
    for (const [selector, key] of [['[data-group-inspect]', 'inspectRange'], ['[data-group-preview]', 'previewRange']]) {
      const input = section.querySelector(selector);
      input.value = group[key];
      input.addEventListener('input', () => patchRecipientFileGroup(group.id, { [key]: input.value }));
    }
    const picker = section.querySelector('[data-group-files]');
    picker.id = index === 0 ? 'recipientAttachmentInput' : `recipientAttachmentInput-${group.id}`;
    picker.addEventListener('change', () => {
      const selected = [...picker.files];
      picker.value = '';
      if (selected.length) void addRecipientFileSelection(group.id, selected);
    });
    section.querySelector('[data-remove-group]').addEventListener('click', () => {
      recipientFileGroups = recipientFileGroups.filter((item) => item.id !== group.id);
      if (!recipientFileGroups.length) recipientFileGroups = [createRecipientFileGroup()];
      renderRecipientFileGroups('묶음을 제거했습니다.');
    });
    const details = section.querySelector('[data-group-list]');
    details.open = group.entries.length > 0 && (group.id === openedId || previousOpen.has(group.id));
    details.querySelector('summary').textContent = `이 묶음의 파일 ${group.entries.length}개`;
    const list = details.querySelector('[data-group-file-list]');
    list.replaceChildren(...group.entries.map(({ file, fingerprint }) => {
      const row = document.createElement('div'); row.className = 'attachment-item';
      const name = document.createElement('span'); name.textContent = file.name;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'ghost compact-action'; remove.textContent = '×';
      remove.setAttribute('aria-label', `${file.name} 제거`);
      remove.addEventListener('click', () => {
        const current = recipientFileGroups.find((item) => item.id === group.id);
        patchRecipientFileGroup(group.id, { entries: current.entries.filter((entry) => entry.fingerprint !== fingerprint) });
        renderRecipientFileGroups('파일 1개를 제거했습니다.', group.id);
      });
      row.append(name, remove); return row;
    }));
    return section;
  }));
  const total = recipientFileGroups.reduce((sum, group) => sum + group.entries.length, 0);
  $('#recipientAttachmentSelection').textContent = `${total ? `전체 ${total}개 파일` : '선택된 파일 없음'}${note ? ` · ${note}` : ''}`;
  $('#addRecipientAttachmentGroup').disabled = recipientFileGroups.length >= 50;
}

async function addRecipientFileSelection(id, files) {
  if (recipientFilesBusy || composeAttachmentBusy) return;
  recipientFilesBusy = true;
  let note = '';
  $('#recipientAttachmentSelection').textContent = '추가할 파일을 확인하고 있습니다…';
  refreshRecipientAttachmentOptions();
  const composeButton = $('#composeAction');
  composeButton.disabled = true;
  try {
    const all = recipientFileGroups.flatMap((group) => group.entries);
    const seen = new Set(all.map((entry) => entry.fingerprint));
    let size = all.reduce((sum, entry) => sum + entry.file.size, 0);
    const additions = [];
    let duplicates = 0;
    for (const file of files) {
      if (file.size < 1 || file.size > 18 * 1024 * 1024) throw new Error('빈 파일 또는 18MB를 넘는 파일은 추가할 수 없습니다.');
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const fingerprint = `${file.name.normalize('NFC').toLowerCase()}\0${bytesToBase64(new Uint8Array(digest))}`;
      if (seen.has(fingerprint)) { duplicates++; continue; }
      if (all.length + additions.length >= 1000 || size + file.size > 40 * 1024 * 1024) throw new Error('전체 묶음에 최대 1,000개, 총 40MB까지 추가할 수 있습니다.');
      seen.add(fingerprint); size += file.size; additions.push({ file, fingerprint });
    }
    const current = recipientFileGroups.find((group) => group.id === id);
    if (!current) return;
    patchRecipientFileGroup(id, { entries: [...current.entries, ...additions] });
    note = `${additions.length}개 추가${duplicates ? `, 중복 ${duplicates}개 제외` : ''}`;
  } catch (error) { note = `추가하지 못했습니다. ${error.message}`; }
  finally {
    recipientFilesBusy = false;
    renderRecipientFileGroups(note, id);
    updateComposeState();
  }
}

function refreshRecipientAttachmentOptions() {
  const select = $('#recipientAttachmentColumn');
  const previous = select.value;
  const columns = state.columns.filter((column) => column.name?.trim() && !['excluded', 'email'].includes(column.role));
  select.replaceChildren(new Option('명단 열 선택', ''), ...columns.map((column) => new Option(column.name, column.id)));
  select.value = columns.some((column) => column.id === previous) ? previous
    : (columns.find((column) => /^(?:이름|성명|name)$/i.test(column.name.trim()))?.id || '');
  $('#recipientAttachmentOptions').disabled = !$('#recipientAttachmentEnabled').checked || recipientFilesBusy;
  $('#recipientAttachmentPdfFields').hidden = !window.gmailFlowDesktop?.readAttachmentPdfRange;
}

function recipientAttachmentOptions() {
  return {
    enabled: $('#recipientAttachmentEnabled').checked,
    column: $('#recipientAttachmentColumn').value,
    label: $('#recipientAttachmentLabel').value.trim()
  };
}

async function prepareRecipientAttachments(work, options, files, common, progress = () => {}) {
  if (!options.column) throw new Error('대상별 첨부와 비교할 명단 열을 선택해주세요.');
  if (!files.length || files.length > 1000) throw new Error('대상별 파일을 1~1,000개 선택해주세요.');
  if (files.some((file) => !file.size) || files.reduce((sum, file) => sum + file.size, 0) > 40 * 1024 * 1024) throw new Error('빈 파일을 제외하고 대상별 파일을 총 40MB 이하로 선택해주세요.');
  if (work.items.some((item) => item.type !== 'roster') || !work.items.length) throw new Error('대상별 첨부는 받는 사람이 있는 명단 작업에서만 사용할 수 있습니다. 빈 초안 설정을 꺼주세요.');
  const rangesByRule = new Map();
  const defaultRule = { inspectRange: options.checkPdf ? String(options.page) : '', previewRange: '', label: '' };
  const rules = new Set(files.map((file) => options.fileRules?.get(file) || defaultRule));
  for (const rule of rules) {
    try {
      const inspect = GmailFlowCore.parseAttachmentPageRange(rule.inspectRange, 20);
      const preview = GmailFlowCore.parseAttachmentPageRange(rule.previewRange);
      if (inspect && !window.gmailFlowDesktop?.readAttachmentPdfRange) throw new Error('PDF 이름 검사는 CMOE Workspace에서만 사용할 수 있습니다.');
      rangesByRule.set(rule, { inspect, preview });
    } catch (error) { throw new Error(`${rule.label ? `${rule.label}: ` : ''}${error.message}`); }
  }
  const recipients = work.items.map((item, index) => ({ email: item.email, value: work.validation.rows[index]?.[options.column] || '' }));
  const result = GmailFlowCore.matchRecipientAttachments(recipients, files, options);
  const commonSize = common.reduce((sum, file) => sum + file.size, 0);
  const commonContent = new Set(common.map((file) => file.data));
  const identities = result.groups.map((group) => group.key);
  const checked = [];
  let checkedFiles = 0;
  result.inspectedFiles = 0;
  if (result.errors.length) return result;
  for (const [index, group] of result.groups.entries()) {
    const data = [];
    if (group.files.length + common.length > 100 || group.files.reduce((sum, file) => sum + file.size, commonSize) > 18 * 1024 * 1024) {
      result.errors.push(`${group.value}: 공통과 대상별 첨부를 합쳐 메일당 18MB, 100개 이하여야 합니다.`);
      continue;
    }
    for (const file of group.files) {
      progress(++checkedFiles, files.length);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.length !== file.size) throw new Error('선택한 뒤 파일 크기가 바뀌었습니다. 다시 선택해주세요.');
        const { inspect, preview } = rangesByRule.get(options.fileRules?.get(file) || defaultRule);
        if (inspect) {
          if (!/\.pdf$/i.test(file.name)) throw new Error('PDF가 아니어서 내부 이름을 확인할 수 없습니다.');
          const outcome = await window.gmailFlowDesktop.readAttachmentPdfRange(bytes, inspect.first, inspect.last);
          if (!outcome?.ok) throw new Error(outcome?.error || '지정한 페이지를 읽지 못했습니다.');
          if (!GmailFlowCore.verifyRecipientPdfLines(outcome.lines, { expected: group.key, identities, label: options.label })) {
            throw new Error(`${inspect.first === inspect.last ? inspect.first : `${inspect.first}-${inspect.last}`}쪽에서 이름을 하나로 확정하지 못했거나 명단과 다릅니다.`);
          }
          result.inspectedFiles++;
        }
        const encoded = bytesToBase64(bytes);
        if (commonContent.has(encoded)) throw new Error('같은 파일이 공통 첨부에도 있습니다. 공통 첨부에서 제거해주세요.');
        data.push({ id: makeId(), name: file.name, type: file.type || 'application/octet-stream', size: bytes.length, data: encoded,
          pdfReview: { preview, inspect } });
      } catch (error) {
        result.errors.push(`${file.name}: ${error.message || '파일을 읽을 수 없습니다.'}`);
      }
    }
    checked.push({ ...work.items[index], reviewRecipientName: group.value, recipientAttachments: data, recipientAttachmentRequired: true });
  }
  result.items = checked;
  return result;
}

function reviewRecipientAttachmentResult(result, continueToSend, options) {
  const dialog = $('#recipientAttachmentReview');
  $('#recipientAttachmentErrors').replaceChildren(...result.errors.map((error) => {
    const li = document.createElement('li'); li.textContent = error; return li;
  }));
  $('#recipientAttachmentReviewRows').replaceChildren(...result.groups.map((group) => {
    const row = document.createElement('tr');
    [group.value || '—', group.email || '—', group.files.map((file) => file.name).join('\n') || '미매칭'].forEach((value) => {
      const cell = document.createElement('td'); cell.textContent = value; cell.style.whiteSpace = 'pre-line'; row.append(cell);
    });
    return row;
  }));
  $('#recipientAttachmentReviewSummary').textContent = result.errors.length
    ? `확인 필요 ${result.errors.length}건 · 문제가 남아 있으면 이 작업을 등록하지 않습니다.`
    : `${result.groups.length}명 매칭 완료${result.inspectedFiles ? ` · PDF ${result.inspectedFiles}개 이름 일치` : ' · 파일명 일치'}. 받는 이메일과 파일을 확인해주세요.`;
  $('#acceptRecipientAttachments').hidden = !continueToSend || Boolean(result.errors.length);
  $('#acceptRecipientAttachments').disabled = !continueToSend || Boolean(result.errors.length);
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => {
    resolve(continueToSend && !result.errors.length && dialog.returnValue === 'accept');
  }, { once: true }));
}
const WORKSPACE_DRAFT_KEY = 'workspaceDraft';
const DATA_STORAGE_MODE_KEY = 'dataStorageMode';
const CLOUD_SYNC_META_KEY = 'cloudSyncMeta';
const CLOUD_ACCOUNT_EPOCH_KEY = 'cloudAccountEpoch';
const CLOUD_APPLY_EPOCH_KEY = 'cloudApplyEpoch';
const CLOUD_SYNC_KEYS = ['savedRosters', 'templates', 'structureTemplates', WORKSPACE_DRAFT_KEY];
const CLOUD_STORAGE_LOCK_NAME = 'gmail-flow-cloud-storage-v1';
const CLOUD_NETWORK_LOCK_NAME = 'gmail-flow-cloud-network-v1';
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const launchParams = new URLSearchParams(globalThis.location?.search || '');
const isWindowMode = launchParams.get('mode') === 'window';
const accessibilitySmoke = launchParams.get('a11ySmoke') === '1';
const workspaceRosterManagerMode = launchParams.get('rosterManager') === '1';
const rosterManagerMode = workspaceRosterManagerMode;
const workspaceProjectId = launchParams.get('projectId') || '';
let workspaceSaveTimer = null;
let workspaceSaveRevision = 0;
let workspaceSavedRevision = 0;
let workspaceSavePromise = null;
let restoringWorkspace = false;
let rosterManagerApplied = false;
let cellSelection = null;
let rosterHistory = [];
let rosterFuture = [];
let rosterVisibleRowFloor = 5;
let cloudSyncTimer = null;
let cloudSyncBusy = false;
let composeInsertionTarget = 'body';
let variableAutocompleteState = null;
let cloudSyncApplying = false;
let cloudSyncContextRevision = 0;
let connectionStatusRequestRevision = 0;
let loginBrowserResolver = null;
let loginBrowserView = null;
const localAccountEpochIds = new Set();
const localCloudApplyIds = new Set();
let externalCloudApply = null;
const cloudSyncTracker = GmailFlowCore.createSyncRevisionTracker();
let projectRosterSource = null;
if (isWindowMode) document.body.classList.add('window-mode');
if (rosterManagerMode) document.body.classList.add('roster-manager-mode');

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
function configureSheetSelector(node, label) {
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', label);
  node.setAttribute('aria-pressed', 'false');
  return node;
}

function gmailFlowAccessibilityIssues() {
  const issues = [];
  $$('dialog').forEach((dialog) => { const labelId = dialog.getAttribute('aria-labelledby'); if (!labelId || !document.getElementById(labelId)) issues.push(`${dialog.id}: aria-labelledby`); });
  ['subject', 'body', 'postscript'].forEach((id) => { const control = document.getElementById(id); if (control?.getAttribute('aria-autocomplete') !== 'list' || control.getAttribute('aria-controls') !== 'variableAutocomplete' || !control.hasAttribute('aria-expanded')) issues.push(`${id}: autocomplete ARIA`); });
  $$('#rosterTable .sheet-selector').forEach((selector) => { if (selector.tabIndex !== 0 || selector.getAttribute('role') !== 'button' || !selector.getAttribute('aria-label') || !selector.hasAttribute('aria-pressed')) issues.push('roster selector: keyboard semantics'); });
  return issues;
}
globalThis.__gmailFlowAccessibilityDiagnostics = gmailFlowAccessibilityIssues;
if (rosterManagerMode) {
  document.title = 'CMOE · 명단 준비';
  $('.header h1').textContent = '명단 준비';
}
const makeId = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;

function ensureRosterRowIds(rows = state.rows) {
  (rows || []).forEach((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    // Versions before 1.1.16 could write a zero-column placeholder value to
    // the literal "undefined" key.  It is never a real roster column.
    if (Object.prototype.hasOwnProperty.call(row, 'undefined')) delete row.undefined;
    if (!row.__gmailFlowRowId && !row.__workspacePersonId) row.__gmailFlowRowId = makeId();
  });
  return rows;
}

function rowHasRosterData(row) {
  const columnIds = new Set(state.columns.map((column) => String(column?.id || '')).filter(Boolean));
  return Object.entries(row || {}).some(([key, value]) => columnIds.has(key) && String(value || '').trim());
}

async function withExclusiveLock(name, operation, timeoutMs = 9000) {
  if (!globalThis.navigator?.locks?.request) return Promise.resolve().then(operation);
  const controller = new AbortController();
  let acquired = false;
  const timeout = setTimeout(() => { if (!acquired) controller.abort(); }, timeoutMs);
  try {
    return await navigator.locks.request(name, { mode: 'exclusive', signal: controller.signal }, async () => {
      acquired = true;
      clearTimeout(timeout);
      return operation();
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('다른 창의 Google 동기화 작업이 끝나지 않았습니다. 잠시 후 다시 시도해주세요.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function withCloudStorageLock(operation) { return withExclusiveLock(CLOUD_STORAGE_LOCK_NAME, operation); }
function withCloudNetworkLock(operation) { return withExclusiveLock(CLOUD_NETWORK_LOCK_NAME, operation); }

async function announceCloudAccountTransition() {
  const id = makeId();
  localAccountEpochIds.add(id);
  await storage.set(CLOUD_ACCOUNT_EPOCH_KEY, { id, updatedAt: new Date().toISOString() });
}

function handleExternalCloudApply(marker) {
  if (!marker?.id || localCloudApplyIds.has(marker.id)) return;
  if (marker.phase === 'start') {
    if (externalCloudApply?.timeout) clearTimeout(externalCloudApply.timeout);
    const record = {
      id: marker.id,
      hadLocalChanges: cloudSyncTracker.dirty || workspaceSavedRevision !== workspaceSaveRevision,
      wasInert: document.body.inert,
      flushPromise: null,
      timeout: null
    };
    externalCloudApply = record;
    cloudSyncContextRevision += 1;
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = null;
    document.body.inert = true;
    record.flushPromise = flushWorkspaceSave();
    record.timeout = setTimeout(() => {
      if (externalCloudApply !== record) return;
      externalCloudApply = null;
      document.body.inert = record.wasInert;
      renderCloudSyncStatus('다른 창의 Drive 데이터 적용 완료를 확인하지 못했습니다. 동기화를 다시 시도해주세요.');
    }, 12_000);
    return;
  }
  const record = externalCloudApply?.id === marker.id ? externalCloudApply : null;
  if (!record) return;
  clearTimeout(record.timeout);
  externalCloudApply = null;
  void (async () => {
    try {
      await record.flushPromise;
      await withCloudStorageLock(() => cloudStorageWriteTail);
      if (marker.phase === 'abort') {
        document.body.inert = record.wasInert;
        renderCloudSyncStatus('다른 창의 Drive 데이터 적용이 취소되었습니다.');
        return;
      }
      if (record.hadLocalChanges && state.dataStorageMode === 'drive' && state.connectedEmail) {
        cloudSyncTracker.markDirty();
        await waitForCloudSyncIdle();
        if (!await uploadCloudData({ silent: true })) throw new Error('이 창의 변경사항을 Drive에 다시 저장하지 못했습니다.');
      }
      globalThis.location.reload();
    } catch (error) {
      document.body.inert = record.wasInert;
      renderCloudSyncStatus(`창 간 동기화 대기 · ${error.message}`);
    }
  })();
}
const columnLetter = (index) => {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
};

let inputDialogResolve = null;
let messageDialogResolve = null;

function closeInputDialog(value = null) {
  const dialog = $('#inputDialog');
  if (dialog.open) dialog.close();
  const resolve = inputDialogResolve;
  inputDialogResolve = null;
  if (resolve) resolve(value);
}

function requestInput({ title, label = '이름', message = '', defaultValue = '', maxLength = 100, options = null }) {
  const dialog = $('#inputDialog');
  const input = $('#inputDialogValue');
  const select = $('#inputDialogSelect');
  const messageElement = $('#inputDialogMessage');
  const errorElement = $('#inputDialogError');

  if (inputDialogResolve) closeInputDialog(null);
  $('#inputDialogTitle').textContent = title;
  $('#inputDialogLabel').textContent = label;
  messageElement.textContent = message;
  messageElement.hidden = !message;
  errorElement.hidden = true;
  errorElement.textContent = '';

  if (Array.isArray(options)) {
    input.hidden = true;
    select.hidden = false;
    select.replaceChildren(...options.map(({ value, text }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      return option;
    }));
    select.value = defaultValue;
  } else {
    select.hidden = true;
    input.hidden = false;
    input.value = defaultValue;
    input.maxLength = maxLength;
  }

  dialog.showModal();
  queueMicrotask(() => {
    const control = Array.isArray(options) ? select : input;
    control.focus();
    if (!Array.isArray(options)) control.select();
  });
  return new Promise((resolve) => { inputDialogResolve = resolve; });
}

function requestTextInput(config) {
  return requestInput(config);
}

function requestColumnRole(defaultValue) {
  return requestInput({
    title: '컬럼 역할 선택',
    label: '역할',
    defaultValue,
    options: [
      { value: 'variable', text: '일반 변수' },
      { value: 'email', text: '수신 이메일' },
      { value: 'excluded', text: '제외' }
    ]
  });
}

function closeMessageDialog(value = false) {
  const dialog = $('#messageDialog');
  if (dialog.open) dialog.close();
  const resolve = messageDialogResolve;
  messageDialogResolve = null;
  if (resolve) resolve(value);
}

function requestMessage({ title = '알림', message = '', confirmText = '확인', cancelText = '' }) {
  if (messageDialogResolve) closeMessageDialog(false);
  $('#messageDialogTitle').textContent = title;
  $('#messageDialogText').textContent = message;
  $('#confirmMessageDialog').textContent = confirmText;
  $('#cancelMessageDialog').textContent = cancelText || '취소';
  $('#cancelMessageDialog').hidden = !cancelText;
  $('#closeMessageDialog').hidden = !cancelText;
  $('#messageDialog').showModal();
  queueMicrotask(() => $('#confirmMessageDialog').focus());
  return new Promise((resolve) => { messageDialogResolve = resolve; });
}

const showAlert = (message, title = '알림') => requestMessage({ title, message });
const showConfirm = (message, title = '확인', confirmText = '확인') => requestMessage({ title, message, confirmText, cancelText: '취소' });

function bytesToBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function formatFileSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function renderAttachments() {
  $('#attachmentList').replaceChildren(...state.attachments.map((file, index) => {
    const row = document.createElement('div');
    row.className = 'attachment-item';
    row.innerHTML = `<span><strong>${escapeHtml(file.name)}</strong><small>${escapeHtml(formatFileSize(file.size))}</small></span><button class="ghost compact-action" type="button" data-remove-attachment="${index}" aria-label="첨부파일 삭제">×</button>`;
    return row;
  }));
  $('#attachmentHint').textContent = state.attachments.length
    ? `${state.attachments.length}개 · 전체 ${formatFileSize(state.attachments.reduce((sum, file) => sum + file.size, 0))}`
    : '여러 파일을 선택할 수 있습니다. 전체 18MB까지 첨부할 수 있습니다.';
}

async function addAttachments(files) {
  const candidateFiles = [...files];
  const declaredTotal = [...state.attachments, ...candidateFiles].reduce((sum, file) => sum + Number(file.size || 0), 0);
  if (declaredTotal > 18 * 1024 * 1024) {
    await showAlert('첨부파일 전체 크기는 18MB 이하여야 합니다.', '첨부파일 용량 초과');
    return;
  }
  const additions = await readAttachmentFiles(candidateFiles);
  const total = [...state.attachments, ...additions].reduce((sum, file) => sum + file.size, 0);
  if (total > 18 * 1024 * 1024) {
    await showAlert('첨부파일 전체 크기는 18MB 이하여야 합니다.', '첨부파일 용량 초과');
    return;
  }
  state.attachments.push(...additions);
  renderAttachments();
}

async function readAttachmentFiles(files) {
  const additions = [];
  for (const file of files) {
    if (Number(file.size || 0) > 18 * 1024 * 1024) throw new Error('첨부파일 1개의 크기는 18MB 이하여야 합니다.');
    const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    additions.push({ id: makeId(), name: file.name, type: file.type || 'application/octet-stream', size: file.size, data });
  }
  return additions;
}

function renderDraftEditAttachments() {
  $('#draftEditAttachmentList').replaceChildren(...state.draftEditAttachments.map((file, index) => {
    const row = document.createElement('div');
    row.className = 'attachment-item';
    row.innerHTML = `<span><strong>${escapeHtml(file.name)}</strong><small>${escapeHtml(formatFileSize(file.size || 0))}</small></span><button class="ghost compact-action" type="button" data-remove-draft-edit-attachment="${index}" aria-label="첨부파일 삭제">×</button>`;
    return row;
  }));
  const total = state.draftEditAttachments.reduce((sum, file) => sum + Number(file.size || 0), 0);
  $('#draftEditAttachmentHint').textContent = state.draftEditAttachments.length
    ? `${state.draftEditAttachments.length}개 · 전체 ${formatFileSize(total)}`
    : '첨부파일 없음 · 전체 18MB까지 선택할 수 있습니다.';
}

async function addDraftEditAttachments(files) {
  const candidateFiles = [...files];
  const declaredTotal = [...state.draftEditAttachments, ...candidateFiles].reduce((sum, file) => sum + Number(file.size || 0), 0);
  if (declaredTotal > 18 * 1024 * 1024) {
    await showAlert('첨부파일 전체 크기는 18MB 이하여야 합니다.', '첨부파일 용량 초과');
    return;
  }
  const additions = await readAttachmentFiles(candidateFiles);
  const total = [...state.draftEditAttachments, ...additions].reduce((sum, file) => sum + Number(file.size || 0), 0);
  if (total > 18 * 1024 * 1024) {
    await showAlert('첨부파일 전체 크기는 18MB 이하여야 합니다.', '첨부파일 용량 초과');
    return;
  }
  state.draftEditAttachments.push(...additions);
  renderDraftEditAttachments();
}

function showPage(page) {
  closeMenus();
  state.page = page;
  $$('.page').forEach((panel) => panel.classList.toggle('active', panel.dataset.pagePanel === page));
  $$('.nav-item').forEach((item) => { const active = item.dataset.page === page; item.classList.toggle('active', active); if (active) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current'); });
  state.backStack = [];
  $('#backButton').hidden = true;
  resetSubViews();
  if (page === 'history' || page === 'queue') refreshMailActivity();
  scheduleWorkspaceSave();
}

function pushSubView(view) {
  state.backStack.push(view);
  $('#backButton').hidden = false;
}

function resetSubViews() {
  $('#rosterEditor').hidden = false;
  $('#savedRosterList').hidden = true;
  $('#savedRosterDetail').hidden = true;
  $('#templateListView').hidden = false;
  $('#templateDetailView').hidden = true;
  $('#structureTemplateList').hidden = true;
  $('#structureTemplateDetail').hidden = true;
  $('#historyListView').hidden = false;
  $('#historyRecipientsView').hidden = true;
  $('#historyMessageView').hidden = true;
}

function goBack() {
  const current = state.backStack.pop();
  if (current === 'saved-roster-detail') {
    $('#savedRosterDetail').hidden = true;
    $('#savedRosterList').hidden = false;
  } else if (current === 'saved-rosters') {
    $('#savedRosterList').hidden = true;
    $('#rosterEditor').hidden = false;
  } else if (current === 'template-detail') {
    $('#templateDetailView').hidden = true;
    $('#templateListView').hidden = false;
  } else if (current === 'structure-template-detail') {
    $('#structureTemplateDetail').hidden = true;
    $('#structureTemplateList').hidden = false;
  } else if (current === 'structure-templates') {
    $('#structureTemplateList').hidden = true;
    $('#rosterEditor').hidden = false;
  } else if (current === 'history-message') {
    $('#historyMessageView').hidden = true;
    $('#historyRecipientsView').hidden = false;
  } else if (current === 'history-recipients') {
    $('#historyRecipientsView').hidden = true;
    $('#historyListView').hidden = false;
  }
  $('#backButton').hidden = state.backStack.length === 0;
}

const flowRichEditors = new Map();

function sanitizeFlowMailHtml(value) {
  const source = String(value || '').slice(0, 2300000);
  const styles = new Map();
  for (const block of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const entry of block[1].matchAll(/\.([\w-]+)\s*\{([^}]+)\}/g)) styles.set(entry[1], entry[2]);
  }
  const template = document.createElement('template');
  const fragment = source.match(/<!--\s*StartFragment\s*-->([\s\S]*?)<!--\s*EndFragment\s*-->/i)?.[1] || source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || source;
  template.innerHTML = /<(?:tr|td|th|col)\b/i.test(fragment) && !/<table\b/i.test(fragment) ? `<table>${fragment}</table>` : fragment;
  MailTableEditor.stripSizeCarets(template.content);
  const tags = new Set('A B BLOCKQUOTE BR COL COLGROUP DIV EM FONT H1 H2 H3 H4 HR I LI OL P S SPAN STRIKE STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TR U UL IMG'.split(' '));
  const discard = new Set('SCRIPT STYLE IFRAME OBJECT EMBED FORM SVG MATH TEMPLATE NOSCRIPT'.split(' '));
  let imageCount = 0;
  for (const node of template.content.querySelectorAll('*')) {
    if (discard.has(node.tagName)) { node.remove(); continue; }
    if (!tags.has(node.tagName)) { node.replaceWith(...node.childNodes); continue; }
    const attrs = Object.fromEntries([...node.attributes].map(({ name, value }) => [name, value]));
    [...node.attributes].forEach(({ name }) => node.removeAttribute(name));
    if (node.tagName === 'IMG') {
      const src = attrs.src || '';
      if (src.length > 699080 || !/^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(src) || imageCount >= 3) { node.remove(); continue; }
      imageCount++; node.setAttribute('src', src); node.setAttribute('alt', '본문 이미지');
      const width = Number(attrs.width);
      if (Number.isInteger(width) && width >= 30 && width <= 1600) { node.setAttribute('width', String(width)); node.style.width = `${width}px`; node.style.height = 'auto'; node.style.maxWidth = '100%'; }
      continue;
    }
    const ink = (attrs.class || '').split(/\s+/).map((name) => styles.get(name) || '').join(';') + ';' + (attrs.style || '');
    const style = ink.split(';').filter((rule) => /^(?:color|background(?:-color)?|font-(?:family|size|style|weight)|border(?:-[\w-]+)?|text-align|text-decoration|vertical-align|width|height|table-layout|padding(?:-[\w-]+)?|white-space|margin(?:-[\w-]+)?|line-height)\s*:[^<>{}]+$/i.test(rule.trim()) && !/url\s*\(|expression\s*\(|[\\@]/i.test(rule));
    if (style.length) node.setAttribute('style', style.join(';'));
    if (/^(left|right|center|justify)$/i.test(attrs.align || '')) node.style.textAlign = attrs.align;
    for (const key of ['colspan','rowspan']) if (/^\d{1,3}$/.test(attrs[key] || '')) node.setAttribute(key, attrs[key]);
    if (node.tagName === 'FONT') {
      if (/^[1-7]$/.test(attrs.size || '')) node.style.fontSize = ['', '10px','13px','16px','18px','24px','32px','48px'][Number(attrs.size)];
      const face = MailTableEditor.safeFontFace(attrs.face);
      if (face && !node.style.fontFamily) node.style.fontFamily = face;
      if (/^#[\da-f]{3,8}$/i.test(attrs.color || '')) node.style.color = attrs.color;
    }
    if (node.tagName === 'A' && /^(?:https?:\/\/|mailto:)[^\s<>]+$/i.test(attrs.href || '')) node.setAttribute('href', attrs.href);
  }
  return template.innerHTML;
}

function setFlowRichBody(id, body, html) {
  const field = document.getElementById(id); field.value = body || '';
  const controller = flowRichEditors.get(id);
  if (controller) controller.load(html);
}

function flowRichBody(id) {
  const controller = flowRichEditors.get(id);
  return controller?.active ? sanitizeFlowMailHtml(controller.editor.innerHTML) : '';
}

function mountFlowRichBody(id) {
  const field = document.getElementById(id);
  const editor = document.createElement('div');
  editor.id = `${id}Formatted`;
  editor.className = 'flow-rich-editor'; editor.contentEditable = 'true'; editor.setAttribute('role', 'textbox'); editor.setAttribute('aria-label', '서식 있는 메일 본문'); editor.setAttribute('aria-multiline', 'true'); editor.hidden = true;
  const host = document.createElement('div'); host.className = 'flow-format-host';
  host.innerHTML = `${MailTableEditor.ribbon('flow', editor.id)}
    <div data-flow-link-fields hidden><input type="url" aria-label="링크 주소" placeholder="https://" data-flow-url><button type="button" data-flow-link-apply>넣기</button></div>`;
  field.before(host); field.after(editor);
  const toolbar = host.querySelector('[data-flow-tools]'); const more = toolbar.querySelector('details');
  const tableTools = MailTableEditor.mount(editor, toolbar);
  const linkFields = host.querySelector('[data-flow-link-fields]'); const urlField = host.querySelector('[data-flow-url]');
  let range = null;
  let revision = 0;
  const capture = () => {
    const selection = getSelection();
    if (selection?.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) {
      range = selection.getRangeAt(0).cloneRange();
      toolbar.querySelectorAll('[data-flow-command][aria-pressed]').forEach((control) => control.setAttribute('aria-pressed', String(document.queryCommandState(control.dataset.flowCommand))));
    }
  };
  const restore = (saved = range) => {
    editor.focus(); const selection = getSelection();
    if (saved && editor.contains(saved.commonAncestorContainer)) { selection.removeAllRanges(); selection.addRange(saved); }
    else selection.collapse(editor, editor.childNodes.length);
  };
  const enable = () => {
    if (!editor.hidden) return;
    const start = field.selectionStart; const end = field.selectionEnd;
    editor.innerHTML = GmailFlowCore.escapeMailText(field.value).replace(/\r?\n/g, '<br>');
    const point = (offset) => {
      for (const [index, node] of Array.from(editor.childNodes).entries()) {
        if (offset === 0) return [editor, index];
        if (node.nodeType === Node.TEXT_NODE && offset <= node.length) return [node, offset];
        offset -= node.nodeType === Node.TEXT_NODE ? node.length : 1;
      }
      return [editor, editor.childNodes.length];
    };
    range = document.createRange(); range.setStart(...point(start)); range.setEnd(...point(end));
    field.hidden = true; editor.hidden = false;
  };
  const update = () => {
    const plain = editor.querySelector('[data-mail-size-caret]') ? editor.innerText.replace(/\u200b/g, '') : editor.innerText;
    field.value = plain || (editor.querySelector('img') ? '[본문 이미지]' : '');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const objectTools = MailTableEditor.installObjectTools(editor, toolbar, { capture, restore: () => { enable(); restore(); } });
  const controller = { editor, get active() { return !editor.hidden; }, load(html) {
    revision++; range = null; more.open = false; linkFields.hidden = true; tableTools.reset(); objectTools.reset();
    field.hidden = Boolean(html); editor.hidden = !html;
    editor.innerHTML = sanitizeFlowMailHtml(html);
  }, insert(text) { enable(); restore(); document.execCommand('insertText', false, text); capture(); } };
  flowRichEditors.set(id, controller);
  host.addEventListener('pointerdown', capture, true);
  toolbar.addEventListener('mousedown', (event) => { if (event.target.closest('button')) event.preventDefault(); });
  editor.addEventListener('focusout', capture);
  editor.addEventListener('pointerup', capture);
  editor.addEventListener('keyup', capture);
  editor.addEventListener('focus', () => { if (id === 'body') composeInsertionTarget = id; });
  if (id === 'body') { editor.setAttribute('aria-autocomplete', 'list'); editor.setAttribute('aria-controls', 'variableAutocomplete'); editor.setAttribute('aria-expanded', 'false'); }
  editor.addEventListener('input', (event) => { capture(); update(); if (id === 'body' && !event.isComposing) renderVariableAutocomplete(editor); });
  editor.addEventListener('drop', (event) => event.preventDefault());
  const applyFormat = (cmd, value = null) => {
    enable(); restore(); MailTableEditor.applyTextCommand(cmd, value); capture(); more.open = false;
  };
  MailTableEditor.bindFontPicker(toolbar, applyFormat);
  toolbar.addEventListener('click', (event) => {
    const cmd = event.target.closest('[data-flow-command]')?.dataset.flowCommand; if (!cmd) return;
    applyFormat(cmd, cmd === 'hiliteColor' ? toolbar.querySelector('[data-flow-color="hiliteColor"]').value : null);
  });
  toolbar.addEventListener('change', (event) => {
    const command = event.target.dataset.flowSelect || event.target.dataset.flowColor; if (!command) return;
    const value = event.target.value;
    applyFormat(command === 'align' ? value : command, command === 'align' ? null : value);
    if (event.target.matches('select')) event.target.value = '';
  });
  const showLink = () => { enable(); linkFields.hidden = false; urlField.focus(); };
  host.querySelector('[data-flow-link]').addEventListener('click', showLink);
  editor.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); capture(); showLink(); }
  });
  host.querySelector('[data-flow-link-apply]').addEventListener('click', () => {
    const url = urlField.value.trim();
    if (!/^(?:https?:\/\/|mailto:)[^\s<>]+$/i.test(url)) { urlField.setCustomValidity('https:// 또는 mailto: 주소를 입력하세요.'); urlField.reportValidity(); return; }
    restore();
    if (getSelection().isCollapsed) document.execCommand('insertHTML', false, `<a href="${GmailFlowCore.escapeMailText(url)}">${GmailFlowCore.escapeMailText(url)}</a>`);
    else document.execCommand('createLink', false, url);
    urlField.value = ''; linkFields.hidden = true;
  });
  urlField.addEventListener('input', () => urlField.setCustomValidity(''));
  const file = host.querySelector('[data-flow-file]');
  const addImage = (image) => {
    if (!image) return;
    if (!/^image\/(png|jpeg|gif)$/i.test(image.type) || image.size > 512 * 1024 || editor.querySelectorAll('img').length >= 3) {
      void showAlert('본문 사진은 PNG·JPG·GIF, 한 장당 512KB까지 3장 넣을 수 있습니다.'); return;
    }
    enable(); const saved = range; const initial = revision; const reader = new FileReader();
    reader.onload = () => {
      if (initial !== revision || !editor.getClientRects().length || editor.querySelectorAll('img').length >= 3) return;
      restore(saved); document.execCommand('insertHTML', false, sanitizeFlowMailHtml(`<img src="${reader.result}">`));
    };
    reader.readAsDataURL(image);
  };
  host.querySelector('[data-flow-image]').addEventListener('click', () => { enable(); file.click(); });
  file.addEventListener('change', () => { addImage(file.files[0]); file.value = ''; });
  const paste = async (event) => {
    const html = event.clipboardData?.getData('text/html') || '';
    const image = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'));
    const table = /<(?:table|tr|td|th)[\s>]/i.test(html);
    if (image && !table) { event.preventDefault(); capture(); addImage(image); return; }
    if (!html) return;
    const wasPlain = editor.hidden; const caret = field.selectionStart;
    const end = field.selectionEnd;
    const plain = event.clipboardData.getData('text/plain'); const initial = revision;
    event.preventDefault(); capture();
    let enhanced = '';
    if (table && globalThis.gmailFlowDesktop?.recoverExcelPaste) {
      try { enhanced = await globalThis.gmailFlowDesktop.recoverExcelPaste(html, plain); } catch (_) {}
    }
    if (revision !== initial || (document.activeElement !== field && document.activeElement !== editor)) return;
    const cleaned = sanitizeFlowMailHtml(enhanced || html) || GmailFlowCore.escapeMailText(plain).replace(/\r?\n/g, '<br>');
    enable();
    if (wasPlain) {
      const before = GmailFlowCore.escapeMailText(field.value.slice(0, caret)).replace(/\r?\n/g, '<br>');
      const after = GmailFlowCore.escapeMailText(field.value.slice(end)).replace(/\r?\n/g, '<br>');
      editor.innerHTML = before + cleaned + after; restore(); capture(); update();
    } else document.execCommand('insertHTML', false, cleaned);
  };
  field.addEventListener('paste', paste); editor.addEventListener('paste', paste);
}

function renderFlowMailBody(node, item) {
  if (item?.bodyHtml && !/src="cid:/i.test(item.bodyHtml)) node.innerHTML = sanitizeFlowMailHtml(item.bodyHtml);
  else node.textContent = item?.body || '(본문 없음)';
}

function getComposeInput() {
  return {
    columns: state.columns,
    rows: state.rows,
    method: $('#sendMethod').value,
    label: $('#gmailLabel').value,
    scheduleDate: $('#scheduleDate').value,
    scheduleTime: $('#scheduleTime').value,
    subject: $('#subject').value,
    body: $('#body').value,
    bodyHtml: flowRichBody('body'),
    postscript: $('#postscript').value,
    emptyDraftEnabled: state.emptyDraftEnabled,
    emptyDraftCount: $('#emptyDraftCount').value
  };
}

function getCurrentWork() {
  return GmailFlowCore.createWorkItems(getComposeInput());
}

function captureWorkspace() {
  ensureRosterRowIds();
  return {
    version: 1,
    page: state.page,
    columns: structuredClone(state.columns),
    rows: structuredClone(state.rows),
    activeRosterName: state.activeRosterName,
    activeTemplateId: state.activeTemplateId,
    activeStructureTemplateId: state.activeStructureTemplateId,
    emptyDraftEnabled: state.emptyDraftEnabled,
    compose: {
      sendMethod: $('#sendMethod').value,
      label: $('#gmailLabel').value,
      scheduleDate: $('#scheduleDate').value,
      scheduleTime: $('#scheduleTime').value,
      subject: $('#subject').value,
      body: $('#body').value,
      bodyHtml: flowRichBody('body'),
      postscript: $('#postscript').value,
      emptyDraftCount: $('#emptyDraftCount').value
    },
    updatedAt: new Date().toISOString()
  };
}

function scheduleWorkspaceSave() {
  if (restoringWorkspace || rosterManagerMode) return;
  workspaceSaveRevision += 1;
  cloudSyncTracker.markDirty();
  armCloudSyncTimer();
  clearTimeout(workspaceSaveTimer);
  workspaceSaveTimer = setTimeout(flushWorkspaceSave, 120);
}

function flushWorkspaceSave() {
  if (restoringWorkspace || rosterManagerMode) return Promise.resolve();
  clearTimeout(workspaceSaveTimer);
  workspaceSaveTimer = null;
  if (workspaceSavePromise) return workspaceSavePromise;
  workspaceSavePromise = (async () => {
    while (workspaceSavedRevision !== workspaceSaveRevision) {
      const revision = workspaceSaveRevision;
      const snapshot = captureWorkspace();
      await storage.set(WORKSPACE_DRAFT_KEY, snapshot);
      workspaceSavedRevision = revision;
    }
  })().finally(() => { workspaceSavePromise = null; });
  return workspaceSavePromise;
}

async function restoreWorkspace() {
  const saved = await storage.get(WORKSPACE_DRAFT_KEY, null);
  if (!saved?.compose) return;
  restoringWorkspace = true;
  state.page = ['compose', 'roster', 'templates', 'history', 'queue'].includes(saved.page) ? saved.page : 'compose';
  state.columns = Array.isArray(saved.columns) ? saved.columns : [];
  state.rows = Array.isArray(saved.rows) ? saved.rows : [];
  ensureRosterRowIds();
  state.activeRosterName = saved.activeRosterName || '';
  state.activeTemplateId = saved.activeTemplateId || '';
  state.activeStructureTemplateId = saved.activeStructureTemplateId || '';
  state.emptyDraftEnabled = Boolean(saved.emptyDraftEnabled);
  $('#sendMethod').value = saved.compose.sendMethod || '임시 저장';
  $('#gmailLabel').value = saved.compose.label || '';
  $('#scheduleDate').value = saved.compose.scheduleDate || '';
  $('#scheduleTime').value = saved.compose.scheduleTime || '09:00';
  $('#subject').value = saved.compose.subject || '';
  setFlowRichBody('body', saved.compose.body, saved.compose.bodyHtml);
  $('#postscript').value = saved.compose.postscript || '';
  $('#emptyDraftCount').value = saved.compose.emptyDraftCount || '1';
  $('#emptyDraftToggle').textContent = state.emptyDraftEnabled ? '－' : '＋';
  $('#emptyDraftToggle').setAttribute('aria-expanded', String(state.emptyDraftEnabled));
  $('#emptyDraftToggle').setAttribute('aria-label', state.emptyDraftEnabled ? '빈 초안 생성 설정 접기' : '빈 초안 생성 설정 펼치기');
  restoringWorkspace = false;
}

async function restoreWorkspaceRoster() {
  if (!workspaceRosterManagerMode || !globalThis.gmailFlowDesktop?.loadWorkspaceRoster) return;
  const roster = await globalThis.gmailFlowDesktop.loadWorkspaceRoster(workspaceProjectId);
  state.columns = Array.isArray(roster.columns) ? roster.columns : [];
  state.rows = Array.isArray(roster.rows) ? roster.rows : [];
  ensureRosterRowIds();
  state.activeRosterName = roster.rosterName || (roster.projectName ? `${roster.projectName} 명단` : '프로젝트 명단');
  state.page = 'roster';
  $('#saveFilteredRoster').textContent = '저장 자료로 복사';
  $('#saveFilteredRoster').title = '현재 포함된 인원을 별도의 공용 명단으로 저장합니다.';
  $('#useRoster').textContent = '프로젝트에 저장하고 닫기';
  $('#useRoster').title = '편집 내용을 현재 프로젝트 명단에 반영하고 창을 닫습니다.';
  $('#rosterContext').textContent = `${roster.projectName || '현재 프로젝트'}와 연결된 공용 명단`;
}

function renderCloudSyncStatus(message = '') {
  $('#dataStorageMode').value = state.dataStorageMode;
  $('#cloudSyncActions').hidden = state.dataStorageMode !== 'drive';
  $('#cloudSyncStatus').textContent = message || (state.dataStorageMode === 'drive'
    ? `Google Drive 동기화 사용 중${state.cloudSyncMeta?.syncedAt ? ` · ${formatDateTime(state.cloudSyncMeta.syncedAt)}` : ''}`
    : '명단과 템플릿은 이 PC에만 저장됩니다.');
}

function renderOnlineSchedulerStatus(message = '') {
  const config = state.onlineSchedulerConfig || { mode: 'online', url: '', secret: '', verifiedAt: '' };
  $('#onlineSchedulerFields').hidden = false;
  $('#onlineSchedulerUrl').value = config.url || '';
  $('#onlineSchedulerSecret').value = config.secret || '';
  $('#onlineSchedulerStatus').textContent = message || (config.verifiedAt
    ? `온라인 연결 확인됨 · 안전 발송 간격 적용 · ${formatDateTime(config.verifiedAt)}`
    : (config.url && config.secret ? '연결 테스트를 완료해야 예약 발송을 등록할 수 있습니다.' : 'Apps Script 주소와 연결 키를 입력해주세요.'));
}

async function saveOnlineSchedulerSettings({ test = false } = {}) {
  const config = {
    mode: 'online',
    url: $('#onlineSchedulerUrl').value.trim(),
    secret: $('#onlineSchedulerSecret').value.trim()
  };
  const saved = await sendRuntimeMessage({ type: 'online-scheduler-config-save', config });
  state.onlineSchedulerConfig = { mode: 'online', url: saved.url, secret: saved.secret, verifiedAt: saved.verifiedAt || '' };
  renderOnlineSchedulerStatus(test ? '설정을 저장했습니다. 연결을 확인하고 있습니다…' : '온라인 예약 발송 연결 정보를 저장했습니다.');
  updateComposeState();
  return state.onlineSchedulerConfig;
}

function hasLocalSyncData(data) {
  if (data.savedRosters?.length || data.templates?.length || data.structureTemplates?.length) return true;
  const draft = data.workspaceDraft;
  return Boolean(draft?.columns?.length || draft?.rows?.length || draft?.compose?.subject || draft?.compose?.body || draft?.compose?.postscript);
}

function validateCloudSnapshot(snapshot, expectedAccount = '') {
  if (!snapshot || snapshot.format !== 'gmail-flow-cloud-sync' || snapshot.schemaVersion !== 1 || !snapshot.data) {
    throw new Error('Google Drive의 동기화 데이터 형식이 올바르지 않습니다.');
  }
  const normalizedExpected = String(expectedAccount || '').trim().toLowerCase();
  const snapshotAccount = String(snapshot.accountEmail || '').trim().toLowerCase();
  if (normalizedExpected && snapshotAccount !== normalizedExpected) {
    const error = new Error(snapshotAccount
      ? `Google Drive 동기화 데이터가 다른 계정(${snapshot.accountEmail})에서 만들어졌습니다.`
      : 'Google Drive 동기화 데이터의 계정 정보를 확인할 수 없습니다.');
    error.code = 'ACCOUNT_MISMATCH';
    throw error;
  }
  for (const key of ['savedRosters', 'templates', 'structureTemplates']) {
    if (!Array.isArray(snapshot.data[key])) throw new Error(`동기화 데이터의 ${key} 항목이 손상되었습니다.`);
  }
  return snapshot;
}

function resolveCloudSyncState(metadataMatches, localData, remoteData) {
  if (!metadataMatches) return 'remote-changed';
  return JSON.stringify(localData) === JSON.stringify(remoteData) ? 'clean' : 'upload-local';
}

function defaultCloudSyncData() {
  return {
    savedRosters: [],
    templates: [],
    structureTemplates: [],
    workspaceDraft: null
  };
}

function normalizeCloudSyncData(data = {}) {
  const defaults = defaultCloudSyncData();
  return Object.fromEntries(CLOUD_SYNC_KEYS.map((key) => [
    key,
    GmailFlowCore.normalizeCloudStorageValue(key, data?.[key] ?? defaults[key])
  ]));
}

function cloudSyncDataMatches(left, right) {
  return JSON.stringify(normalizeCloudSyncData(left)) === JSON.stringify(normalizeCloudSyncData(right));
}

function cloudSyncBaselineData() {
  if (state.cloudSyncMeta?.accountEmail !== state.connectedEmail || !state.cloudSyncMeta?.baselineData) return null;
  return normalizeCloudSyncData(state.cloudSyncMeta.baselineData);
}

function expectedCloudFileFromMeta() {
  const meta = state.cloudSyncMeta;
  if (!meta || meta.accountEmail !== state.connectedEmail || !Object.hasOwn(meta, 'fileId')) return null;
  if (!meta.fileId) return { exists: false };
  return {
    exists: true,
    id: meta.fileId,
    modifiedTime: meta.modifiedTime || '',
    version: meta.version || '',
    etag: meta.etag || ''
  };
}

function cloudSyncMetaMatchesFile(file) {
  const expected = expectedCloudFileFromMeta();
  if (!expected || expected.exists === false || !file) return false;
  if (expected.id !== file.id || expected.modifiedTime !== String(file.modifiedTime || '')) return false;
  if (!expected.version && !expected.etag) return false;
  if (expected.version && expected.version !== String(file.version || '')) return false;
  if (expected.etag && expected.etag !== String(file.etag || '')) return false;
  return true;
}

function cloudSyncConflictSections(baselineData, localData, remoteData) {
  const baseline = normalizeCloudSyncData(baselineData || defaultCloudSyncData());
  const local = normalizeCloudSyncData(localData);
  const remote = normalizeCloudSyncData(remoteData);
  return CLOUD_SYNC_KEYS.filter((key) => {
    const baseValue = JSON.stringify(baseline[key]);
    const localValue = JSON.stringify(local[key]);
    const remoteValue = JSON.stringify(remote[key]);
    return localValue !== baseValue && remoteValue !== baseValue && localValue !== remoteValue;
  });
}

function applyPreferredCloudArrayDeletions(baselineValue, preferredValue, otherValue, mergedValue) {
  const recordId = (entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
    if (entry.id) return `id:${String(entry.id)}`;
    if (entry.__gmailFlowRowId) return `gmail-row:${String(entry.__gmailFlowRowId)}`;
    if (entry.__workspacePersonId) return `workspace-person:${String(entry.__workspacePersonId)}`;
    return '';
  };
  const visit = (baseline, preferred, other, merged) => {
    if ([baseline, preferred, other, merged].every(Array.isArray)) {
      const collections = [baseline, preferred, other, merged];
      const identities = collections.map((entries) => entries.map(recordId));
      const canMergeByIdentity = identities.some((ids) => ids.length)
        && identities.every((ids) => ids.every(Boolean) && new Set(ids).size === ids.length);
      if (!canMergeByIdentity) return merged;
      const baselineById = new Map(baseline.map((entry) => [recordId(entry), entry]));
      const preferredById = new Map(preferred.map((entry) => [recordId(entry), entry]));
      const otherById = new Map(other.map((entry) => [recordId(entry), entry]));
      return merged.flatMap((entry) => {
        const id = recordId(entry);
        const baselineEntry = baselineById.get(id);
        const preferredEntry = preferredById.get(id);
        const otherEntry = otherById.get(id);
        if (baselineEntry && !preferredEntry && otherEntry && JSON.stringify(otherEntry) !== JSON.stringify(baselineEntry)) return [];
        if (baselineEntry && preferredEntry && otherEntry) return [visit(baselineEntry, preferredEntry, otherEntry, entry)];
        return [entry];
      });
    }
    const allObjects = [baseline, preferred, other, merged].every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
    if (!allObjects) return merged;
    return Object.fromEntries(Object.entries(merged).map(([key, value]) => [
      key,
      visit(baseline[key], preferred[key], other[key], value)
    ]));
  };
  return visit(baselineValue, preferredValue, otherValue, mergedValue);
}

function mergeCloudSyncData(baselineData, localData, remoteData, preference = 'local') {
  const baseline = normalizeCloudSyncData(baselineData || defaultCloudSyncData());
  const local = normalizeCloudSyncData(localData);
  const remote = normalizeCloudSyncData(remoteData);
  const primary = preference === 'remote' ? remote : local;
  const secondary = preference === 'remote' ? local : remote;
  return Object.fromEntries(CLOUD_SYNC_KEYS.map((key) => {
    const mergedValue = GmailFlowCore.mergeCloudStorageValue(key, baseline[key], primary[key], secondary[key]);
    return [
      key,
      applyPreferredCloudArrayDeletions(baseline[key], primary[key], secondary[key], mergedValue)
    ];
  }));
}

async function collectSyncData() {
  return {
    savedRosters: await storage.get('savedRosters', []),
    templates: await storage.get('templates', []),
    structureTemplates: await storage.get('structureTemplates', []),
    workspaceDraft: await storage.get(WORKSPACE_DRAFT_KEY, null)
  };
}

async function createCloudSnapshot(data = null) {
  return {
    format: 'gmail-flow-cloud-sync',
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    accountEmail: state.connectedEmail,
    data: normalizeCloudSyncData(data || await collectSyncData())
  };
}

async function saveCloudSyncMeta(file, baselineData = null) {
  state.cloudSyncMeta = {
    fileId: file?.id || '',
    modifiedTime: file?.modifiedTime || '',
    version: String(file?.version || ''),
    etag: file?.etag || '',
    syncedAt: new Date().toISOString(),
    accountEmail: state.connectedEmail,
    baselineData: normalizeCloudSyncData(baselineData || defaultCloudSyncData())
  };
  await storage.set(CLOUD_SYNC_META_KEY, state.cloudSyncMeta);
}

function armCloudSyncTimer() {
  if (cloudSyncBusy || !cloudSyncTracker.dirty || state.dataStorageMode !== 'drive' || !state.connectedEmail) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => { cloudSyncTimer = null; void uploadCloudData({ silent: true }); }, 1500);
}

function captureCloudSyncContext() {
  return {
    revision: cloudSyncContextRevision,
    mode: state.dataStorageMode,
    account: String(state.connectedEmail || '').trim().toLowerCase()
  };
}

function cloudSyncContextMatches(context) {
  return context?.revision === cloudSyncContextRevision
    && context.mode === state.dataStorageMode
    && context.account === String(state.connectedEmail || '').trim().toLowerCase();
}

async function waitForCloudSyncIdle(timeoutMs = 9000) {
  const deadline = Date.now() + timeoutMs;
  while (cloudSyncBusy) {
    if (Date.now() >= deadline) throw new Error('진행 중인 Google Drive 동기화가 끝나지 않았습니다. 잠시 후 다시 시도해주세요.');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function reconcileCloudConflict({ remote = null, localData = null, expectedRevision, expectedContext, silent = false, preference = '' } = {}) {
  const baseline = cloudSyncBaselineData();
  let latestRemote = remote;
  let currentLocalData = localData ? normalizeCloudSyncData(localData) : null;
  let selectedPreference = preference;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (cloudSyncTracker.capture() !== expectedRevision || !cloudSyncContextMatches(expectedContext)) return null;
    if (!latestRemote) latestRemote = await withCloudNetworkLock(() => sendRuntimeMessage({ type: 'cloud-sync-download', expectedAccount: expectedContext.account }));
    if (latestRemote.snapshot) validateCloudSnapshot(latestRemote.snapshot, expectedContext.account);
    const remoteData = normalizeCloudSyncData(latestRemote.snapshot?.data || defaultCloudSyncData());
    currentLocalData = normalizeCloudSyncData(currentLocalData || await collectSyncData());
    if (cloudSyncTracker.capture() !== expectedRevision || !cloudSyncContextMatches(expectedContext)) return null;

    const conflictSections = cloudSyncConflictSections(baseline, currentLocalData, remoteData);
    if (!selectedPreference && (!baseline || conflictSections.length)) {
      const sectionLabels = { savedRosters: '명단', templates: '메일 양식', structureTemplates: '구조 양식', workspaceDraft: '현재 작업' };
      selectedPreference = await requestInput({
        title: 'Drive 변경사항 병합',
        label: '충돌 항목 우선순위',
        message: baseline
          ? `이 PC와 Drive에서 함께 바뀐 항목이 있습니다: ${conflictSections.map((key) => sectionLabels[key]).join(', ')}. 서로 다른 변경은 유지하고, 겹치는 값만 어느 쪽을 우선할지 선택해주세요.`
          : '이 PC에 이전 동기화 기준이 없어 자동으로 우선순위를 판단할 수 없습니다. 서로 다른 변경은 유지하고, 겹치는 값의 우선순위를 선택해주세요.',
        defaultValue: 'local',
        options: [
          { value: 'local', text: '겹치는 값은 이 PC 우선' },
          { value: 'remote', text: '겹치는 값은 Drive 우선' }
        ]
      });
      if (!selectedPreference) {
        renderCloudSyncStatus('Drive 변경사항 병합을 취소했습니다. 이 PC 데이터는 그대로 유지됩니다.');
        return null;
      }
      if (cloudSyncTracker.capture() !== expectedRevision || !cloudSyncContextMatches(expectedContext)) return null;
    }

    const mergedData = mergeCloudSyncData(baseline, currentLocalData, remoteData, selectedPreference || 'local');
    const mergedSnapshot = await createCloudSnapshot(mergedData);
    try {
      const result = await withCloudNetworkLock(() => sendRuntimeMessage({
        type: 'cloud-sync-upload',
        snapshot: mergedSnapshot,
        expectedFile: latestRemote.file || { exists: false },
        expectedAccount: expectedContext.account
      }));
      if (cloudSyncTracker.capture() !== expectedRevision
        || !cloudSyncContextMatches(expectedContext)
        || !cloudSyncDataMatches(await collectSyncData(), currentLocalData)) return null;
      const applied = await applyCloudSnapshot(mergedSnapshot, result.file, expectedRevision, expectedContext, currentLocalData);
      return applied ? result : null;
    } catch (error) {
      if (!['CLOUD_SYNC_CONFLICT', 'CLOUD_SYNC_BASELINE_REQUIRED'].includes(error?.code)) throw error;
      latestRemote = null;
      currentLocalData = null;
      if (!silent) renderCloudSyncStatus('다른 PC의 최신 변경사항을 다시 확인하고 있습니다…');
    }
  }
  const error = new Error('다른 PC에서 Drive 데이터가 계속 변경되어 안전하게 병합하지 못했습니다. 잠시 후 다시 시도해주세요.');
  error.code = 'CLOUD_SYNC_CONFLICT';
  throw error;
}

async function uploadCloudData({ silent = false, expectedFile } = {}) {
  if (state.dataStorageMode !== 'drive' || !state.connectedEmail || cloudSyncBusy) return null;
  const uploadContext = captureCloudSyncContext();
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  cloudSyncBusy = true;
  let completed = false;
  let uploadedRevision = null;
  let snapshot = null;
  let uploadExpectedFile = expectedFile;
  if (!silent) renderCloudSyncStatus('Google Drive에 저장하고 있습니다…');
  try {
    await flushWorkspaceSave();
    await withCloudStorageLock(async () => {
      await cloudStorageWriteTail;
      if (!cloudSyncContextMatches(uploadContext)) return;
      uploadedRevision = cloudSyncTracker.capture();
      snapshot = await createCloudSnapshot();
      if (uploadExpectedFile === undefined) uploadExpectedFile = expectedCloudFileFromMeta();
    });
    if (!snapshot || !cloudSyncContextMatches(uploadContext)) return null;
    const result = await withCloudNetworkLock(async () => {
      if (!cloudSyncContextMatches(uploadContext)) return null;
      return sendRuntimeMessage({ type: 'cloud-sync-upload', snapshot, expectedFile: uploadExpectedFile, expectedAccount: uploadContext.account });
    });
    if (!result) return null;
    if (!cloudSyncContextMatches(uploadContext)) return null;
    await saveCloudSyncMeta(result.file, snapshot.data);
    if (!cloudSyncContextMatches(uploadContext)) return null;
    cloudSyncTracker.markUploaded(uploadedRevision);
    completed = true;
    renderCloudSyncStatus('Google Drive 동기화 완료 · 이 계정으로 다른 PC에서 불러올 수 있습니다.');
    return result;
  } catch (error) {
    if (snapshot && ['CLOUD_SYNC_CONFLICT', 'CLOUD_SYNC_BASELINE_REQUIRED'].includes(error?.code)
      && cloudSyncTracker.capture() === uploadedRevision && cloudSyncContextMatches(uploadContext)) {
      try {
        const reconciled = await reconcileCloudConflict({
          localData: snapshot.data,
          expectedRevision: uploadedRevision,
          expectedContext: uploadContext,
          silent
        });
        if (reconciled) {
          completed = true;
          return reconciled;
        }
        return null;
      } catch (reconcileError) {
        error = reconcileError;
      }
    }
    renderCloudSyncStatus(`동기화 실패 · ${error.message}`);
    if (!silent) await showAlert(error.message, 'Google Drive 동기화 실패');
    return null;
  } finally {
    cloudSyncBusy = false;
    armCloudSyncTimer();
  }
}

async function flushCloudSync() {
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  await waitForCloudSyncIdle();
  if (state.dataStorageMode !== 'drive') return true;
  if (!cloudSyncTracker.dirty) return true;
  if (!state.connectedEmail) throw new Error('Google Drive 저장 모드이지만 연결된 Google 계정이 없습니다.');
  while (cloudSyncTracker.dirty) {
    if (!await uploadCloudData({ silent: true })) throw new Error('Google Drive에 마지막 변경사항을 저장하지 못했습니다.');
  }
  return true;
}

async function applyCloudSnapshot(snapshot, file, expectedRevision, expectedContext, expectedLocalData) {
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = null;
  await Promise.resolve();
  if (cloudSyncTracker.capture() !== expectedRevision || !cloudSyncContextMatches(expectedContext)) return false;
  validateCloudSnapshot(snapshot, expectedContext.account);
  const verification = await withCloudNetworkLock(() => {
    if (cloudSyncTracker.capture() !== expectedRevision || !cloudSyncContextMatches(expectedContext)) return null;
    return sendRuntimeMessage({ type: 'cloud-sync-verify', expectedFile: file, expectedAccount: expectedContext.account });
  });
  if (!verification) return false;
  if (cloudSyncTracker.capture() !== expectedRevision || !cloudSyncContextMatches(expectedContext)) return false;
  file = verification.file;
  return withCloudStorageLock(async () => {
    const wasInert = document.body.inert;
    document.body.inert = true;
    const active = document.activeElement;
    if (active && typeof active.blur === 'function') active.blur();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await cloudStorageWriteTail;
    const currentLocalData = await collectSyncData();
    if (cloudSyncTracker.capture() !== expectedRevision
      || !cloudSyncContextMatches(expectedContext)
      || JSON.stringify(currentLocalData) !== JSON.stringify(expectedLocalData)) {
      document.body.inert = wasInert;
      return false;
    }
    const applyId = makeId();
    localCloudApplyIds.add(applyId);
    restoringWorkspace = true;
    cloudSyncApplying = true;
    let applied = false;
    try {
      await storage.set(CLOUD_APPLY_EPOCH_KEY, { id: applyId, phase: 'start', updatedAt: new Date().toISOString() });
      await storage.set('savedRosters', snapshot.data.savedRosters);
      await storage.set('templates', snapshot.data.templates);
      await storage.set('structureTemplates', snapshot.data.structureTemplates);
      await storage.set(WORKSPACE_DRAFT_KEY, snapshot.data.workspaceDraft || null);
      await saveCloudSyncMeta(file, snapshot.data);
      cloudSyncTracker.clear();
      applied = true;
    } finally {
      try {
        await storage.set(CLOUD_APPLY_EPOCH_KEY, {
          id: applyId,
          phase: applied ? 'complete' : 'abort',
          updatedAt: new Date().toISOString()
        });
      } catch (_) {}
      setTimeout(() => localCloudApplyIds.delete(applyId), 15_000);
      cloudSyncApplying = false;
      restoringWorkspace = false;
      if (!applied) document.body.inert = wasInert;
    }
    globalThis.location.reload();
    return true;
  });
}

async function initializeCloudSync({ interactive = false, firstActivation = false } = {}) {
  if (cloudSyncBusy || state.dataStorageMode !== 'drive') return;
  cloudSyncBusy = true;
  const initializationRevision = cloudSyncTracker.capture();
  const initializationContext = captureCloudSyncContext();
  renderCloudSyncStatus(interactive ? 'Google Drive 권한을 확인하고 있습니다…' : 'Google Drive 데이터를 확인하고 있습니다…');
  try {
    if (interactive) await withCloudNetworkLock(() => sendRuntimeMessage({ type: 'authorize-drive-sync', expectedAccount: initializationContext.account }));
    if (!cloudSyncContextMatches(initializationContext)) return;
    const remote = await withCloudNetworkLock(() => sendRuntimeMessage({ type: 'cloud-sync-download', expectedAccount: initializationContext.account }));
    if (!cloudSyncContextMatches(initializationContext)) return;
    let localData = normalizeCloudSyncData(await collectSyncData());
    if (!cloudSyncContextMatches(initializationContext)) return;
    if (cloudSyncTracker.capture() !== initializationRevision) {
      cloudSyncTracker.markDirty();
      const reconcileRevision = cloudSyncTracker.capture();
      localData = normalizeCloudSyncData(await collectSyncData());
      await reconcileCloudConflict({ remote, localData, expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive });
      return;
    }
    if (!remote.snapshot) {
      cloudSyncTracker.markDirty();
      cloudSyncBusy = false;
      await uploadCloudData({ silent: !interactive, expectedFile: { exists: false } });
      return;
    }
    validateCloudSnapshot(remote.snapshot, initializationContext.account);
    const remoteData = normalizeCloudSyncData(remote.snapshot.data);
    const metadataMatches = cloudSyncMetaMatchesFile(remote.file);
    const syncResolution = resolveCloudSyncState(metadataMatches, localData, remote.snapshot.data);
    if (syncResolution === 'clean') {
      if (!state.cloudSyncMeta?.baselineData || !state.cloudSyncMeta?.version || !state.cloudSyncMeta?.etag) {
        await saveCloudSyncMeta(remote.file, remoteData);
      }
      renderCloudSyncStatus();
      return;
    }
    if (syncResolution === 'upload-local') {
      // The Drive file has not changed since the last successful sync, so any
      // data difference came from this device (including a replaced renderer).
      cloudSyncTracker.markDirty();
      cloudSyncBusy = false;
      await uploadCloudData({ silent: !interactive, expectedFile: remote.file });
      return;
    }
    if (cloudSyncDataMatches(localData, remoteData)) {
      await saveCloudSyncMeta(remote.file, remoteData);
      cloudSyncTracker.clear();
      renderCloudSyncStatus();
      return;
    }
    const baseline = cloudSyncBaselineData();
    if ((baseline && cloudSyncDataMatches(localData, baseline)) || !hasLocalSyncData(localData)) {
      const applied = await applyCloudSnapshot(remote.snapshot, remote.file, initializationRevision, initializationContext, localData);
      if (!applied) {
        cloudSyncTracker.markDirty();
        const reconcileRevision = cloudSyncTracker.capture();
        await reconcileCloudConflict({ expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive });
      }
      return;
    }
    if (firstActivation && hasLocalSyncData(localData)) {
      const choice = await requestInput({
        title: '동기화 데이터 선택',
        label: '처음 사용할 데이터',
        message: '이 PC와 Google Drive에 모두 데이터가 있습니다.',
        defaultValue: 'cloud',
        options: [
          { value: 'cloud', text: 'Google Drive 데이터 사용' },
          { value: 'local', text: '이 PC 데이터를 Drive에 저장' }
        ]
      });
      if (!cloudSyncContextMatches(initializationContext)) return;
      if (!choice) {
        cloudSyncContextRevision += 1;
        state.dataStorageMode = 'local';
        await storage.set(DATA_STORAGE_MODE_KEY, 'local');
        renderCloudSyncStatus('동기화 선택을 취소해 이 PC 저장으로 돌아갔습니다.');
        return;
      }
      if (choice === 'local') {
        cloudSyncTracker.markDirty();
        const reconcileRevision = cloudSyncTracker.capture();
        await reconcileCloudConflict({ remote, localData, expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive, preference: 'local' });
        return;
      }
      if (cloudSyncTracker.capture() !== initializationRevision) {
        cloudSyncTracker.markDirty();
        const reconcileRevision = cloudSyncTracker.capture();
        localData = normalizeCloudSyncData(await collectSyncData());
        await reconcileCloudConflict({ remote, localData, expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive });
        return;
      }
      const applied = await applyCloudSnapshot(remote.snapshot, remote.file, initializationRevision, initializationContext, localData);
      if (!applied) {
        cloudSyncTracker.markDirty();
        const reconcileRevision = cloudSyncTracker.capture();
        await reconcileCloudConflict({ expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive });
      }
      return;
    }
    cloudSyncTracker.markDirty();
    const reconcileRevision = cloudSyncTracker.capture();
    await reconcileCloudConflict({ remote, localData, expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive });
  } catch (error) {
    if (['CLOUD_SYNC_CONFLICT', 'CLOUD_SYNC_BASELINE_REQUIRED'].includes(error?.code) && cloudSyncContextMatches(initializationContext)) {
      cloudSyncTracker.markDirty();
      const reconcileRevision = cloudSyncTracker.capture();
      const localData = normalizeCloudSyncData(await collectSyncData());
      try {
        await reconcileCloudConflict({ localData, expectedRevision: reconcileRevision, expectedContext: initializationContext, silent: !interactive });
        return;
      } catch (reconcileError) {
        error = reconcileError;
      }
    }
    if (firstActivation && state.dataStorageMode === 'drive') {
      cloudSyncContextRevision += 1;
      state.dataStorageMode = 'local';
      try { await storage.set(DATA_STORAGE_MODE_KEY, 'local'); } catch (_) {}
      renderCloudSyncStatus('동기화 확인에 실패해 이 PC 저장으로 돌아갔습니다.');
    } else {
      renderCloudSyncStatus(`동기화 대기 · ${error.message}`);
    }
    if (interactive) await showAlert(error.message, 'Google Drive 동기화');
  } finally {
    cloudSyncBusy = false;
    armCloudSyncTimer();
  }
}

function updateComposeState() {
  ensureRosterRowIds();
  updateActiveRosterText();
  refreshRecipientAttachmentOptions();
  const method = $('#sendMethod').value;
  const work = getCurrentWork();
  const rosterItems = work.items.filter((item) => item.type === 'roster');
  const recipientCount = rosterItems.filter((item) => item.email).length;
  const blankRowCount = rosterItems.length - recipientCount;
  const emptyCount = work.items.filter((item) => item.type === 'blank').length;

  $('#recipientBadge').textContent = `대상 ${recipientCount}명`;
  $('#labelField').hidden = method === '즉시 발송';
  $('#scheduleField').hidden = method !== '예약 발송';
  $('#emptyDraftControl').hidden = method !== '임시 저장';
  $('#emptyDraftCount').hidden = method !== '임시 저장' || !state.emptyDraftEnabled;

  if (method === '임시 저장') {
    const total = work.items.length;
    $('#composeAction').textContent = total ? `초안 ${total}개 저장` : '임시 저장';
    $('#composeHint').textContent = work.validation.errors[0] || (rosterItems.length
      ? `명단 ${rosterItems.length}행${blankRowCount ? ` 중 이메일 없는 ${blankRowCount}행 포함` : ''}${emptyCount ? ` + 빈 초안 ${emptyCount}개` : ''}`
      : (emptyCount ? `받는 사람 없는 빈 초안 ${emptyCount}개를 만듭니다.` : '명단을 선택하거나 빈 초안 기능을 켜주세요.'));
  } else if (method === '예약 발송') {
    $('#composeAction').textContent = '예약 발송 등록';
    const onlineMissing = !state.onlineSchedulerConfig?.url || !state.onlineSchedulerConfig?.secret || !state.onlineSchedulerConfig?.verifiedAt;
    $('#composeHint').textContent = work.validation.errors[0] || (onlineMissing
      ? '설정에서 Apps Script 주소와 연결 키를 입력하고 연결 테스트를 완료해주세요.'
      : `${recipientCount}명에게 온라인으로 예약합니다. Gmail 초안 저장 후 PC를 꺼도 발송됩니다.`);
  } else {
    $('#composeAction').textContent = '즉시 발송';
    $('#composeHint').textContent = work.validation.errors[0] || `${recipientCount}명에게 지금 바로 발송합니다.`;
  }
  $('#composeHint').classList.toggle('error-text', work.validation.errors.length > 0);
  $('#composeAction').disabled = composeAttachmentBusy || recipientFilesBusy || !work.validation.valid || (method === '예약 발송' && (!state.onlineSchedulerConfig?.url || !state.onlineSchedulerConfig?.secret || !state.onlineSchedulerConfig?.verifiedAt));
  renderComposeVariableStatus();
  scheduleWorkspaceSave();
}

function renderComposeVariableStatus() {
  const available = GmailFlowCore.getVariableNames(state.columns);
  const availableSet = new Set(available);
  const requested = GmailFlowCore.extractVariables($('#subject').value, $('#body').value, $('#postscript').value);
  const palette = $('#composeVariablePalette'); const status = $('#composeVariableStatus');
  palette.replaceChildren(...available.map((name) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'compose-variable-chip valid'; button.dataset.insertVariable = name; button.textContent = `{${name}}`; return button;
  }));
  if (!available.length) palette.innerHTML = '<span class="variable-empty">명단에 컬럼을 만들면 여기에 표시됩니다.</span>';
  status.replaceChildren(...requested.map((name) => {
    const chip = document.createElement('span'); chip.className = `compose-variable-chip ${availableSet.has(name) ? 'valid' : 'invalid'}`; chip.title = availableSet.has(name) ? '존재하는 명단 컬럼' : '명단에 없는 컬럼'; chip.textContent = `{${name}}`; return chip;
  }));
  if (!requested.length) status.innerHTML = '<span class="variable-empty">작성 내용에 사용된 {컬럼}이 없습니다.</span>';
}

function insertComposeVariable(name) {
  const target = $(`#${composeInsertionTarget}`) || $('#body'); const token = `{${name}}`;
  if (target.id === 'body' && flowRichEditors.get('body')?.active) { flowRichEditors.get('body').insert(token); return; }
  target.focus(); const start = target.selectionStart ?? target.value.length; const end = target.selectionEnd ?? start;
  target.setRangeText(token, start, end, 'end'); target.dispatchEvent(new Event('input', { bubbles: true }));
}

function hideVariableAutocomplete() {
  const previousTarget = variableAutocompleteState?.target;
  variableAutocompleteState = null;
  const menu = $('#variableAutocomplete');
  if (previousTarget) { previousTarget.setAttribute('aria-expanded', 'false'); previousTarget.removeAttribute('aria-activedescendant'); }
  menu.hidden = true;
  menu.replaceChildren();
}

function variableCaretPosition(target, caret) {
  const rect = target.getBoundingClientRect();
  const style = getComputedStyle(target);
  const mirror = document.createElement('div');
  const properties = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'];
  properties.forEach((property) => { mirror.style[property] = style[property]; });
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', pointerEvents: 'none', whiteSpace: target.tagName === 'INPUT' ? 'pre' : 'pre-wrap', overflowWrap: 'break-word',
    left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, minHeight: `${rect.height}px`
  });
  mirror.textContent = target.value.slice(0, caret);
  const marker = document.createElement('span'); marker.textContent = '\u200b'; mirror.append(marker); document.body.append(mirror);
  const markerRect = marker.getBoundingClientRect(); const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.35;
  const position = { left: markerRect.left - target.scrollLeft, top: markerRect.top - target.scrollTop + lineHeight + 3 };
  mirror.remove();
  return position;
}

function applyVariableAutocomplete(name) {
  const current = variableAutocompleteState; if (!current) return;
  if (current.range) {
    const { target, range } = current;
    if (!target.contains(range.commonAncestorContainer)) { hideVariableAutocomplete(); return; }
    hideVariableAutocomplete(); target.focus();
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.execCommand('insertText', false, `{${name}}`); return;
  }
  const target = current.target; const end = target.selectionEnd ?? current.caret;
  target.setRangeText(`{${name}}`, current.start, end, 'end');
  hideVariableAutocomplete(); target.focus(); target.dispatchEvent(new Event('input', { bubbles: true }));
}

function renderVariableAutocomplete(target) {
  const menu = $('#variableAutocomplete');
  if (target.hidden) return;
  const selection = target.isContentEditable ? getSelection() : null;
  if (target.isContentEditable && (!selection?.rangeCount || !selection.isCollapsed || selection.anchorNode?.nodeType !== Node.TEXT_NODE || !target.contains(selection.anchorNode))) { hideVariableAutocomplete(); return; }
  const caret = selection ? selection.anchorOffset : (target.selectionStart ?? target.value.length);
  if (!selection && (target.selectionEnd ?? caret) !== caret) { hideVariableAutocomplete(); return; }
  const text = selection ? selection.anchorNode.textContent : target.value;
  const match = text.slice(0, caret).match(/\{([^{}\r\n]*)$/);
  if (!match) { hideVariableAutocomplete(); return; }
  const query = match[1].trim().toLocaleLowerCase('ko-KR');
  const available = GmailFlowCore.getVariableNames(state.columns);
  const starts = available.filter((name) => name.toLocaleLowerCase('ko-KR').startsWith(query));
  const contains = available.filter((name) => !starts.includes(name) && name.toLocaleLowerCase('ko-KR').includes(query));
  const items = [...starts, ...contains];
  if (variableAutocompleteState?.target && variableAutocompleteState.target !== target) { variableAutocompleteState.target.setAttribute('aria-expanded', 'false'); variableAutocompleteState.target.removeAttribute('aria-activedescendant'); }
  variableAutocompleteState = { target, start: caret - match[0].length, caret, items, index: 0 };
  if (selection) {
    const range = selection.getRangeAt(0).cloneRange();
    range.setStart(selection.anchorNode, caret - match[0].length);
    variableAutocompleteState.range = range;
  }
  if (items.length) {
    menu.replaceChildren(...items.map((name, index) => {
      const button = document.createElement('button'); button.type = 'button'; button.id = `${target.id}-variable-option-${index}`; button.role = 'option'; button.dataset.variableAutocomplete = name; button.classList.toggle('active', index === 0); button.setAttribute('aria-selected', String(index === 0));
      const token = document.createElement('span'); token.textContent = `{${name}}`; const hint = document.createElement('small'); hint.textContent = index === 0 ? 'Enter' : '선택'; button.append(token, hint); return button;
    }));
  } else menu.innerHTML = '<div class="variable-autocomplete-empty">일치하는 명단 컬럼이 없습니다.</div>';
  target.setAttribute('aria-expanded', 'true'); if (items.length) target.setAttribute('aria-activedescendant', `${target.id}-variable-option-0`); else target.removeAttribute('aria-activedescendant');
  const caretRect = selection?.getRangeAt(0).getBoundingClientRect();
  const point = caretRect ? { left: caretRect.left, top: caretRect.bottom + 4 } : variableCaretPosition(target, caret); menu.hidden = false;
  const width = Math.min(360, Math.max(190, menu.offsetWidth));
  menu.style.left = `${Math.max(8, Math.min(point.left, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(point.top, innerHeight - Math.min(menu.scrollHeight, 220) - 8))}px`;
}

function moveVariableAutocomplete(step) {
  const current = variableAutocompleteState; if (!current?.items.length) return;
  current.index = (current.index + step + current.items.length) % current.items.length;
  $$('#variableAutocomplete [data-variable-autocomplete]').forEach((button, index) => { button.classList.toggle('active', index === current.index); button.setAttribute('aria-selected', String(index === current.index)); if (index === current.index) { current.target.setAttribute('aria-activedescendant', button.id); button.scrollIntoView({ block: 'nearest' }); } });
}

function renderPreviewItem(index) {
  const work = getCurrentWork();
  const item = work.items[index];
  if (!item) return;
  $('#previewMeta').textContent = item.type === 'blank'
    ? `추가 빈 초안 ${index - work.items.filter((entry) => entry.type === 'roster').length + 1}`
    : `명단 ${item.rowNumber}행 · ${item.email || '받는 사람 없음'}`;
  if (state.attachments.length) $('#previewMeta').textContent += ` · 첨부 ${state.attachments.length}개`;
  $('#previewTo').textContent = `받는 사람: ${item.email || '없음'}`;
  $('#previewSubject').textContent = item.subject || '(제목 없음)';
  renderFlowMailBody($('#previewBody'), item);
}

async function openPersonalizedPreview() {
  const work = getCurrentWork();
  if (!work.items.length) {
    await showAlert(work.validation.errors[0] || '미리 볼 대상이 없습니다.');
    return;
  }
  const selector = $('#previewRecipient');
  selector.replaceChildren(...work.items.map((item, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = item.type === 'blank'
      ? `빈 초안 ${index - work.items.filter((entry) => entry.type === 'roster').length + 1}`
      : `${item.rowNumber}행 · ${item.email || '받는 사람 없음'}`;
    return option;
  }));
  $('#previewRecipientField').hidden = work.items.length === 1;
  renderPreviewItem(0);
  $('#previewDialog').showModal();
}

function renderRoster() {
  const head = $('#rosterHead');
  const body = $('#rosterBody');
  const letterRow = document.createElement('tr');
  const headerRow = document.createElement('tr');
  const stateLetter = document.createElement('th');
  stateLetter.className = 'row-state-heading';
  stateLetter.title = '행 임시 제외 상태';
  letterRow.append(stateLetter);
  const selectAllCorner = configureSheetSelector(document.createElement('th'), '명단 표 전체 선택');
  selectAllCorner.className = 'row-number sheet-selector';
  selectAllCorner.dataset.selectAll = 'true';
  selectAllCorner.title = '전체 표 선택';
  letterRow.append(selectAllCorner);
  const stateHeader = document.createElement('th');
  stateHeader.className = 'row-state-heading';
  stateHeader.textContent = '상태';
  headerRow.append(stateHeader);
  const headerCorner = document.createElement('th');
  headerCorner.className = 'row-number';
  headerRow.append(headerCorner);

  state.columns.forEach((column, index) => {
    const letter = configureSheetSelector(document.createElement('th'), `${columnLetter(index)}열 전체 선택`);
    letter.textContent = columnLetter(index);
    letter.className = 'sheet-selector column-letter';
    letter.dataset.selectColumn = String(index);
    letter.title = `${columnLetter(index)}열 전체 선택`;
    letterRow.append(letter);

    const th = document.createElement('th');
    th.className = 'sheet-grid-cell header-data-cell';
    th.dataset.sheetRow = '-1';
    th.dataset.sheetColumn = String(index);
    th.tabIndex = 0;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'column-header';
    button.dataset.columnId = column.id;
    button.title = '드래그하여 선택 · 더블클릭하여 컬럼 수정';
    button.textContent = `${column.name}${column.role === 'email' ? ' · 수신 이메일' : ''}`;
    th.append(button);
    headerRow.append(th);
  });

  const plusLetter = document.createElement('th');
  plusLetter.textContent = columnLetter(state.columns.length);
  letterRow.append(plusLetter);
  const plusHeader = document.createElement('th');
  plusHeader.innerHTML = '<button id="addColumn" class="add-column" type="button">＋ 컬럼</button>';
  headerRow.append(plusHeader);
  head.replaceChildren(letterRow, headerRow);

  const visibleRows = Math.max(state.rows.length + 2, rosterVisibleRowFloor);
  const fragment = document.createDocumentFragment();
  for (let rowIndex = 0; rowIndex < visibleRows; rowIndex += 1) {
    const tr = document.createElement('tr');
    const row = state.rows[rowIndex];
    const excluded = row?.__workspaceActive === false;
    if (excluded) tr.classList.add('roster-row-excluded');
    const rowState = document.createElement('td');
    rowState.className = 'row-state-cell';
    if (row) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'row-state-toggle';
      toggle.dataset.toggleRosterRow = String(rowIndex);
      toggle.textContent = excluded ? '↺' : '—';
      toggle.title = excluded ? '이 사람을 다시 포함' : '이 사람을 임시 제외';
      toggle.setAttribute('aria-label', toggle.title);
      rowState.append(toggle);
    }
    tr.append(rowState);
    const rowNumber = configureSheetSelector(document.createElement('td'), `${rowIndex + 1}행 전체 선택`);
    rowNumber.className = 'row-number sheet-selector';
    rowNumber.textContent = String(rowIndex + 1);
    rowNumber.dataset.selectRow = String(rowIndex);
    rowNumber.title = `${rowIndex + 1}행 전체 선택`;
    tr.append(rowNumber);
    state.columns.forEach((column, columnIndex) => {
      const td = document.createElement('td');
      td.className = 'data-cell';
      td.dataset.rowIndex = String(rowIndex);
      td.dataset.columnIndex = String(columnIndex);
      td.dataset.sheetRow = String(rowIndex);
      td.dataset.sheetColumn = String(columnIndex);
      const input = document.createElement('input');
      input.className = 'cell-input';
      input.dataset.rowIndex = String(rowIndex);
      input.dataset.columnId = column.id;
      input.dataset.columnIndex = String(columnIndex);
      input.setAttribute('aria-label', `${rowIndex + 1}행 ${columnLetter(columnIndex)}열 ${column.name}`);
      input.value = state.rows[rowIndex]?.[column.id] || '';
      input.readOnly = excluded;
      if (excluded) input.title = '임시 제외된 잠금 행입니다. 왼쪽의 ↺ 버튼으로 복원하면 편집할 수 있습니다.';
      td.append(input);
      tr.append(td);
    });
    const trailingCell = document.createElement('td');
    trailingCell.className = 'data-cell';
    if (state.columns.length === 0) {
      trailingCell.classList.add('empty-roster-cell');
      if (rowIndex === 0) {
        const pasteAnchor = document.createElement('div');
        pasteAnchor.className = 'empty-roster-paste-anchor';
        pasteAnchor.dataset.pasteAnchor = 'true';
        pasteAnchor.tabIndex = 0;
        pasteAnchor.setAttribute('role', 'note');
        pasteAnchor.setAttribute('aria-label', '컬럼을 먼저 추가하세요. 표는 이 영역을 선택한 뒤 Ctrl+V로 붙여넣을 수 있습니다.');
        pasteAnchor.textContent = '컬럼을 먼저 추가하세요 · 표 붙여넣기는 Ctrl+V';
        trailingCell.append(pasteAnchor);
      }
    }
    tr.append(trailingCell);
    fragment.append(tr);
  }
  const addRow = document.createElement('tr');
  addRow.className = 'sheet-add-row';
  const addRowState = document.createElement('td');
  addRowState.className = 'row-state-cell';
  const addRowControl = document.createElement('td');
  addRowControl.className = 'row-number';
  const addRowButton = document.createElement('button');
  addRowButton.id = 'addRosterRow';
  addRowButton.type = 'button';
  addRowButton.className = 'add-row-button';
  addRowButton.textContent = '＋';
  addRowButton.title = '빈 행 하나 추가';
  addRowButton.setAttribute('aria-label', '빈 행 하나 추가');
  addRowControl.append(addRowButton);
  const addRowLabel = document.createElement('td');
  addRowLabel.className = 'add-row-label';
  addRowLabel.colSpan = Math.max(1, state.columns.length + 1);
  addRowLabel.textContent = '행 추가';
  addRow.append(addRowState, addRowControl, addRowLabel);
  fragment.append(addRow);
  body.replaceChildren(fragment);
  updateCellSelection();
  updateRosterStatus();
}

function updateCellSelection() {
  $$('#rosterTable .selected-cell, #rosterTable .selection-anchor, #rosterTable .selected-selector').forEach((cell) => cell.classList.remove('selected-cell', 'selection-anchor', 'selected-selector'));
  $$('#rosterTable .sheet-selector').forEach((cell) => cell.setAttribute('aria-pressed', 'false'));
  if (!cellSelection) return;
  const minRow = Math.min(cellSelection.startRow, cellSelection.endRow);
  const maxRow = Math.max(cellSelection.startRow, cellSelection.endRow);
  const minColumn = Math.min(cellSelection.startColumn, cellSelection.endColumn);
  const maxColumn = Math.max(cellSelection.startColumn, cellSelection.endColumn);
  const singleDataCell = cellSelection.mode === 'cells' && minRow === maxRow && minColumn === maxColumn && minRow >= 0;
  $$('#rosterTable [data-sheet-row][data-sheet-column]').forEach((cell) => {
    const row = Number(cell.dataset.sheetRow);
    const column = Number(cell.dataset.sheetColumn);
    if (!singleDataCell && row >= minRow && row <= maxRow && column >= minColumn && column <= maxColumn) cell.classList.add('selected-cell');
    if (row === cellSelection.startRow && column === cellSelection.startColumn) cell.classList.add('selection-anchor');
  });
  $$('#rosterHead [data-select-column]').forEach((cell) => {
    const column = Number(cell.dataset.selectColumn);
    if (cellSelection.mode === 'column' && column >= minColumn && column <= maxColumn) { cell.classList.add('selected-selector'); cell.setAttribute('aria-pressed', 'true'); }
  });
  $$('#rosterBody [data-select-row]').forEach((cell) => {
    const row = Number(cell.dataset.selectRow);
    if (cellSelection.mode === 'row' && row >= minRow && row <= maxRow) { cell.classList.add('selected-selector'); cell.setAttribute('aria-pressed', 'true'); }
  });
  if (cellSelection.mode === 'all') { const all = $('#rosterHead [data-select-all]'); all?.classList.add('selected-selector'); all?.setAttribute('aria-pressed', 'true'); }
}

function rosterPointerTarget(event) {
  const hasViewportPoint = Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && (event.clientX !== 0 || event.clientY !== 0);
  if (!hasViewportPoint || typeof document.elementFromPoint !== 'function') return event.target;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  return hit?.closest?.('#rosterTable') ? hit : null;
}

function selectionBounds() {
  if (!cellSelection || !state.columns.length) return null;
  return {
    minRow: Math.max(-1, Math.min(cellSelection.startRow, cellSelection.endRow)),
    maxRow: Math.max(cellSelection.startRow, cellSelection.endRow),
    minColumn: Math.max(0, Math.min(cellSelection.startColumn, cellSelection.endColumn)),
    maxColumn: Math.min(state.columns.length - 1, Math.max(cellSelection.startColumn, cellSelection.endColumn))
  };
}

function isMultiCellSelection() {
  const bounds = selectionBounds();
  return Boolean(bounds && (cellSelection?.mode !== 'cells' || bounds.minRow !== bounds.maxRow || bounds.minColumn !== bounds.maxColumn));
}

function selectedMatrix() {
  const bounds = selectionBounds();
  if (!bounds) return [];
  const matrix = [];
  for (let row = bounds.minRow; row <= bounds.maxRow; row += 1) {
    matrix.push(Array.from({ length: bounds.maxColumn - bounds.minColumn + 1 }, (_, offset) => {
      const column = state.columns[bounds.minColumn + offset];
      return row === -1 ? column.name : String(state.rows[row]?.[column.id] || '');
    }));
  }
  return matrix;
}

function quoteClipboardCell(value) {
  const text = String(value ?? '');
  return /[\t\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function selectedTsv(matrix = selectedMatrix()) {
  return matrix.map((row) => row.map(quoteClipboardCell).join('\t')).join('\r\n');
}

function selectedHtml(matrix = selectedMatrix()) {
  return `<table>${matrix.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</table>`;
}

function isRosterRowLocked(rowIndex) {
  return state.rows[rowIndex]?.__workspaceActive === false;
}

function lockedRosterRowCount() {
  return state.rows.filter((row) => row.__workspaceActive === false).length;
}

function blockLockedRosterReplacement() {
  const count = lockedRosterRowCount();
  if (!count) return false;
  updateRosterStatus(`임시 제외된 ${count}개 행은 잠겨 있습니다. 먼저 ↺로 복원한 뒤 전체 명단을 교체하세요.`);
  void showAlert(`임시 제외된 ${count}개 행은 삭제하거나 덮어쓸 수 없습니다.\n행 왼쪽의 ↺ 버튼으로 복원한 뒤 다시 시도해주세요.`, '잠긴 명단 행');
  return true;
}

function clearSelectedData() {
  const bounds = selectionBounds();
  if (!bounds) return false;
  pushRosterHistory();
  let protectedRows = 0;
  for (let row = Math.max(0, bounds.minRow); row <= bounds.maxRow; row += 1) {
    if (isRosterRowLocked(row)) { protectedRows += 1; continue; }
    state.columns.slice(bounds.minColumn, bounds.maxColumn + 1).forEach((column) => {
      if (state.rows[row]) state.rows[row][column.id] = '';
    });
  }
  while (state.rows.length && !rowHasRosterData(state.rows.at(-1))) state.rows.pop();
  renderRoster();
  updateComposeState();
  updateRosterStatus(protectedRows ? `선택 영역을 비웠습니다. 잠긴 ${protectedRows}개 행은 그대로 유지했습니다.` : '선택한 데이터 셀을 비웠습니다. 컬럼 이름은 유지됩니다.');
  return true;
}

function updateRosterStatus(message = '') {
  const dataRows = state.rows.filter(rowHasRosterData);
  const includedCount = dataRows.filter((row) => row.__workspaceActive !== false).length;
  const excludedCount = dataRows.length - includedCount;
  $('#rosterStats').textContent = excludedCount ? `현재 ${includedCount}명이 포함되어 있고 ${excludedCount}명은 잠겨 있습니다.` : `현재 ${includedCount}명이 포함되어 있습니다.`;
  $('#rosterMessage').textContent = message || (state.columns.length ? '셀·컬럼 헤더·행 번호를 드래그하고 Ctrl+C로 복사할 수 있습니다. 컬럼 수정은 헤더를 더블클릭하세요.' : '첫 컬럼을 추가하거나 표를 붙여넣으세요.');
  const saveRosterButton = $('#saveRoster');
  if (saveRosterButton) saveRosterButton.disabled = dataRows.length === 0;
  const saveStructureButton = $('[data-structure-action="save"]');
  if (saveStructureButton) saveStructureButton.disabled = state.columns.length === 0;
  const saveFilteredButton = $('#saveFilteredRoster');
  if (saveFilteredButton) saveFilteredButton.disabled = includedCount === 0;
  $('#useRoster').disabled = dataRows.length === 0;
  $('#rosterUndo').disabled = rosterHistory.length === 0;
  $('#rosterRedo').disabled = rosterFuture.length === 0;
}

function rosterSnapshot() { return JSON.stringify({ columns: state.columns, rows: state.rows, activeRosterName: state.activeRosterName, activeStructureTemplateId: state.activeStructureTemplateId }); }
function pushRosterHistory() { rosterHistory.push(rosterSnapshot()); if (rosterHistory.length > 80) rosterHistory.shift(); rosterFuture = []; }
function restoreRosterSnapshot(snapshot) { const value = JSON.parse(snapshot); state.columns = value.columns || []; state.rows = value.rows || []; state.activeRosterName = value.activeRosterName || ''; state.activeStructureTemplateId = value.activeStructureTemplateId || ''; cellSelection = null; renderRoster(); updateComposeState(); }
function undoRoster() { if (!rosterHistory.length) return; rosterFuture.push(rosterSnapshot()); restoreRosterSnapshot(rosterHistory.pop()); updateRosterStatus('명단 편집을 실행 취소했습니다.'); }
function redoRoster() { if (!rosterFuture.length) return; rosterHistory.push(rosterSnapshot()); restoreRosterSnapshot(rosterFuture.pop()); updateRosterStatus('명단 편집을 다시 실행했습니다.'); }

function editRosterSelection(action, columnName = '새 컬럼') {
  const bounds = selectionBounds(); if (!bounds && action !== 'insert-row') return false; pushRosterHistory();
  if (action === 'fill-down') {
    for (let col = bounds.minColumn; col <= bounds.maxColumn; col += 1) { const value = state.rows[Math.max(0, bounds.minRow)]?.[state.columns[col].id] || ''; for (let row = Math.max(0, bounds.minRow + 1); row <= bounds.maxRow; row += 1) { while (state.rows.length <= row) state.rows.push({}); if (!isRosterRowLocked(row)) state.rows[row][state.columns[col].id] = value; } }
  } else if (action === 'insert-row') state.rows.splice(Math.max(0, bounds?.minRow || 0), 0, {});
  else if (action === 'delete-rows') {
    for (let row = bounds.maxRow; row >= Math.max(0, bounds.minRow); row -= 1) if (!isRosterRowLocked(row)) state.rows.splice(row, 1);
  }
  else if (action === 'insert-column') { const index = bounds.minColumn; const column = { id: makeId(), name: columnName, role: 'variable' }; state.columns.splice(index, 0, column); state.rows.forEach((row) => { row[column.id] = ''; }); }
  else if (action === 'delete-columns') {
    if (lockedRosterRowCount()) { rosterHistory.pop(); blockLockedRosterReplacement(); return false; }
    const removed = state.columns.splice(bounds.minColumn, bounds.maxColumn - bounds.minColumn + 1); state.rows.forEach((row) => removed.forEach((column) => delete row[column.id]));
  }
  cellSelection = null; renderRoster(); updateComposeState(); updateRosterStatus('명단 시트 작업을 적용했습니다.'); return true;
}

function addColumn(name, role = 'variable') {
  const clean = String(name || '').trim().replace(/[{}]/g, '');
  if (!clean) return;
  pushRosterHistory();
  state.columns.push({ id: makeId(), name: clean, role });
  state.activeStructureTemplateId = '';
  renderRoster();
  updateComposeState();
  setTimeout(() => $('#rosterBody .cell-input')?.focus(), 0);
}

function classifyPastedValue(value) {
  const text = String(value || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return 'email';
  if (/^\+?[\d\s()-]{7,}$/.test(text)) return 'phone';
  if (/^https?:\/\//i.test(text)) return 'url';
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(text)) return 'date';
  if (/^-?[\d,.]+$/.test(text)) return 'number';
  return 'text';
}

function inferVerticalRecords(rows) {
  if (rows.length < 4 || !rows.every((row) => row.length === 1 && String(row[0] || '').trim())) return rows;
  const values = rows.map((row) => String(row[0] || '').trim());
  let best = null;
  for (let width = 2; width <= Math.min(12, Math.floor(values.length / 2)); width += 1) {
    if (values.length % width !== 0) continue;
    const recordCount = values.length / width;
    if (recordCount < 2) continue;
    let matches = 0;
    for (let column = 0; column < width; column += 1) {
      const kinds = Array.from({ length: recordCount }, (_, row) => classifyPastedValue(values[row * width + column]));
      const majority = Math.max(...[...new Set(kinds)].map((kind) => kinds.filter((value) => value === kind).length));
      matches += majority;
    }
    const consistency = matches / values.length;
    const score = consistency + Math.min(recordCount, 5) * 0.01 - width * 0.0001;
    if (consistency >= 0.82 && (!best || score > best.score)) best = { width, recordCount, score };
  }
  if (!best) return rows;

  const records = Array.from({ length: best.recordCount }, (_, rowIndex) =>
    values.slice(rowIndex * best.width, (rowIndex + 1) * best.width));
  let textIndex = 0;
  let emailIndex = 0;
  const headers = Array.from({ length: best.width }, (_, columnIndex) => {
    const columnValues = records.map((record) => record[columnIndex]);
    const kind = classifyPastedValue(columnValues[0]);
    if (kind === 'email') {
      emailIndex += 1;
      const duplicatesEarlierEmail = Array.from({ length: columnIndex }, (_, earlierIndex) => earlierIndex)
        .some((earlierIndex) => records.every((record) => record[earlierIndex] === record[columnIndex] && classifyPastedValue(record[earlierIndex]) === 'email'));
      return duplicatesEarlierEmail ? '아이디' : (emailIndex === 1 ? '이메일' : `이메일${emailIndex}`);
    }
    if (kind === 'phone') return '전화번호';
    if (kind === 'date') return '날짜';
    if (kind === 'url') return '링크';
    if (kind === 'number') return '숫자';
    textIndex += 1;
    return textIndex === 1 ? '이름' : `텍스트${textIndex}`;
  });
  return [headers, ...records];
}

function parseDelimited(text) {
  let normalized = String(text || '').replace(/\r\n?/g, '\n').trimEnd();
  if (!normalized) return [];
  if (!normalized.includes('\t') && !normalized.includes(',') && /\S[ ]{2,}\S/.test(normalized)) {
    normalized = normalized
      .split('\n')
      .map((line) => line.trim().split(/[ ]{2,}/).join('\t'))
      .join('\n');
  }
  const delimiter = normalized.includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === '"') {
      if (quoted && normalized[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) { row.push(cell); cell = ''; }
    else if (char === '\n' && !quoted) { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += char;
  }
  row.push(cell);
  rows.push(row);
  return inferVerticalRecords(rows);
}

async function readDelimitedFile(file) {
  if (Number(file?.size || 0) > 20 * 1024 * 1024) throw new Error('CSV·TSV 파일은 20MB 이하만 가져올 수 있습니다. 필요한 행만 새 파일로 저장한 뒤 다시 시도해주세요.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (_) {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}

function applyTable(matrix, trackHistory = true) {
  if (!matrix.length) return;
  if (blockLockedRosterReplacement()) return false;
  if (trackHistory) pushRosterHistory();
  const width = Math.max(...matrix.map((row) => row.length));
  const first = matrix[0].map((value) => String(value || '').trim());
  const dataLike = (value) => /@|https?:\/\/|^\+?[\d\s()-]{7,}$|^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(value);
  const looksLikeHeader = first.filter(Boolean).length === width
    && new Set(first.map((value) => value.toLowerCase())).size === width
    && !first.some(dataLike);
  const headers = looksLikeHeader ? first : Array.from({ length: width }, (_, index) => `컬럼${index + 1}`);
  const dataRows = looksLikeHeader ? matrix.slice(1) : matrix;
  const inferredEmailIndex = dataRows.length
    ? Array.from({ length: width }, (_, index) => dataRows.filter((row) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row[index] || '').trim())).length)
      .findIndex((matches) => matches > 0 && matches >= Math.ceil(dataRows.length / 2))
    : -1;
  state.columns = headers.map((name, index) => ({
    id: makeId(),
    name: inferredEmailIndex === index && !looksLikeHeader ? '이메일' : (name || `컬럼${index + 1}`),
    role: /^(이메일|메일|email|e-mail|email address)$/i.test(name) || inferredEmailIndex === index ? 'email' : 'variable'
  }));
  state.activeRosterName = '';
  state.activeStructureTemplateId = '';
  $('#rosterContext').textContent = '새 명단 · 연결된 명단 템플릿 없음';
  state.rows = dataRows.filter((row) => row.some((value) => String(value || '').trim())).map((row) => {
    const record = {};
    state.columns.forEach((column, index) => { record[column.id] = row[index] || ''; });
    return record;
  });
  renderRoster();
  updateRosterStatus(`${width}열 × ${state.rows.length}행 구조를 자동 생성했습니다.`);
  updateComposeState();
}

function applyMatrixAt(matrix, startRow, startColumn, trackHistory = true) {
  if (!matrix.length) return;
  if (trackHistory) pushRosterHistory();
  const width = Math.max(...matrix.map((row) => row.length));
  while (state.columns.length < startColumn + width) {
    const index = state.columns.length;
    state.columns.push({ id: makeId(), name: `컬럼${index + 1}`, role: 'variable' });
  }
  matrix.forEach((values, rowOffset) => {
    const rowIndex = startRow + rowOffset;
    while (state.rows.length <= rowIndex) state.rows.push({});
    if (isRosterRowLocked(rowIndex)) return;
    values.forEach((value, columnOffset) => {
      const column = state.columns[startColumn + columnOffset];
      state.rows[rowIndex][column.id] = value;
    });
  });
  if (!state.columns.some((column) => column.role === 'email')) {
    const emailOffset = Array.from({ length: width }, (_, index) => matrix.filter((row) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row[index] || '').trim())).length)
      .findIndex((matches) => matches > 0 && matches >= Math.ceil(matrix.length / 2));
    if (emailOffset >= 0) {
      const emailColumn = state.columns[startColumn + emailOffset];
      emailColumn.role = 'email';
      if (/^컬럼\d+$/.test(emailColumn.name)) emailColumn.name = '이메일';
    }
  }
  while (state.rows.length && !rowHasRosterData(state.rows.at(-1))) state.rows.pop();
  renderRoster();
  updateRosterStatus(`${matrix.length}행 × ${width}열을 셀에 붙여넣었습니다.`);
  updateComposeState();
}

async function refreshSharedRosterSources() {
  if (launchParams.get('workspace') !== '1' || !globalThis.gmailFlowDesktop?.listSharedRosters) return false;
  const sources = await globalThis.gmailFlowDesktop.listSharedRosters(workspaceProjectId || undefined);
  projectRosterSource = sources?.projectRoster || null;
  state.savedRosters = Array.isArray(sources?.savedRosters) ? sources.savedRosters : [];
  renderRosterQuickMenu();
  renderSavedRosters();
  return true;
}

async function persistNamedRoster(item) {
  ensureRosterRowIds(item?.rows);
  if (launchParams.get('workspace') === '1' && globalThis.gmailFlowDesktop?.saveSharedRoster) {
    const result = await globalThis.gmailFlowDesktop.saveSharedRoster(item);
    const saved = result?.roster;
    if (!saved) throw new Error('공용 명단 저장 결과를 확인하지 못했습니다.');
    const index = state.savedRosters.findIndex((roster) => roster.id === saved.id);
    if (index >= 0) state.savedRosters[index] = saved; else state.savedRosters.unshift(saved);
    return saved;
  }
  const index = state.savedRosters.findIndex((roster) => roster.id === item.id);
  if (index >= 0) state.savedRosters[index] = item; else state.savedRosters.unshift(item);
  await storage.set('savedRosters', state.savedRosters);
  return item;
}

async function importSharedRoster() {
  try {
    await refreshSharedRosterSources();
    const options = [];
    if (projectRosterSource?.rows?.length) options.push({ value: `project:${projectRosterSource.id}`, text: `현재 프로젝트 명단 · ${projectRosterSource.name} · ${projectRosterSource.rows.length}명` });
    state.savedRosters.forEach((roster) => options.push({ value: `saved:${roster.id}`, text: `저장 명단 · ${roster.name} · ${roster.rows.length}명` }));
    if (!options.length) { await showAlert('가져올 프로젝트 명단이나 저장 명단이 없습니다. 먼저 명단 준비에서 명단을 저장해주세요.', '가져올 명단 없음'); return; }
    const selected = await requestInput({ title: '명단 가져오기', label: '사용할 명단', message: '현재 작업에 사용할 명단을 선택하세요. 원본 명단은 변경되지 않습니다.', options, defaultValue: options[0].value });
    if (!selected) return;
    const roster = selected.startsWith('project:') ? projectRosterSource : state.savedRosters.find((item) => `saved:${item.id}` === selected);
    if (!roster) throw new Error('선택한 명단을 찾지 못했습니다.');
    loadRosterIntoEditor(roster);
    updateRosterStatus(`“${roster.name}” ${roster.rows.length}명을 현재 작업에 가져왔습니다.`);
    await flushWorkspaceSave();
  } catch (error) {
    await showAlert(error.message, '명단을 가져오지 못했습니다');
  }
}

async function saveCurrentRoster() {
  const name = await requestTextInput({ title: '명단 저장', label: '명단 이름', defaultValue: state.activeRosterName || '새 명단', maxLength: 100 });
  if (!name?.trim()) return;
  ensureRosterRowIds();
  const now = new Date().toISOString();
  const item = {
    id: makeId(),
    name: name.trim(),
    columns: structuredClone(state.columns),
    rows: structuredClone(state.rows),
    linkedTemplateId: state.activeTemplateId,
    linkedStructureTemplateId: state.activeStructureTemplateId,
    createdAt: now,
    updatedAt: now
  };
  const saved = await persistNamedRoster(item);
  state.activeRosterName = saved.name;
  $('#rosterContext').textContent = `저장된 명단: ${saved.name}`;
  updateActiveRosterText();
  renderRosterQuickMenu();
  renderSavedRosters();
}

async function saveFilteredRoster() {
  ensureRosterRowIds();
  const includedRows = state.rows.filter((row) => row.__workspaceActive !== false && rowHasRosterData(row));
  if (!includedRows.length) return;
  const defaultName = state.activeRosterName ? `${state.activeRosterName} 복사본` : '새 명단';
  const name = await requestTextInput({ title: '명단 저장', label: '새 명단 이름', defaultValue: defaultName, maxLength: 100 });
  if (!name?.trim()) return;
  const now = new Date().toISOString();
  const rows = structuredClone(includedRows).map((row) => ({ ...row, __workspaceActive: true }));
  const item = {
    id: makeId(),
    name: name.trim(),
    columns: structuredClone(state.columns),
    rows,
    linkedTemplateId: state.activeTemplateId,
    linkedStructureTemplateId: state.activeStructureTemplateId,
    createdAt: now,
    updatedAt: now
  };
  await persistNamedRoster(item);
  renderRosterQuickMenu();
  renderSavedRosters();
  updateRosterStatus(`현재 포함된 ${rows.length}명을 “${item.name}” 명단으로 저장했습니다.${state.rows.length !== rows.length ? ` 임시 제외 ${state.rows.length - rows.length}명은 저장하지 않았습니다.` : ''}`);
}

async function syncWorkspaceRoster(message = '') {
  if (!workspaceRosterManagerMode || !globalThis.gmailFlowDesktop?.saveWorkspaceRoster) return;
  ensureRosterRowIds();
  await globalThis.gmailFlowDesktop.saveWorkspaceRoster(workspaceProjectId, { columns: state.columns, rows: state.rows, name: state.activeRosterName || '현재 명단' });
  if (message) updateRosterStatus(message);
}

function renderSavedRosters() {
  const container = $('#savedRosterItems');
  if (!state.savedRosters.length) {
    container.innerHTML = '<div class="empty-state">저장된 명단이 없습니다.</div>';
    return;
  }
  container.replaceChildren(...state.savedRosters.map((roster) => {
    const button = document.createElement('button');
    button.className = 'list-row';
    button.type = 'button';
    button.dataset.rosterId = roster.id;
    button.innerHTML = `<span>${escapeHtml(roster.name)}</span><span class="muted">${roster.rows.length}명</span>`;
    return button;
  }));
}

function renderRosterQuickMenu() {
  const container = $('#rosterQuickMenu');
  const items = state.savedRosters.slice(0, 5).map((roster) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.quickRosterId = roster.id;
    button.setAttribute('role', 'menuitem');
    button.innerHTML = `<span>${escapeHtml(roster.name)}</span><small>${roster.rows.length}명 · 컬럼 ${roster.columns.length}개</small>`;
    return button;
  });
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'load-submenu-empty';
    empty.textContent = '저장된 명단 없음';
    items.push(empty);
  }
  const more = document.createElement('button');
  more.type = 'button';
  more.dataset.rosterAction = 'more';
  more.className = 'load-submenu-command';
  more.textContent = '명단 더보기';
  const save = document.createElement('button');
  save.id = 'saveRoster';
  save.type = 'button';
  save.dataset.rosterAction = 'save';
  save.className = 'load-submenu-command';
  save.textContent = '명단 저장하기';
  save.disabled = state.rows.length === 0;
  container.replaceChildren(...items, more, save);
}

function showRosterDetail(id) {
  const roster = state.savedRosters.find((item) => item.id === id);
  if (!roster) return;
  state.selectedRosterId = id;
  $('#savedRosterList').hidden = true;
  $('#savedRosterDetail').hidden = false;
  $('#savedRosterName').textContent = roster.name;
  $('#savedRosterMeta').textContent = `${roster.rows.length}명 · 컬럼 ${roster.columns.length}개`;
  const linkedTemplate = state.templates.find((template) => template.id === roster.linkedTemplateId);
  $('#savedRosterTemplate').textContent = linkedTemplate ? `연결된 메일 템플릿: ${linkedTemplate.name}` : '연결된 메일 템플릿 없음';
  renderReadOnlyTable($('#savedRosterPreview'), roster.columns, roster.rows.slice(0, 6));
  pushSubView('saved-roster-detail');
}

function loadRosterIntoEditor(roster) {
  if (!roster) return;
  if (blockLockedRosterReplacement()) return;
  state.columns = structuredClone(roster.columns);
  state.rows = structuredClone(roster.rows);
  ensureRosterRowIds();
  state.activeRosterName = roster.name;
  state.activeStructureTemplateId = roster.linkedStructureTemplateId || '';
  const linkedTemplate = state.templates.find((template) => template.id === roster.linkedTemplateId);
  if (linkedTemplate) applyMailTemplate(linkedTemplate); else state.activeTemplateId = '';
  renderRoster();
  renderRosterQuickMenu();
  renderStructureQuickMenu();
  updateActiveRosterText();
  updateComposeState();
  resetSubViews();
  state.backStack = [];
  $('#backButton').hidden = true;
}

function renderReadOnlyTable(table, columns, rows) {
  const head = document.createElement('thead');
  const letters = document.createElement('tr');
  letters.innerHTML = '<th class="row-number"></th>';
  const headers = document.createElement('tr');
  headers.innerHTML = '<th class="row-number"></th>';
  columns.forEach((column, index) => {
    const letter = document.createElement('th'); letter.textContent = columnLetter(index); letters.append(letter);
    const header = document.createElement('th'); header.textContent = column.name; headers.append(header);
  });
  head.append(letters, headers);
  const body = document.createElement('tbody');
  rows.forEach((row, index) => {
    const tr = document.createElement('tr');
    const number = document.createElement('td'); number.className = 'row-number'; number.textContent = String(index + 1); tr.append(number);
    columns.forEach((column) => { const td = document.createElement('td'); td.textContent = row[column.id] || ''; tr.append(td); });
    body.append(tr);
  });
  table.replaceChildren(head, body);
}

async function saveStructureTemplate() {
  if (!state.columns.length) {
    await showAlert('저장할 컬럼 구조가 없습니다.');
    return;
  }
  const name = await requestTextInput({ title: '명단 템플릿 저장', label: '템플릿 이름', defaultValue: '새 명단 템플릿', maxLength: 100 });
  if (!name?.trim()) return;
  const now = new Date().toISOString();
  const item = { id: makeId(), name: name.trim(), columns: structuredClone(state.columns), createdAt: now, updatedAt: now };
  state.structureTemplates.unshift(item);
  state.activeStructureTemplateId = item.id;
  await storage.set('structureTemplates', state.structureTemplates);
  $('#rosterContext').textContent = `새 명단 · 명단 템플릿: ${item.name}`;
  renderStructureTemplates();
  renderStructureQuickMenu();
}

function renderStructureTemplates() {
  const container = $('#structureTemplateItems');
  if (!state.structureTemplates.length) {
    container.innerHTML = '<div class="empty-state">저장된 명단 템플릿이 없습니다.</div>';
    return;
  }
  container.replaceChildren(...state.structureTemplates.map((template) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-row';
    button.dataset.structureTemplateId = template.id;
    button.innerHTML = `<span>${escapeHtml(template.name)}</span><span class="muted">컬럼 ${template.columns.length}개</span>`;
    return button;
  }));
}

function renderStructureQuickMenu() {
  const container = $('#structureQuickMenu');
  const items = state.structureTemplates.slice(0, 5).map((template) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.quickStructureId = template.id;
    button.setAttribute('role', 'menuitem');
    button.innerHTML = `<span>${escapeHtml(template.name)}</span><small>컬럼 ${template.columns.length}개</small>`;
    return button;
  });
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'load-submenu-empty';
    empty.textContent = '저장된 구조 없음';
    items.push(empty);
  }
  const more = document.createElement('button');
  more.type = 'button';
  more.dataset.structureAction = 'more';
  more.className = 'load-submenu-command';
  more.textContent = '구조 더보기';
  const save = document.createElement('button');
  save.type = 'button';
  save.dataset.structureAction = 'save';
  save.className = 'load-submenu-command';
  save.textContent = '구조 저장하기';
  save.disabled = state.columns.length === 0;
  container.replaceChildren(...items, more, save);
}

function showStructureTemplateDetail(id) {
  const template = state.structureTemplates.find((item) => item.id === id);
  if (!template) return;
  state.selectedStructureTemplateId = id;
  $('#structureTemplateList').hidden = true;
  $('#structureTemplateDetail').hidden = false;
  $('#structureTemplateName').textContent = template.name;
  $('#structureTemplateMeta').textContent = `컬럼 ${template.columns.length}개`;
  renderReadOnlyTable($('#structureTemplatePreview'), template.columns, []);
  pushSubView('structure-template-detail');
}

function applyStructureToEditor(template) {
  if (!template) return;
  if (blockLockedRosterReplacement()) return;
  state.columns = structuredClone(template.columns);
  state.rows = [];
  state.activeRosterName = '';
  state.activeStructureTemplateId = template.id;
  $('#rosterContext').textContent = `새 명단 · 명단 템플릿: ${template.name}`;
  renderRoster();
  renderRosterQuickMenu();
  renderStructureQuickMenu();
  updateComposeState();
  resetSubViews();
  state.backStack = [];
  $('#backButton').hidden = true;
}

function applyMailTemplate(template) {
  if (!template) return;
  state.activeTemplateId = template.id;
  $('#subject').value = template.subject || '';
  setFlowRichBody('body', template.body, template.bodyHtml);
  $('#postscript').value = template.postscript || '';
  $('#gmailLabel').value = template.label || '';
  $('#sendMethod').value = template.sendMethod || '임시 저장';
  updateComposeState();
}

function updateActiveRosterText() {
  const variables = state.columns
    .filter((column) => column.role !== 'excluded' && column.name)
    .map((column) => column.name.trim());
  const variableText = variables.map((name) => `{${name}}`).join(', ');
  const primary = state.activeRosterName || (state.columns.length ? '편집 중인 명단' : '명단 미선택');
  const secondary = state.columns.length
    ? `${state.rows.length}명${variableText ? ` · ${variableText}` : ''}`
    : '명단을 선택하면 변수가 표시됩니다';
  const primaryText = document.createElement('strong');
  const secondaryText = document.createElement('small');
  primaryText.textContent = primary;
  secondaryText.textContent = secondary;
  $('#activeRosterText').replaceChildren(primaryText, secondaryText);
  $('#subject').placeholder = variableText
    ? `사용 가능: ${variableText}`
    : '명단 컬럼을 만든 뒤 변수를 사용할 수 있습니다';
  $('#body').placeholder = variableText
    ? `본문에 ${variableText} 형식으로 입력하세요`
    : '현재 사용할 수 있는 변수가 없습니다';
  $('#postscript').placeholder = variableText
    ? `추신에도 ${variableText} 형식으로 사용할 수 있습니다`
    : '본문 뒤에 빈 줄을 두고 추가됩니다';
}

function renderTemplates() {
  const container = $('#templateItems');
  if (!state.templates.length) {
    container.innerHTML = '<div class="empty-state">저장된 템플릿이 없습니다.</div>';
    return;
  }
  container.replaceChildren(...getTemplatesNewestFirst().map((template) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-row';
    button.dataset.templateId = template.id;
    button.innerHTML = `<span>${escapeHtml(template.name)}</span><span class="muted">상세 보기</span>`;
    return button;
  }));
}

function getTemplatesNewestFirst() {
  return [...state.templates].sort((a, b) => {
    const bTime = Date.parse(b.updatedAt || b.createdAt || 0) || 0;
    const aTime = Date.parse(a.updatedAt || a.createdAt || 0) || 0;
    return bTime - aTime;
  });
}

function renderQuickTemplateMenu() {
  const container = $('#quickTemplateList');
  const templates = getTemplatesNewestFirst();
  if (!templates.length) {
    container.innerHTML = '<div class="template-quick-empty">저장된 템플릿이 없습니다.</div>';
    return;
  }
  container.replaceChildren(...templates.map((template) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.quickTemplateId = template.id;
    button.setAttribute('role', 'menuitem');
    const savedAt = formatDateTime(template.updatedAt || template.createdAt);
    button.innerHTML = `<span>${escapeHtml(template.name)}</span><small>${escapeHtml(savedAt || '저장됨')}</small>`;
    return button;
  }));
}

async function saveTemplate() {
  const name = await requestTextInput({ title: '메일 템플릿 저장', label: '템플릿 이름', defaultValue: '새 템플릿', maxLength: 50 });
  if (!name?.trim()) return;
  if (name.trim().length > 50) { await showAlert('템플릿 이름은 50자 이하여야 합니다.'); return; }
  if (!$('#subject').value.trim() && !$('#body').value.trim() && !$('#postscript').value.trim()) { await showAlert('제목, 본문, 추신 중 하나는 입력해야 합니다.'); return; }
  const template = { id: makeId(), name: name.trim(), subject: $('#subject').value, body: $('#body').value, bodyHtml: flowRichBody('body'), postscript: $('#postscript').value, label: $('#gmailLabel').value, sendMethod: $('#sendMethod').value, createdAt: new Date().toISOString() };
  state.templates.unshift(template);
  state.activeTemplateId = template.id;
  await storage.set('templates', state.templates);
  renderTemplates();
  renderQuickTemplateMenu();
}

function showTemplateDetail(id) {
  const template = state.templates.find((item) => item.id === id);
  if (!template) return;
  state.selectedTemplateId = id;
  $('#templateListView').hidden = true;
  $('#templateDetailView').hidden = false;
  $('#templateDetailName').textContent = template.name;
  $('#templateDetailMeta').textContent = `${template.sendMethod || '임시 저장'} · ${template.label ? `라벨 ${template.label}` : '라벨 없음'}`;
  $('#templateDetailSubject').textContent = template.subject || '(제목 없음)';
  $('#templateDetailBody').textContent = [template.body, template.postscript].filter((value) => String(value || '').trim()).join('\n\n') || '(본문 없음)';
  pushSubView('template-detail');
}

const STATUS_TEXT = { queued: '대기', processing: '처리 중', canceling: '취소 중', scheduled: '예약 대기', verifying: '보낸편지함 확인 중', 'waiting-auth': 'Gmail 연결 필요', completed: '발송 확인', failed: '미발송 확인', unconfirmed: '결과 불명', canceled: '취소' };

function statusText(status) { return STATUS_TEXT[status] || status || '대기'; }

function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
}

async function sendRuntimeMessage(message) {
  if (!globalThis.chrome?.runtime?.sendMessage) throw new Error('확장 프로그램을 새로고침한 뒤 다시 시도해주세요.');
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    const error = new Error(response?.error || '백그라운드 작업에 실패했습니다.');
    error.code = response?.code || '';
    throw error;
  }
  return response.data;
}

async function refreshMailActivity() {
  if (state.mailBatches.some((batch) => batch.schedulerMode === 'online' && !['completed', 'failed', 'unconfirmed', 'canceled'].includes(batch.status))) {
    try { await sendRuntimeMessage({ type: 'sync-online-mail-batches' }); } catch (_) {}
  }
  state.mailBatches = await storage.get('mailBatches', []);
  renderHistory();
  renderQueue();
  renderOperationStatus();
}

function batchProgress(batch) {
  return batch.items.filter((item) => ['completed', 'failed', 'unconfirmed', 'canceled', 'scheduled'].includes(item.status)).length;
}

function batchTotal(batch) {
  const declared = Number(batch?.total);
  return Number.isSafeInteger(declared) && declared >= 0 ? declared : (Array.isArray(batch?.items) ? batch.items.length : 0);
}

function renderOperationStatus() {
  const panel = $('#operationStatus');
  const batch = state.mailBatches.find((item) => !['completed', 'failed', 'unconfirmed', 'canceled'].includes(item.status));
  if (!batch) { panel.hidden = true; return; }
  const processed = batchProgress(batch);
  const total = batchTotal(batch) || 1;
  const current = batch.items.find((item) => item.id === batch.currentItemId);
  const recipient = current ? (current.variables?.이름 || current.email || '받는 사람 없음') : '';
  $('#operationStatusTitle').textContent = `${batch.method} · ${statusText(batch.status)}`;
  $('#operationStatusText').textContent = `${processed}/${total}${recipient ? ` · ${recipient} 처리 중` : ''}`;
  $('#operationProgress').max = total;
  $('#operationProgress').value = processed;
  panel.hidden = false;
}

function renderHistory() {
  const container = $('#historyItems');
  if (!state.mailBatches.length) {
    container.innerHTML = '<div class="empty-state">아직 저장된 작업 기록이 없습니다.</div>';
    return;
  }
  container.replaceChildren(...state.mailBatches.map((batch) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-row';
    button.dataset.historyBatchId = batch.id;
    button.title = '클릭하여 대상별 기록 보기';
    button.innerHTML = `<span>${escapeHtml(batch.name)}<br><small class="muted">${escapeHtml(formatDateTime(batch.createdAt))} · ${escapeHtml(batch.method)}${batch.schedulerMode === 'online' ? ' · 온라인' : ''}</small></span><span class="badge">${escapeHtml(statusText(batch.status))} ${escapeHtml(Number(batch.completed) || 0)}/${escapeHtml(batchTotal(batch))}</span>`;
    return button;
  }));
}

function renderQueue() {
  const container = $('#queueItems');
  const active = state.mailBatches.filter((batch) => !['completed', 'failed', 'unconfirmed', 'canceled'].includes(batch.status));
  if (!active.length) {
    container.innerHTML = '<div class="empty-state">대기 중인 작업이 없습니다.</div>';
    return;
  }
  container.replaceChildren(...active.map((batch) => {
    const row = document.createElement('div');
    row.className = 'list-row queue-entry';
    const processed = batchProgress(batch);
    const total = batchTotal(batch);
    const current = batch.items.find((item) => item.id === batch.currentItemId);
    const currentText = current ? ` · ${current.variables?.이름 || current.email || '대상'} 처리 중` : '';
    const nextSendText = batch.nextSendAt && new Date(batch.nextSendAt).getTime() > Date.now() ? ` · 안전 간격 대기 ${formatDateTime(batch.nextSendAt)}` : '';
    row.innerHTML = `<span class="queue-summary"><strong>${escapeHtml(batch.name)}</strong><small class="muted">${escapeHtml(statusText(batch.status))} · ${batch.schedulerMode === 'online' ? '온라인' : '이 PC'} · ${processed}/${total}${escapeHtml(currentText)}${escapeHtml(nextSendText)}${batch.scheduledAt ? ` · ${escapeHtml(formatDateTime(batch.scheduledAt))}` : ''}</small><progress max="${total || 1}" value="${processed}"></progress></span><button class="button danger compact-action" type="button" data-cancel-batch-id="${escapeHtml(batch.id)}">취소</button>`;
    return row;
  }));
}

function inferLegacyTemplate(value, variables = {}) {
  let template = String(value || '');
  Object.entries(variables)
    .filter(([, replacement]) => String(replacement || ''))
    .sort((a, b) => String(b[1]).length - String(a[1]).length)
    .forEach(([name, replacement]) => {
      template = template.split(String(replacement)).join(`{{${name}}}`);
    });
  return template;
}

function renderDraftEditProgress() {
  const historyBatch = state.mailBatches.find((entry) => entry.id === state.selectedHistoryBatchId);
  const edit = historyBatch?.draftEdit;
  const text = edit
    ? `${edit.status === 'processing' ? '수정 중' : edit.status === 'waiting-auth' ? 'Google 재연결 필요' : '수정 완료'} · ${edit.processed || 0}/${edit.total || 0} · 성공 ${edit.updated || 0} · 제외 ${edit.skipped || 0} · 실패 ${edit.failed || 0}`
    : '';
  const historyStatus = $('#historyDraftEditStatus');
  historyStatus.hidden = !edit;
  if (edit) {
    historyStatus.querySelector('span').textContent = text;
    historyStatus.querySelector('progress').max = edit.total || 1;
    historyStatus.querySelector('progress').value = edit.processed || 0;
  }
  const dialogStatus = $('#draftEditProgress');
  const dialogOpen = $('#draftEditDialog').open;
  const dialogBatch = state.mailBatches.find((entry) => entry.id === state.draftEditBatchId);
  const dialogEdit = dialogBatch?.draftEdit;
  dialogStatus.hidden = !dialogEdit || !dialogOpen;
  if (dialogEdit && dialogOpen) {
    dialogStatus.querySelector('span').textContent = `${dialogEdit.status === 'processing' ? '수정 중' : dialogEdit.status === 'waiting-auth' ? 'Google 재연결 필요' : '수정 완료'} · ${dialogEdit.processed || 0}/${dialogEdit.total || 0} · 성공 ${dialogEdit.updated || 0} · 제외 ${dialogEdit.skipped || 0} · 실패 ${dialogEdit.failed || 0}`;
    dialogStatus.querySelector('progress').max = dialogEdit.total || 1;
    dialogStatus.querySelector('progress').value = dialogEdit.processed || 0;
  }
}

function externalDraftStateText(item) {
  if (item.externalDraftState === 'modified') return 'Gmail에서 수정됨';
  if (item.externalDraftState === 'missing') return '삭제됨/발송됨';
  return statusText(item.status);
}

async function refreshDraftBatchStatus(batchId, { showErrors = false } = {}) {
  const button = $('#refreshDraftStatus');
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = '확인 중';
  try {
    await sendRuntimeMessage({ type: 'check-draft-batch-status', batchId });
    await refreshMailActivity();
    if (state.selectedHistoryBatchId === batchId && !$('#historyRecipientsView').hidden) {
      showHistoryBatch(batchId, { push: false, checkStatus: false });
    }
  } catch (error) {
    if (showErrors) await showAlert(error.message, 'Gmail 상태 확인 실패');
  } finally {
    button.disabled = false;
    button.textContent = 'Gmail 상태 확인';
  }
}

function openDraftBatchEditor() {
  const batch = state.mailBatches.find((entry) => entry.id === state.selectedHistoryBatchId);
  if (!batch || batch.method !== '임시 저장') return;
  const first = batch.items.find((item) => item.draftId) || batch.items[0];
  if (!first) return;
  state.draftEditBatchId = batch.id;
  state.draftEditAttachments = [...(batch.attachments || [])];
  $('#draftEditSubject').value = batch.subjectTemplate ?? inferLegacyTemplate(first.subject, first.variables);
  setFlowRichBody('draftEditBody', batch.bodyTemplate ?? inferLegacyTemplate(first.body, first.variables), batch.bodyHtmlTemplate);
  $('#draftEditPostscript').value = batch.postscriptTemplate || '';
  const variables = [...new Set(batch.items.flatMap((item) => Object.keys(item.variables || {})))];
  $('#draftEditSummary').textContent = `${batch.items.filter((item) => item.draftId).length}개 초안 · 사용 가능 변수 ${variables.length ? variables.map((name) => `{{${name}}}`).join(', ') : '없음'}`;
  renderDraftEditAttachments();
  renderDraftEditProgress();
  $('#confirmDraftEdit').disabled = false;
  $('#confirmDraftEdit').textContent = '모든 초안 수정';
  $('#draftEditDialog').showModal();
  renderDraftEditProgress();
  queueMicrotask(() => $('#draftEditSubject').focus());
}

function showHistoryBatch(id, { push = true, checkStatus = true } = {}) {
  const batch = state.mailBatches.find((item) => item.id === id);
  if (!batch) return;
  state.selectedHistoryBatchId = id;
  $('#historyListView').hidden = true;
  $('#historyRecipientsView').hidden = false;
  $('#historyBatchName').textContent = batch.name;
  const draftSummary = batch.draftStatusSummary;
  const draftStatusText = draftSummary
    ? ` · Gmail 확인 ${formatDateTime(draftSummary.checkedAt)}${draftSummary.modified ? ` · 수정됨 ${draftSummary.modified}` : ''}${draftSummary.missing ? ` · 삭제/발송 ${draftSummary.missing}` : ''}`
    : '';
  const deliveryResultText = batch.method === '임시 저장'
    ? ''
    : ` · 보낸편지함 확인 ${batch.completed || 0} · 미발송 확인 ${batch.failed || 0}${batch.unconfirmed ? ` · 결과 불명 ${batch.unconfirmed}` : ''}`;
  $('#historyBatchMeta').textContent = `${formatDateTime(batch.createdAt)} · ${batch.method} · ${statusText(batch.status)} ${batch.completed || 0}/${batch.total || batch.items.length}${deliveryResultText}${batch.sendIntervalMs ? ` · ${Math.round(batch.sendIntervalMs / 1000)}초 간격` : ''}${batch.attachments?.length ? ` · 첨부 ${batch.attachments.length}개` : ''}${draftStatusText}`;
  $('#editDraftBatch').hidden = batch.method !== '임시 저장' || !batch.items.some((item) => item.draftId);
  $('#refreshDraftStatus').hidden = batch.method !== '임시 저장' || !batch.items.some((item) => item.draftId);
  $('#retryFailedBatch').hidden = !batch.items.some((item) => item.status === 'failed');
  renderDraftEditProgress();
  $('#historyRecipients').replaceChildren(...batch.items.map((item, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-row';
    button.dataset.historyItemId = item.id;
    const recipient = getHistoryRecipient(item);
    const displayName = item.variables?.이름 || recipient || (item.type === 'blank' ? `빈 초안 ${index + 1}` : `데이터 ${index + 1}`);
    const externalClass = item.externalDraftState === 'modified' ? ' external-modified' : item.externalDraftState === 'missing' ? ' external-missing' : '';
    button.innerHTML = `<span>${escapeHtml(displayName)}<br><small class="muted">${escapeHtml(recipient || '받는 사람 없음')}</small></span><span class="badge${externalClass}">${escapeHtml(externalDraftStateText(item))}</span>`;
    return button;
  }));
  if (push) pushSubView('history-recipients');
  const checkedAt = new Date(batch.draftStatusCheckedAt || '').getTime();
  const stale = !Number.isFinite(checkedAt) || Date.now() - checkedAt > 2 * 60 * 1000;
  if (checkStatus && batch.method === '임시 저장' && stale) queueMicrotask(() => refreshDraftBatchStatus(batch.id));
}

function getHistoryRecipient(item) {
  if (item.email) return item.email;
  return Object.entries(item.variables || {}).find(([name, value]) => /^(이메일|메일|email|e-mail|email address)$/i.test(name.trim()) && GmailFlowCore.isValidEmail(value))?.[1] || '';
}

function buildGmailAccountUrl(senderEmail, mailbox, gmailId) {
  const email = String(senderEmail || '').trim();
  const gmailUrl = `https://mail.google.com/mail/u/${email ? `?authuser=${encodeURIComponent(email)}` : ''}#${mailbox}/${encodeURIComponent(gmailId)}`;
  if (!email) return gmailUrl;
  return `https://accounts.google.com/AccountChooser?service=mail&Email=${encodeURIComponent(email)}&continue=${encodeURIComponent(gmailUrl)}`;
}

async function openGoogleUrl(url) {
  if (globalThis.gmailFlowDesktop?.openGoogleUrl) return globalThis.gmailFlowDesktop.openGoogleUrl(url);
  const opened = globalThis.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) throw new Error('브라우저 창을 열 수 없습니다. 팝업 허용 상태를 확인해주세요.');
  return { browser: 'default' };
}

function showHistoryMessage(itemId) {
  const batch = state.mailBatches.find((entry) => entry.id === state.selectedHistoryBatchId);
  const item = batch?.items.find((entry) => entry.id === itemId);
  if (!batch || !item) return;
  state.selectedHistoryItemId = itemId;
  $('#historyRecipientsView').hidden = true;
  $('#historyMessageView').hidden = false;
  const recipient = getHistoryRecipient(item);
  $('#historyMessageMeta').textContent = formatDateTime(item.updatedAt);
  $('#historyMessageStatus').textContent = externalDraftStateText(item);
  $('#historyMessageSubject').textContent = item.subject || '(제목 없음)';
  $('#historyMessageSender').textContent = batch.senderEmail ? `나 <${batch.senderEmail}>` : '나';
  $('#historyMessageRecipient').textContent = `받는 사람: ${recipient || '없음'}`;
  renderFlowMailBody($('#historyMessageBody'), item.bodyHtml || !batch.bodyHtmlTemplate ? item : { ...item, bodyHtml: GmailFlowCore.renderRichMail(batch.bodyHtmlTemplate, item.variables || {}, batch.postscriptTemplate) });
  const attachmentBlock = $('#historyMessageAttachmentsBlock');
  const personal = item.recipientAttachments || (item.recipientAttachmentNames || []).map((name) => ({ name }));
  const attachments = [...(item.attachments || batch.attachments || []), ...personal];
  attachmentBlock.hidden = attachments.length === 0;
  $('#historyMessageAttachments').replaceChildren(...attachments.map((attachment) => {
    const chip = document.createElement('span');
    chip.textContent = `${attachment.name} · ${formatFileSize(attachment.size || 0)}`;
    return chip;
  }));
  const isDraft = batch.method === '임시 저장' || item.status === 'scheduled';
  const gmailId = isDraft ? (item.threadId || item.draftId) : (item.threadId || item.messageId);
  const gmailLink = $('#historyMessageGmailLink');
  gmailLink.hidden = !gmailId || item.externalDraftState === 'missing';
  gmailLink.textContent = `${isDraft ? 'Gmail에서 임시메일 열기' : 'Gmail에서 메일 열기'}${batch.senderEmail ? ` · ${batch.senderEmail}` : ''}`;
  gmailLink.href = gmailId ? buildGmailAccountUrl(batch.senderEmail, isDraft ? 'drafts' : 'sent', gmailId) : '';
  gmailLink.dataset.accountEmail = batch.senderEmail || '';
  const historyError = item.draftEditError || item.error || '';
  $('#historyMessageErrorBlock').hidden = !historyError;
  $('#historyMessageError').textContent = historyError;
  pushSubView('history-message');
}

function closeSendReviewPdf(focusList = false) {
  sendPdfPreview.generation++;
  sendPdfPreview.file = null;
  void window.gmailFlowDesktop?.cancelAttachmentPdfPreview?.().catch(() => {});
  $('#sendReviewPdfImage').removeAttribute('src');
  $('#sendReviewPdfView').hidden = true;
  $('#sendReviewAttachmentListView').hidden = false;
  if (focusList) $('#sendReviewAttachmentList button:not(:disabled)')?.focus();
}

async function showSendReviewPdfPage(page) {
  const { file, first, last } = sendPdfPreview;
  if (!file || page < first || (last && page > last)) return;
  const generation = ++sendPdfPreview.generation;
  sendPdfPreview.page = page;
  const image = $('#sendReviewPdfImage');
  const status = $('#sendReviewPdfStatus');
  const prev = $('#previousSendReviewPdf');
  const next = $('#nextSendReviewPdf');
  image.hidden = true;
  image.removeAttribute('src');
  status.hidden = false;
  status.textContent = 'PDF 페이지를 여는 중…';
  $('#sendReviewPdfPage').textContent = `${page}쪽`;
  prev.disabled = next.disabled = true;
  const key = `${file.id || file.name}:${page}`;
  try {
    let found = sendPdfPreview.cache.get(key);
    if (!found) {
      const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
      const result = await window.gmailFlowDesktop.renderAttachmentPdfPage(bytes, page, file.pdfReview?.preview?.last || null);
      if (generation !== sendPdfPreview.generation) return;
      if (!result?.ok) throw new Error(result?.error || 'PDF 페이지를 표시할 수 없습니다.');
      found = result;
    }
    if (generation !== sendPdfPreview.generation) return;
    sendPdfPreview.cache.delete(key);
    sendPdfPreview.cache.set(key, found);
    if (sendPdfPreview.cache.size > 8) sendPdfPreview.cache.delete(sendPdfPreview.cache.keys().next().value);
    image.src = `data:image/png;base64,${found.png}`;
    await image.decode();
    if (generation !== sendPdfPreview.generation) return;
    const explicit = file.pdfReview?.preview;
    sendPdfPreview.last = explicit?.last || found.pageCount;
    $('#sendReviewPdfPage').textContent = explicit ? `${page}쪽 · 범위 ${explicit.first}-${explicit.last}쪽` : `${page} / ${found.pageCount}쪽`;
    status.hidden = true;
    image.hidden = false;
    image.closest('.send-review-pdf-stage').scrollTop = 0;
    prev.disabled = page <= first;
    next.disabled = page >= sendPdfPreview.last;
  } catch (error) {
    if (generation !== sendPdfPreview.generation) return;
    status.textContent = error.message || 'PDF 페이지를 표시할 수 없습니다.';
    prev.disabled = page <= first;
  }
}

function openSendReviewPdf(file) {
  const range = file.pdfReview?.preview;
  sendPdfPreview.file = file;
  sendPdfPreview.first = range?.first || 1;
  sendPdfPreview.last = range?.last || 0;
  $('#sendReviewPdfName').textContent = file.name;
  $('#sendReviewAttachmentListView').hidden = true;
  $('#sendReviewPdfView').hidden = false;
  $('#closeSendReviewPdf').focus();
  void showSendReviewPdfPage(range?.first || file.pdfReview?.inspect?.first || 1);
}

function renderSendReviewAttachmentList(attachments) {
  if (sendPdfPreview.recipientIndex === sendReviewState.index) return;
  sendPdfPreview.recipientIndex = sendReviewState.index;
  closeSendReviewPdf();
  $('#sendReviewAttachmentHeading').textContent = `첨부파일 ${attachments.length}개`;
  const list = $('#sendReviewAttachmentList');
  list.replaceChildren(...attachments.map((file) => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'button';
    button.textContent = file.name;
    if (file.data && /\.pdf$/i.test(file.name) && window.gmailFlowDesktop?.renderAttachmentPdfPage) {
      button.addEventListener('click', () => openSendReviewPdf(file));
    } else {
      button.disabled = true;
      button.textContent += ' · 미리보기 미지원';
    }
    return button;
  }));
  if (!attachments.length) list.textContent = '이 대상에게 첨부할 파일이 없습니다.';
}

function selectSendReviewRecipient(index) {
  if (!sendReviewState.items[index]) return;
  sendReviewState.index = index;
  renderSendReviewItem();
  const list = $('#sendReviewRosterList');
  const row = list.children[index];
  if (row.offsetTop - list.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - list.offsetTop;
  else if (row.offsetTop - list.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop - list.offsetTop + row.offsetHeight - list.clientHeight;
}

function setSendReviewApproval(index, confirmed) {
  if (confirmed) sendReviewState.approved.add(index);
  else sendReviewState.approved.delete(index);
  renderSendReviewItem();
}

function renderSendReviewRoster() {
  const list = $('#sendReviewRosterList');
  for (const [index, row] of [...list.children].entries()) {
    const checked = sendReviewState.approved.has(index);
    const current = index === sendReviewState.index;
    row.classList.toggle('is-approved', checked);
    row.classList.toggle('is-current', current);
    row.querySelector('input').checked = checked;
    const button = row.querySelector('button');
    if (current) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
  }
}

function renderSendReviewItem() {
  const item = sendReviewState.items[sendReviewState.index];
  if (!item) return;
  const approval = GmailFlowCore.reviewApprovalState(sendReviewState.items.length, sendReviewState.approved);
  renderSendReviewRoster();
  const attachments = [...sendReviewState.attachments, ...(item.recipientAttachments || [])];
  $('#sendReviewProgress').textContent = `${approval.approvedCount}/${sendReviewState.items.length}명 확인 · ${sendReviewState.index + 1}/${sendReviewState.items.length}${attachments.length ? ` · 첨부 ${attachments.length}개` : ''}`;
  renderSendReviewAttachmentList(attachments);
  $('#sendReviewSubject').textContent = item.subject || '(제목 없음)';
  $('#sendReviewSender').textContent = sendReviewState.senderEmail ? `나 <${sendReviewState.senderEmail}>` : '나';
  $('#sendReviewTo').textContent = `받는 사람: ${item.email || '없음'}`;
  renderFlowMailBody($('#sendReviewBody'), item);
  $('#sendReviewApproved').checked = sendReviewState.approved.has(sendReviewState.index);
  $('#sendReviewApproveAll').checked = approval.all;
  $('#sendReviewApproveAll').indeterminate = approval.partial;
  $('#previousSendReview').disabled = sendReviewState.index === 0;
  $('#nextSendReview').disabled = sendReviewState.index >= sendReviewState.items.length - 1;
  updateSendReviewInterval();
}

function finishSendReview(approved) {
  const resolve = sendReviewState.resolve;
  sendReviewState.resolve = null;
  closeSendReviewPdf();
  sendPdfPreview.cache.clear();
  sendReviewState.items = []; sendReviewState.attachments = [];
  if ($('#sendReviewDialog').open) $('#sendReviewDialog').close();
  resolve?.(approved ? { approved: true, sendIntervalSeconds: sendReviewState.intervalSeconds } : null);
}

function updateSendReviewInterval() {
  const input = $('#sendReviewIntervalSeconds');
  const numeric = Math.round(Number(input.value));
  const valid = Number.isFinite(numeric) && numeric >= 2 && numeric <= 60;
  input.setCustomValidity(valid ? '' : '2초에서 60초 사이의 값을 입력해주세요.');
  if (valid) sendReviewState.intervalSeconds = numeric;
  const approval = GmailFlowCore.reviewApprovalState(sendReviewState.items.length, sendReviewState.approved);
  $('#confirmSendReview').disabled = !approval.all || (!valid && sendReviewState.method !== '임시 저장');
  $('#sendReviewIntervalHint').textContent = valid && numeric < 5
    ? '5초 미만은 Gmail 또는 수신 회사의 제한에 걸릴 가능성이 높습니다.'
    : '권장값은 5초입니다. 같은 회사로 집중 발송할 때는 8~10초가 더 안전합니다.';
}

function openSendReview(items, method, scheduledAt, senderEmail, attachments = state.attachments) {
  sendReviewState.items = items;
  sendReviewState.approved = new Set();
  sendReviewState.index = 0;
  sendReviewState.senderEmail = senderEmail;
  sendReviewState.method = method;
  sendReviewState.scheduledAt = scheduledAt;
  sendReviewState.attachments = Array.isArray(attachments) ? attachments : [];
  sendReviewState.intervalSeconds = 5;
  $('#sendReviewIntervalSeconds').value = '5';
  const hasAttachments = sendReviewState.attachments.length > 0 || items.some((item) => item.recipientAttachments?.length);
  const dialog = $('#sendReviewDialog');
  dialog.classList.toggle('has-review-attachments', hasAttachments);
  $('#sendReviewAttachmentPane').hidden = !hasAttachments;
  $('#sendReviewIntervalField').hidden = method === '임시 저장';
  $('#sendReviewTitle').textContent = method === '임시 저장' ? '초안 저장 전 확인' : `${method} 최종 확인`;
  $('#confirmSendReview').textContent = method === '임시 저장' ? '확인하고 초안 저장' : (method === '예약 발송' ? '확인하고 예약 등록' : '모두 확인하고 발송');
  sendPdfPreview.recipientIndex = -1;
  sendPdfPreview.cache.clear();
  $('#sendReviewRosterList').replaceChildren(...items.map((item, index) => {
    const name = item.reviewRecipientName || item.variables?.이름 || item.variables?.성명 || item.variables?.name || item.variables?.Name || `대상 ${index + 1}`;
    const row = document.createElement('li');
    const select = document.createElement('button'); select.type = 'button'; select.textContent = name;
    select.addEventListener('click', () => selectSendReviewRecipient(index));
    const check = document.createElement('input'); check.type = 'checkbox'; check.setAttribute('aria-label', `${name} 확인`);
    check.addEventListener('change', () => setSendReviewApproval(index, check.checked));
    row.append(select, check);
    return row;
  }));
  renderSendReviewItem();
  dialog.showModal();
  return new Promise((resolve) => { sendReviewState.resolve = resolve; });
}

function accountInitial(email) {
  return email ? email.trim().charAt(0).toUpperCase() : 'G';
}

function desktopLoginBrowserPickerAvailable() {
  return typeof globalThis.gmailFlowDesktop?.listLoginBrowsers === 'function';
}

function setLoginBrowserStatus(message = '', tone = '') {
  const status = $('#loginBrowserStatus');
  status.textContent = message;
  status.hidden = !message;
  status.className = `login-browser-status${tone ? ` ${tone}` : ''}`;
}

function createLoginBrowserChoice({ id, label, description, icon, profileBrowserId = '' }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `login-browser-choice${profileBrowserId ? ' login-browser-profile-choice' : ''}`;
  if (profileBrowserId) {
    button.dataset.loginBrowserProfile = id;
    button.dataset.loginBrowserProfileBrowser = profileBrowserId;
  } else {
    button.dataset.loginBrowserChoice = id;
  }
  const iconNode = document.createElement('span');
  iconNode.className = 'login-browser-choice-icon';
  iconNode.setAttribute('aria-hidden', 'true');
  iconNode.textContent = icon;
  const copy = document.createElement('span');
  copy.className = 'login-browser-choice-copy';
  const title = document.createElement('strong');
  title.textContent = label;
  const detail = document.createElement('small');
  detail.textContent = description;
  copy.append(title, detail);
  button.append(iconNode, copy);
  return button;
}

function renderLoginBrowserChoices() {
  if (!loginBrowserView) return;
  loginBrowserView.stage = 'browsers';
  loginBrowserView.browserId = '';
  $('#loginBrowserDialogTitle').textContent = 'Google 로그인을 어디에서 열까요?';
  $('#loginBrowserDialogDescription').textContent = '사용하려는 계정이 있는 브라우저를 고르세요. Chrome이나 Edge는 다음 화면에서 사용자를 선택할 수 있습니다.';
  $('#loginBrowserBack').hidden = true;
  setLoginBrowserStatus();
  const descriptions = {
    system: 'Windows에서 기본으로 정한 브라우저로 바로 엽니다.',
    'windows-picker': 'Windows 앱 선택 화면에서 사용할 브라우저를 직접 고릅니다.',
    chrome: '업무용·개인용 Chrome 사용자를 고른 뒤 로그인합니다.',
    edge: '업무용·개인용 Edge 사용자를 고른 뒤 로그인합니다.'
  };
  const icons = { system: '기본', 'windows-picker': '···', chrome: 'C', edge: 'E' };
  const container = $('#loginBrowserChoices');
  container.removeAttribute('aria-busy');
  container.replaceChildren();
  loginBrowserView.choices.forEach((choice) => {
    const button = createLoginBrowserChoice({
      id: choice.id,
      label: String(choice.label || choice.id),
      description: descriptions[choice.id] || '선택한 브라우저에서 로그인합니다.',
      icon: icons[choice.id] || '↗'
    });
    if (choice.id === 'windows-picker' || (loginBrowserView.choices.length % 2 === 1 && choice === loginBrowserView.choices.at(-1))) {
      button.classList.add('login-browser-choice-wide');
    }
    container.append(button);
  });
}

async function renderLoginBrowserProfiles(browserId) {
  if (!loginBrowserView || !['chrome', 'edge'].includes(browserId)) return;
  const activeView = loginBrowserView;
  activeView.stage = 'profiles';
  activeView.browserId = browserId;
  const browserLabel = browserId === 'chrome' ? 'Chrome' : 'Edge';
  const container = $('#loginBrowserChoices');
  $('#loginBrowserDialogTitle').textContent = `${browserLabel} 사용자를 선택하세요`;
  $('#loginBrowserDialogDescription').textContent = `${browserLabel}에 저장된 사용자 중 Google 로그인에 사용할 사용자를 고르세요.`;
  $('#loginBrowserBack').hidden = false;
  container.replaceChildren();
  container.setAttribute('aria-busy', 'true');
  setLoginBrowserStatus('브라우저 사용자를 확인하고 있습니다.');
  let profiles;
  try {
    profiles = await globalThis.gmailFlowDesktop.listLoginBrowserProfiles(browserId);
  } catch (error) {
    profiles = [];
    setLoginBrowserStatus(`${browserLabel} 사용자를 확인하지 못했습니다: ${error.message}`, 'error');
  }
  if (loginBrowserView !== activeView || activeView.stage !== 'profiles' || activeView.browserId !== browserId || !$('#loginBrowserDialog').open) return;
  profiles = (Array.isArray(profiles) ? profiles : [])
    .filter((profile) => /^[A-Za-z0-9_-]{43}$/.test(String(profile?.id || '')))
    .slice(0, 100);
  container.removeAttribute('aria-busy');
  container.replaceChildren();
  if (!profiles.length) {
    if ($('#loginBrowserStatus').hidden) {
      setLoginBrowserStatus(`${browserLabel} 사용자를 찾지 못했습니다. 브라우저를 한 번 실행한 뒤 다시 시도하거나 다른 브라우저를 선택하세요.`, 'error');
    }
    $('#loginBrowserBack').focus();
    return;
  }
  setLoginBrowserStatus();
  profiles.forEach((profile) => {
    const label = String(profile.label || `${browserLabel} 사용자`).trim().slice(0, 80) || `${browserLabel} 사용자`;
    const account = String(profile.account || '').trim().slice(0, 320);
    const button = createLoginBrowserChoice({
      id: profile.id,
      label,
      description: `${account || '이 브라우저 사용자'}${profile.isLastUsed ? ' · 최근 사용' : ''}`,
      icon: Array.from(label)[0]?.toUpperCase() || '●',
      profileBrowserId: browserId
    });
    container.append(button);
  });
  setTimeout(() => container.querySelector('button')?.focus());
}

function resolveLoginBrowser(value) {
  const dialog = $('#loginBrowserDialog');
  if (dialog.open) dialog.close();
  const resolver = loginBrowserResolver;
  loginBrowserResolver = null;
  loginBrowserView = null;
  resolver?.(value || null);
}

async function chooseLoginBrowser() {
  if (!desktopLoginBrowserPickerAvailable()) return { browserId: 'system' };
  let choices;
  try {
    choices = await globalThis.gmailFlowDesktop.listLoginBrowsers();
  } catch (error) {
    // The legacy standalone Gmail Flow executable has no browser-picker IPC.
    // Keep its existing default-browser login instead of blocking connection.
    if (/no handler (?:registered|found).*connection:login-browsers|connection:login-browsers.*no handler/i.test(String(error?.message || error))) {
      return { browserId: 'system' };
    }
    throw error;
  }
  const allowed = new Set(['system', 'windows-picker', 'chrome', 'edge']);
  choices = (Array.isArray(choices) ? choices : [])
    .filter((choice) => allowed.has(choice?.id))
    .filter((choice, index, list) => list.findIndex((item) => item.id === choice.id) === index);
  if (!choices.length) choices = [{ id: 'system', label: '기본 브라우저' }];
  if (loginBrowserResolver) resolveLoginBrowser(null);
  loginBrowserView = { stage: 'browsers', browserId: '', choices };
  renderLoginBrowserChoices();
  const result = new Promise((resolve) => { loginBrowserResolver = resolve; });
  $('#loginBrowserDialog').showModal();
  setTimeout(() => $('#loginBrowserChoices button')?.focus());
  return result;
}

function publicGoogleLoginError(error) {
  const message = String(error?.message || error || '').trim();
  if (error?.code === 'GOOGLE_OAUTH_CONFIG_REQUIRED'
    || /client[_ ]secret|client id|OAuth (?:JSON|관리자 설정)|데스크톱 OAuth|Google Cloud|manifest\.json/i.test(message)) {
    return '이 설치본에서 Google 로그인을 준비할 수 없습니다. 최신 설치본을 다시 설치해주세요.';
  }
  if (['LOGIN_BROWSER_UNAVAILABLE', 'LOGIN_BROWSER_LAUNCH_FAILED'].includes(error?.code)) return '선택한 브라우저를 실행할 수 없습니다. 다른 브라우저를 선택해주세요.';
  if (['LOGIN_BROWSER_PROFILE_NOT_ALLOWED', 'LOGIN_BROWSER_PROFILE_UNAVAILABLE'].includes(error?.code)) return '선택한 브라우저 사용자를 찾을 수 없습니다. 사용자를 다시 선택해주세요.';
  if (error?.code === 'LOGIN_BROWSER_PICKER_UNAVAILABLE') return 'Windows 브라우저 선택 화면을 열 수 없습니다. Chrome이나 Edge를 직접 선택해주세요.';
  return message || 'Google 로그인 중 문제가 발생했습니다. 다시 시도해주세요.';
}

async function updateConnectionStatus() {
  const requestRevision = ++connectionStatusRequestRevision;
  const status = await withCloudNetworkLock(() => sendRuntimeMessage({ type: 'connection-status' }));
  if (requestRevision !== connectionStatusRequestRevision) return { ...status, connected: Boolean(state.connectedEmail), email: state.connectedEmail, stale: true };
  const previousEmail = String(state.connectedEmail || '').trim().toLowerCase();
  state.connectedEmail = status.connected ? status.email || '' : '';
  if (previousEmail !== String(state.connectedEmail || '').trim().toLowerCase()) cloudSyncContextRevision += 1;
  state.rememberedEmail = status.rememberedEmail || status.email || state.rememberedEmail || '';
  const permissionNeeded = status.errorCode === 'AUTH_SCOPE_REQUIRED' && Boolean(state.rememberedEmail);
  const displayEmail = status.connected ? status.email || '' : permissionNeeded ? state.rememberedEmail : '';
  $('#connectGmail').hidden = status.connected || !status.configured;
  $('#connectGmail').textContent = permissionNeeded ? 'Gmail Flow 권한 확인' : 'Google 계정 연결';
  $('#switchGmail').hidden = !status.connected;
  $('#disconnectGmail').hidden = !status.connected;
  $('#accountAvatar').textContent = accountInitial(displayEmail);
  $('#accountSummaryAvatar').textContent = accountInitial(displayEmail);
  $('#accountAvatar').classList.toggle('disconnected', !status.connected);
  $('#accountSummaryAvatar').classList.toggle('disconnected', !status.connected);
  $('#accountButtonText').textContent = displayEmail || 'Google 계정';
  $('#accountSummaryEmail').textContent = displayEmail || '연결된 계정 없음';
  $('#gmailConnectionStatus').textContent = !status.configured
    ? '이 설치본에서 Google 로그인을 준비할 수 없습니다. 최신 설치본을 다시 설치해주세요.'
    : (status.connected ? 'Gmail 발송 권한이 연결되어 있습니다.' : permissionNeeded ? 'Workspace Gmail 계정이 반영되었습니다. Gmail Flow 사용 권한을 한 번 확인해주세요.' : 'Google 계정을 연결해 주세요.');
  if (state.dataStorageMode === 'drive' && !status.connected) renderCloudSyncStatus('Google Drive 동기화를 계속하려면 Google 계정을 연결해주세요.');
  return status;
}

async function requestGmailConnection({ switchAccount = false } = {}) {
  const buttons = [$('#connectGmail'), $('#switchGmail')];
  let connected = false;
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const browserSelection = await chooseLoginBrowser();
    if (!browserSelection?.browserId) return false;
    if (switchAccount) await waitForCloudSyncIdle();
    const result = await withCloudNetworkLock(async () => {
      if (switchAccount && !desktopLoginBrowserPickerAvailable()) {
        await chrome.identity.clearAllCachedAuthTokens();
      }
      const scopes = state.dataStorageMode === 'drive' ? [GMAIL_SCOPE, DRIVE_APPDATA_SCOPE] : [GMAIL_SCOPE];
      const authOptions = {
        interactive: true,
        scopes,
        loginHint: '',
        selectAccount: true
      };
      if (desktopLoginBrowserPickerAvailable()) {
        authOptions.browserId = browserSelection.browserId;
        authOptions.browserProfileId = browserSelection.browserProfileId || '';
      }
      return chrome.identity.getAuthToken(authOptions);
    });
    const token = typeof result === 'string' ? result : result?.token;
    if (!token) throw new Error('Gmail 인증 토큰을 받지 못했습니다.');
    if (switchAccount || (state.dataStorageMode === 'drive' && !state.connectedEmail)) {
      cloudSyncContextRevision += 1;
      connectionStatusRequestRevision += 1;
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
      await announceCloudAccountTransition();
    }
    await sendRuntimeMessage({ type: 'resume-after-auth' });
    await updateConnectionStatus();
    await refreshMailActivity();
    connected = true;
  } catch (error) {
    await showAlert(publicGoogleLoginError(error));
    if (switchAccount) { try { await updateConnectionStatus(); } catch (_) {} }
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
  return connected;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

function closeMenus() {
  $$('details[open]').forEach((details) => { details.open = false; });
}

function bindEvents() {
  if (typeof globalThis.gmailFlowDesktop?.onWorkspaceAccountChanged === 'function') {
    globalThis.gmailFlowDesktop.onWorkspaceAccountChanged(() => {
      connectionStatusRequestRevision += 1;
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
      void updateConnectionStatus().then(async (status) => {
        await refreshMailActivity();
        if (state.dataStorageMode === 'drive') {
          renderCloudSyncStatus(status.connected
            ? 'Workspace 계정 변경을 반영했습니다. Drive 동기화 상태를 다시 확인해주세요.'
            : 'Workspace의 Gmail 계정을 다시 연결하면 Drive 동기화를 계속합니다.');
        }
      }).catch((error) => {
        $('#gmailConnectionStatus').textContent = error.message;
      });
    });
  }
  $('#loginBrowserDialog').addEventListener('click', (event) => {
    const profile = event.target.closest('[data-login-browser-profile]');
    if (profile) {
      resolveLoginBrowser({
        browserId: profile.dataset.loginBrowserProfileBrowser,
        browserProfileId: profile.dataset.loginBrowserProfile
      });
      return;
    }
    const choice = event.target.closest('[data-login-browser-choice]');
    if (!choice) return;
    const browserId = choice.dataset.loginBrowserChoice;
    if (!browserId) resolveLoginBrowser(null);
    else if (['chrome', 'edge'].includes(browserId)) void renderLoginBrowserProfiles(browserId);
    else resolveLoginBrowser({ browserId });
  });
  $('#loginBrowserBack').addEventListener('click', () => {
    renderLoginBrowserChoices();
    setTimeout(() => $('#loginBrowserChoices button')?.focus());
  });
  $('#loginBrowserDialog').addEventListener('cancel', (event) => {
    event.preventDefault();
    resolveLoginBrowser(null);
  });
  $('#inputDialogForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const control = $('#inputDialogSelect').hidden ? $('#inputDialogValue') : $('#inputDialogSelect');
    const value = control.value;
    if (!String(value || '').trim()) {
      $('#inputDialogError').textContent = '값을 입력해주세요.';
      $('#inputDialogError').hidden = false;
      control.focus();
      return;
    }
    closeInputDialog(value);
  });
  $('#cancelInputDialog').addEventListener('click', () => closeInputDialog(null));
  $('#cancelInputDialogTop').addEventListener('click', () => closeInputDialog(null));
  $('#inputDialog').addEventListener('cancel', (event) => { event.preventDefault(); closeInputDialog(null); });
  $('#messageDialogForm').addEventListener('submit', (event) => { event.preventDefault(); closeMessageDialog(true); });
  $('#cancelMessageDialog').addEventListener('click', () => closeMessageDialog(false));
  $('#closeMessageDialog').addEventListener('click', () => closeMessageDialog(false));
  $('#messageDialog').addEventListener('cancel', (event) => { event.preventDefault(); closeMessageDialog(false); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flushWorkspaceSave(); });
  globalThis.addEventListener('pagehide', () => { void flushWorkspaceSave(); });
  document.addEventListener('click', (event) => {
    const clickedMenu = event.target.closest('details.menu');
    $$('details.menu[open]').forEach((menu) => {
      if (menu !== clickedMenu) menu.open = false;
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeMenus();
      if (cellSelection) { cellSelection = null; updateCellSelection(); }
      return;
    }
    const activeInSheet = $('#rosterTable').contains(document.activeElement);
    if (state.page !== 'roster' || !activeInSheet) return;
    const columnSelector = document.activeElement.closest?.('[data-select-column]'); const rowSelector = document.activeElement.closest?.('[data-select-row]'); const allSelector = document.activeElement.closest?.('[data-select-all]');
    if (['Enter', ' '].includes(event.key) && (columnSelector || rowSelector || allSelector)) {
      event.preventDefault();
      if (columnSelector) { const column = Number(columnSelector.dataset.selectColumn); cellSelection = { startRow: -1, endRow: Math.max(-1, state.rows.length - 1), startColumn: column, endColumn: column, dragging: false, rangeDragging: false, mode: 'column' }; }
      else if (rowSelector) { const row = Number(rowSelector.dataset.selectRow); cellSelection = { startRow: row, endRow: row, startColumn: 0, endColumn: Math.max(0, state.columns.length - 1), dragging: false, rangeDragging: false, mode: 'row' }; }
      else cellSelection = { startRow: -1, endRow: Math.max(-1, state.rows.length - 1), startColumn: 0, endColumn: Math.max(0, state.columns.length - 1), dragging: false, rangeDragging: false, mode: 'all' };
      updateCellSelection(); return;
    }
    const editingCell = document.activeElement.matches('.cell-input');
    if ((event.key === 'Delete' || event.key === 'Backspace') && cellSelection && (!editingCell || isMultiCellSelection())) {
      event.preventDefault();
      clearSelectedData();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && (!editingCell || isMultiCellSelection())) {
      event.preventDefault(); event.shiftKey ? redoRoster() : undoRoster();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y' && (!editingCell || isMultiCellSelection())) {
      event.preventDefault(); redoRoster();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && !document.activeElement.matches('.cell-input')) {
      event.preventDefault();
      cellSelection = {
        startRow: -1, endRow: Math.max(-1, state.rows.length - 1),
        startColumn: 0, endColumn: Math.max(0, state.columns.length - 1), dragging: false, mode: 'all'
      };
      updateCellSelection();
    }
  });
  document.addEventListener('copy', (event) => {
    if (state.page !== 'roster' || !cellSelection || !$('#rosterTable').contains(document.activeElement)) return;
    const active = document.activeElement;
    const bounds = selectionBounds();
    const singleDataCell = bounds && bounds.minRow === bounds.maxRow && bounds.minColumn === bounds.maxColumn && bounds.minRow >= 0;
    if (singleDataCell && active.matches('.cell-input') && active.selectionStart !== active.selectionEnd) return;
    const matrix = selectedMatrix();
    if (!matrix.length) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', selectedTsv(matrix));
    event.clipboardData.setData('text/html', selectedHtml(matrix));
    updateRosterStatus(`선택 영역 ${matrix.length}행 × ${matrix[0].length}열을 복사했습니다.`);
  });
  document.addEventListener('cut', (event) => {
    if (state.page !== 'roster' || !cellSelection || !$('#rosterTable').contains(document.activeElement)) return;
    const active = document.activeElement;
    if (active.matches('.cell-input') && !isMultiCellSelection() && active.selectionStart !== active.selectionEnd) return;
    const matrix = selectedMatrix();
    if (!matrix.length) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', selectedTsv(matrix));
    event.clipboardData.setData('text/html', selectedHtml(matrix));
    clearSelectedData();
  });
  document.addEventListener('paste', (event) => {
    if (state.page !== 'roster' || !cellSelection || !$('#rosterTable').contains(document.activeElement)) return;
    const bounds = selectionBounds(); const text = event.clipboardData?.getData('text/plain') || '';
    if (!bounds || !text) return;
    const matrix = parseDelimited(text); if (!matrix.length) return;
    if (document.activeElement.matches('.cell-input') && !isMultiCellSelection() && matrix.length === 1 && matrix[0].length === 1) return;
    event.preventDefault(); event.stopPropagation();
    const singleValue = matrix.length === 1 && matrix[0].length === 1;
    if (singleValue && (bounds.maxRow > bounds.minRow || bounds.maxColumn > bounds.minColumn)) {
      pushRosterHistory();
      for (let row = Math.max(0, bounds.minRow); row <= bounds.maxRow; row += 1) for (let col = bounds.minColumn; col <= bounds.maxColumn; col += 1) {
        while (state.rows.length <= row) state.rows.push({}); if (!isRosterRowLocked(row)) state.rows[row][state.columns[col].id] = matrix[0][0];
      }
      renderRoster(); updateComposeState(); updateRosterStatus('선택한 모든 셀에 값을 붙여넣었습니다.');
    } else if (!state.columns.length && bounds.minRow <= 0) applyTable(matrix);
    else applyMatrixAt(matrix, Math.max(0, bounds.minRow), bounds.minColumn);
  }, true);
  $('#drawerToggle').addEventListener('click', () => {
    $('#app').classList.toggle('drawer-open');
    const open = $('#app').classList.contains('drawer-open');
    $('#drawerToggle').textContent = open ? '≪' : '≫';
  });
  if (globalThis.gmailFlowDesktop) {
    $('#openWindowButton').hidden = true;
    if (new URLSearchParams(globalThis.location.search).get('workspace') === '1') {
      $('#openWorkspaceButton').hidden = false;
      $('#openWorkspaceButton').addEventListener('click', () => globalThis.gmailFlowDesktop.openWorkspace());
    }
  } else {
    $('#openWindowButton').addEventListener('click', async () => {
      $('#openWindowButton').disabled = true;
      try {
        await storage.set(WORKSPACE_DRAFT_KEY, captureWorkspace());
        await chrome.windows.create({
          url: chrome.runtime.getURL('popup.html?mode=window'),
          type: 'popup',
          width: 920,
          height: 760,
          focused: true
        });
        globalThis.close();
      } catch (error) {
        await showAlert(`창을 열지 못했습니다. ${error.message}`);
        $('#openWindowButton').disabled = false;
      }
    });
  }
  $('#backButton').addEventListener('click', goBack);
  $$('.nav-item').forEach((item) => item.addEventListener('click', () => showPage(item.dataset.page)));
  $('#sendMethod').addEventListener('change', updateComposeState);
  ['gmailLabel', 'scheduleDate', 'scheduleTime', 'subject', 'body', 'postscript'].forEach((id) => {
    $(`#${id}`).addEventListener('input', (event) => { updateComposeState(); if (['subject', 'body', 'postscript'].includes(id)) renderVariableAutocomplete(event.target); });
  });
  [$('#subject'), $('#body'), $('#postscript'), flowRichEditors.get('body').editor].forEach((target) => {
    target.addEventListener('focus', () => { composeInsertionTarget = target.isContentEditable ? 'body' : target.id; });
    target.addEventListener('click', () => renderVariableAutocomplete(target));
    target.addEventListener('keyup', (event) => { if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) renderVariableAutocomplete(target); });
    target.addEventListener('keydown', (event) => {
      if (!variableAutocompleteState || variableAutocompleteState.target !== target || $('#variableAutocomplete').hidden) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); moveVariableAutocomplete(event.key === 'ArrowDown' ? 1 : -1); }
      else if ((event.key === 'Enter' || event.key === 'Tab') && variableAutocompleteState.items.length) { event.preventDefault(); applyVariableAutocomplete(variableAutocompleteState.items[variableAutocompleteState.index]); }
      else if (event.key === 'Escape') { event.preventDefault(); hideVariableAutocomplete(); }
    });
    target.addEventListener('blur', () => setTimeout(() => { if (!$('#variableAutocomplete').matches(':hover')) hideVariableAutocomplete(); }, 100));
  });
  $('#variableAutocomplete').addEventListener('mousedown', (event) => event.preventDefault());
  $('#variableAutocomplete').addEventListener('click', (event) => { const option = event.target.closest('[data-variable-autocomplete]'); if (option) applyVariableAutocomplete(option.dataset.variableAutocomplete); });
  globalThis.addEventListener('resize', hideVariableAutocomplete);
  document.addEventListener('scroll', hideVariableAutocomplete, true);
  $('#composeVariablePalette').addEventListener('click', (event) => { const button = event.target.closest('[data-insert-variable]'); if (button) insertComposeVariable(button.dataset.insertVariable); });
  $('#emptyDraftToggle').addEventListener('click', () => {
    state.emptyDraftEnabled = !state.emptyDraftEnabled;
    $('#emptyDraftToggle').textContent = state.emptyDraftEnabled ? '－' : '＋';
    $('#emptyDraftToggle').setAttribute('aria-expanded', String(state.emptyDraftEnabled));
    $('#emptyDraftToggle').setAttribute('aria-label', state.emptyDraftEnabled ? '빈 초안 생성 설정 접기' : '빈 초안 생성 설정 펼치기');
    updateComposeState();
  });
  $('#emptyDraftCount').addEventListener('input', updateComposeState);
  $('#attachmentInput').addEventListener('change', async (event) => {
    await addAttachments([...(event.target.files || [])]);
    event.target.value = '';
  });
  $('#attachmentList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-attachment]');
    if (!button) return;
    state.attachments.splice(Number(button.dataset.removeAttachment), 1);
    renderAttachments();
  });
  $('#openAttachmentGuide').addEventListener('click', () => $('#attachmentGuideDialog').showModal());
  $('#recipientAttachmentEnabled').addEventListener('change', refreshRecipientAttachmentOptions);
  renderRecipientFileGroups();
  $('#addRecipientAttachmentGroup').addEventListener('click', () => {
    if (recipientFileGroups.length >= 50) return;
    const added = createRecipientFileGroup();
    recipientFileGroups = [...recipientFileGroups, added];
    renderRecipientFileGroups();
    document.querySelector(`[data-group-id="${added.id}"] [data-group-prefix]`)?.focus();
  });
  $('#reviewRecipientAttachments').addEventListener('click', async () => {
    if (composeAttachmentBusy || recipientFilesBusy) return;
    const options = recipientAttachmentOptions();
    const { files, fileRules } = recipientFileSelection();
    const button = $('#reviewRecipientAttachments');
    composeAttachmentBusy = true;
    button.disabled = true;
    button.textContent = '파일 확인 중…';
    $('#composeAction').disabled = true;
    try {
      const result = await prepareRecipientAttachments(getCurrentWork(), { ...options, fileRules }, files, [...state.attachments], (current, total) => {
        button.textContent = `파일 확인 중 (${current}/${total})`;
      });
      await reviewRecipientAttachmentResult(result, false, options);
    } catch (error) { await showAlert(error.message, '대상별 첨부 확인'); }
    finally { composeAttachmentBusy = false; button.disabled = false; button.textContent = '첨부 매칭 확인'; updateComposeState(); }
  });
  $('#draftEditAttachmentInput').addEventListener('change', async (event) => {
    await addDraftEditAttachments([...(event.target.files || [])]);
    event.target.value = '';
  });
  $('#draftEditAttachmentList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-draft-edit-attachment]');
    if (!button) return;
    state.draftEditAttachments.splice(Number(button.dataset.removeDraftEditAttachment), 1);
    renderDraftEditAttachments();
  });
  $('#previewButton').addEventListener('click', openPersonalizedPreview);
  $('#previewRecipient').addEventListener('change', (event) => renderPreviewItem(Number(event.target.value)));
  $('#sendReviewApproved').addEventListener('change', (event) => {
    setSendReviewApproval(sendReviewState.index, event.target.checked);
  });
  $('#sendReviewApproveAll').addEventListener('change', (event) => {
    sendReviewState.approved = GmailFlowCore.createReviewApprovalSet(sendReviewState.items.length, event.target.checked);
    renderSendReviewItem();
  });
  $('#sendReviewIntervalSeconds').addEventListener('input', updateSendReviewInterval);
  $('#closeSendReviewPdf').addEventListener('click', () => closeSendReviewPdf(true));
  $('#previousSendReviewPdf').addEventListener('click', () => void showSendReviewPdfPage(sendPdfPreview.page - 1));
  $('#nextSendReviewPdf').addEventListener('click', () => void showSendReviewPdfPage(sendPdfPreview.page + 1));
  $('#previousSendReview').addEventListener('click', () => selectSendReviewRecipient(sendReviewState.index - 1));
  $('#nextSendReview').addEventListener('click', () => selectSendReviewRecipient(sendReviewState.index + 1));
  $('#confirmSendReview').addEventListener('click', () => {
    updateSendReviewInterval();
    if (sendReviewState.method !== '임시 저장' && !$('#sendReviewIntervalSeconds').reportValidity()) return;
    if (sendReviewState.approved.size === sendReviewState.items.length) finishSendReview(true);
  });
  $('#cancelSendReview').addEventListener('click', () => finishSendReview(false));
  $('#cancelSendReviewTop').addEventListener('click', () => finishSendReview(false));
  $('#sendReviewDialog').addEventListener('cancel', (event) => {
    event.preventDefault();
    if (sendPdfPreview.file) closeSendReviewPdf(true); else finishSendReview(false);
  });
  $('#composeAction').addEventListener('click', async () => {
    if (composeAttachmentBusy || recipientFilesBusy) return;
    composeAttachmentBusy = true;
    $('#composeAction').disabled = true;
    try {
      const input = getComposeInput();
      const work = GmailFlowCore.createWorkItems(input);
      if (!work.validation.valid) { await showAlert(work.validation.errors.join('\n')); return; }
      const { method } = input;
      const count = work.items.length;
      const commonAttachments = [...state.attachments];
      const options = recipientAttachmentOptions();
      const sourceGroups = recipientFileGroups;
      const { files, fileRules } = recipientFileSelection(sourceGroups);
      const composeSnapshot = JSON.stringify(input);
      const assertComposeUnchanged = () => {
        if (composeSnapshot !== JSON.stringify(getComposeInput()) || JSON.stringify(options) !== JSON.stringify(recipientAttachmentOptions()) ||
            sourceGroups !== recipientFileGroups || commonAttachments.length !== state.attachments.length || commonAttachments.some((file, index) => file !== state.attachments[index])) {
          throw new Error('확인하는 동안 명단, 메일 내용 또는 첨부가 변경되었습니다. 다시 확인해주세요.');
        }
      };
      const connection = await sendRuntimeMessage({ type: 'connection-status' });
      if (!connection.configured || !connection.connected) {
        await showAlert(connection.configured ? '먼저 설정에서 Gmail 계정을 연결해주세요.' : '이 설치본에서 Google 로그인을 준비할 수 없습니다. 최신 설치본을 다시 설치해주세요.');
        $('#settingsDialog').showModal();
        await updateConnectionStatus();
        return;
      }
      assertComposeUnchanged();
      const scheduledAt = method === '예약 발송' ? new Date(`${input.scheduleDate}T${input.scheduleTime}`).toISOString() : '';
      let items = work.items;
      if (options.enabled) {
        $('#composeHint').textContent = '대상별로 첨부 파일을 확인하고 있습니다…';
        const result = await prepareRecipientAttachments(work, { ...options, fileRules }, files, commonAttachments, (current, total) => {
          $('#composeHint').textContent = `대상별 첨부 확인 중 (${current}/${total})`;
        });
        assertComposeUnchanged();
        if (result.errors.length) { await reviewRecipientAttachmentResult(result, false, options); return; }
        items = result.items;
      }
      let sendReviewResult = null;
      if (method === '임시 저장') {
        if (commonAttachments.length || items.some((item) => item.recipientAttachments?.length)) {
          sendReviewResult = await openSendReview(items, method, '', connection.email || '', commonAttachments);
          if (!sendReviewResult) return;
        } else if (!await showConfirm(`${count}개의 Gmail 초안을 생성할까요?`, '초안 생성 확인', '생성')) return;
      } else {
        const firstWarning = method === '예약 발송'
          ? `예약 발송 형식입니다.\n${count}명에게 ${formatDateTime(scheduledAt)}에 발송하시겠습니까?\nGmail 초안으로 저장한 뒤 온라인에서 발송하므로 등록 후 PC를 꺼도 됩니다.`
          : `즉시 발송 형식입니다.\n${count}명에게 지금 바로 발송하시겠습니까?`;
        if (!await showConfirm(firstWarning, '발송 확인', method === '예약 발송' ? '예약' : '계속')) return;
        sendReviewResult = await openSendReview(items, method, scheduledAt, connection.email || '', commonAttachments);
        if (!sendReviewResult) return;
      }
      assertComposeUnchanged();
      const batch = await sendRuntimeMessage({
        type: 'enqueue-mail-batch',
        payload: {
          name: $('#gmailLabel').value.trim() || $('#subject').value.trim() || method,
          method,
          label: $('#gmailLabel').value,
          subject: $('#subject').value,
          subjectTemplate: $('#subject').value,
          bodyTemplate: $('#body').value,
          bodyHtmlTemplate: flowRichBody('body'),
          postscriptTemplate: $('#postscript').value,
          scheduledAt,
          sendIntervalMs: (sendReviewResult?.sendIntervalSeconds || 5) * 1000,
          senderEmail: connection.email || '',
          attachments: commonAttachments,
          items
        }
      });
      await refreshMailActivity();
      state.attachments = [];
      recipientFileGroups = sourceGroups.map((group) => ({ ...group, entries: [] }));
      renderRecipientFileGroups();
      renderAttachments();
      const registrationDetail = method === '임시 저장' ? 'Gmail 임시보관함에만 저장합니다. 자동으로 발송하지 않습니다.' : (method === '예약 발송'
        ? 'Gmail 초안 저장 완료 · 예약 시각에 발송한 뒤 보낸편지함 기록까지 확인합니다.'
        : '발송한 뒤 Gmail 보낸편지함에서 실제 기록이 확인되어야 성공으로 표시됩니다.');
      await showAlert(`${batch.name} 작업이 등록되었습니다.\n현재 상태: ${statusText(batch.status)}\n${registrationDetail}`);
      showPage(method === '예약 발송' ? 'queue' : 'history');
    } catch (error) {
      await showAlert(error.message);
    } finally {
      composeAttachmentBusy = false;
      updateComposeState();
    }
  });
  $('#saveMailTemplate').addEventListener('click', async () => { closeMenus(); await saveTemplate(); });
  $('#loadMailTemplate').addEventListener('click', () => { closeMenus(); showPage('templates'); });
  $('#quickTemplateList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-quick-template-id]');
    if (!button) return;
    const template = state.templates.find((item) => item.id === button.dataset.quickTemplateId);
    if (!template) return;
    applyMailTemplate(template);
    closeMenus();
  });
  $('#rosterQuickMenu').addEventListener('click', async (event) => {
    const rosterButton = event.target.closest('[data-quick-roster-id]');
    if (rosterButton) {
      loadRosterIntoEditor(state.savedRosters.find((item) => item.id === rosterButton.dataset.quickRosterId));
      closeMenus();
      return;
    }
    const action = event.target.closest('[data-roster-action]')?.dataset.rosterAction;
    if (action === 'more') {
      closeMenus(); renderSavedRosters(); $('#rosterEditor').hidden = true; $('#savedRosterList').hidden = false; pushSubView('saved-rosters');
    } else if (action === 'save') {
      closeMenus(); await saveCurrentRoster();
    }
  });
  $('#structureQuickMenu').addEventListener('click', async (event) => {
    const structureButton = event.target.closest('[data-quick-structure-id]');
    if (structureButton) {
      applyStructureToEditor(state.structureTemplates.find((item) => item.id === structureButton.dataset.quickStructureId));
      closeMenus();
      return;
    }
    const action = event.target.closest('[data-structure-action]')?.dataset.structureAction;
    if (action === 'more') {
      closeMenus(); renderStructureTemplates(); $('#rosterEditor').hidden = true; $('#structureTemplateList').hidden = false; pushSubView('structure-templates');
    } else if (action === 'save') {
      closeMenus(); await saveStructureTemplate();
    }
  });
  $('#pasteTable').addEventListener('click', () => { closeMenus(); $('#pasteBox').hidden = false; $('#pasteInput').focus(); });
  $('#cancelPaste').addEventListener('click', () => { $('#pasteBox').hidden = true; $('#pasteInput').value = ''; });
  $('#applyPaste').addEventListener('click', () => { applyTable(parseDelimited($('#pasteInput').value)); $('#pasteBox').hidden = true; });
  $('#fileInput').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      applyTable(parseDelimited(await readDelimitedFile(file)));
    } catch (error) {
      await showAlert(`파일을 읽지 못했습니다. ${error.message}`, 'CSV 불러오기 실패');
    }
    closeMenus(); event.target.value = '';
  });
  $('#resetRoster').addEventListener('click', async () => { closeMenus(); if (blockLockedRosterReplacement()) return; if (!await showConfirm('현재 명단 편집 내용을 초기화할까요?', '명단 초기화', '초기화')) return; pushRosterHistory(); state.columns = []; state.rows = []; cellSelection = null; state.activeRosterName = ''; state.activeStructureTemplateId = ''; $('#rosterContext').textContent = '새 명단 · 연결된 명단 템플릿 없음'; renderRoster(); updateActiveRosterText(); updateComposeState(); queueMicrotask(() => $('#addColumn')?.focus()); });
  $('#rosterUndo').addEventListener('click', undoRoster);
  $('#rosterRedo').addEventListener('click', redoRoster);
  $('#rosterClearSelection').addEventListener('click', () => { closeMenus(); clearSelectedData(); });
  $('#rosterFillDown').addEventListener('click', () => { closeMenus(); editRosterSelection('fill-down'); });
  $('#rosterInsertRow').addEventListener('click', () => { closeMenus(); editRosterSelection('insert-row'); });
  $('#rosterDeleteRows').addEventListener('click', () => { closeMenus(); editRosterSelection('delete-rows'); });
  $('#rosterInsertColumn').addEventListener('click', async () => { closeMenus(); const name = await requestTextInput({ title: '컬럼 삽입', label: '컬럼 이름', defaultValue: '새 컬럼', maxLength: 100 }); if (name?.trim()) editRosterSelection('insert-column', name.trim()); });
  $('#rosterDeleteColumns').addEventListener('click', () => { closeMenus(); editRosterSelection('delete-columns'); });
  $('#importSharedRoster').addEventListener('click', importSharedRoster);
  $('#saveFilteredRoster').addEventListener('click', saveFilteredRoster);
  $('#useRoster').addEventListener('click', async () => {
    state.activeRosterName ||= '현재 명단'; updateActiveRosterText(); updateComposeState();
    if (!rosterManagerMode) { showPage('compose'); return; }
    try {
      $('#useRoster').disabled = true; $('#useRoster').textContent = '프로젝트에 저장 중…';
      ensureRosterRowIds();
      await globalThis.gmailFlowDesktop.saveWorkspaceRoster(workspaceProjectId, { columns: state.columns, rows: state.rows, name: state.activeRosterName });
      rosterManagerApplied = true;
      await globalThis.gmailFlowDesktop.closeWindow();
    } catch (error) {
      $('#useRoster').disabled = false; $('#useRoster').textContent = '프로젝트에 저장하고 닫기';
      await showAlert(error.message, '명단을 저장하지 못했습니다');
    }
  });
  $('#rosterHead').addEventListener('click', async (event) => {
    if (event.target.id === 'addColumn') {
      const name = await requestTextInput({ title: '컬럼 추가', label: '컬럼 이름', defaultValue: '이름', maxLength: 100 });
      if (name?.trim()) addColumn(name);
    }
  });
  $('#rosterHead').addEventListener('dblclick', async (event) => {
    const button = event.target.closest('.column-header');
    if (!button) return;
    const column = state.columns.find((item) => item.id === button.dataset.columnId);
    if (!column) return;
    const name = await requestTextInput({ title: '컬럼 수정', label: '컬럼 이름', defaultValue: column.name, maxLength: 100 });
    if (!name?.trim()) return;
    const role = await requestColumnRole(column.role);
    if (!role) return;
    pushRosterHistory();
    column.name = name.trim().replace(/[{}]/g, '');
    if (role === 'email') {
      state.columns.forEach((item) => { if (item.id !== column.id && item.role === 'email') item.role = 'variable'; });
    }
    column.role = role;
    state.activeStructureTemplateId = '';
    renderRoster(); updateComposeState();
  });
  $('#rosterTable').addEventListener('mousedown', (event) => {
    if (event.button !== 0 || event.target.closest('#addColumn')) return;
    const gridCell = event.target.closest('[data-sheet-row][data-sheet-column]');
    const columnSelector = event.target.closest('[data-select-column]');
    const rowSelector = event.target.closest('[data-select-row]');
    const allSelector = event.target.closest('[data-select-all]');
    if (!gridCell && !columnSelector && !rowSelector && !allSelector) return;

    let startRow;
    let endRow;
    let startColumn;
    let endColumn;
    let mode = 'cells';
    if (columnSelector) {
      startRow = -1;
      endRow = Math.max(-1, state.rows.length - 1);
      startColumn = endColumn = Number(columnSelector.dataset.selectColumn);
      mode = 'column';
    } else if (rowSelector) {
      startRow = endRow = Number(rowSelector.dataset.selectRow);
      startColumn = 0;
      endColumn = Math.max(0, state.columns.length - 1);
      mode = 'row';
    } else if (allSelector) {
      startRow = -1;
      endRow = Math.max(-1, state.rows.length - 1);
      startColumn = 0;
      endColumn = Math.max(0, state.columns.length - 1);
      mode = 'all';
    } else {
      startRow = endRow = Number(gridCell.dataset.sheetRow);
      startColumn = endColumn = Number(gridCell.dataset.sheetColumn);
    }
    $('#rosterTable').classList.remove('range-selecting');
    if (event.shiftKey && cellSelection && cellSelection.mode === mode && mode !== 'all') {
      cellSelection.endRow = endRow;
      cellSelection.endColumn = endColumn;
      cellSelection.dragging = true;
      cellSelection.rangeDragging = false;
    } else {
      cellSelection = { startRow, endRow, startColumn, endColumn, dragging: true, rangeDragging: false, mode };
    }
    updateCellSelection();

    const input = event.target.closest('.cell-input') || gridCell?.querySelector('.cell-input');
    const focusTarget = input || event.target.closest('[tabindex]') || gridCell;
    if (input) {
      // Let Chromium place the text caret at the exact clicked character.
    } else if (focusTarget && document.activeElement !== focusTarget) {
      event.preventDefault();
      focusTarget.focus({ preventScroll: true });
    } else {
      event.preventDefault();
    }
  });
  $('#rosterTable').addEventListener('dragstart', (event) => {
    // When text inside an input is selected, Chromium starts a native text
    // drag before the pointer can reach the next cell.  Cancel only that
    // transient drag while a sheet selection gesture is active; ordinary
    // click/caret and in-cell text selection remain native.
    if (cellSelection?.dragging && event.target.closest('.cell-input')) event.preventDefault();
  });
  globalThis.addEventListener('mousemove', (event) => {
    if (!cellSelection?.dragging || !(event.buttons & 1)) return;
    const pointerTarget = rosterPointerTarget(event);
    if (!pointerTarget) return;
    const gridCell = pointerTarget.closest('[data-sheet-row][data-sheet-column]');
    const columnSelector = pointerTarget.closest('[data-select-column]');
    const rowSelector = pointerTarget.closest('[data-select-row]');
    let nextRow = cellSelection.endRow;
    let nextColumn = cellSelection.endColumn;
    if (cellSelection.mode === 'column' && columnSelector) {
      nextColumn = Number(columnSelector.dataset.selectColumn);
    } else if (cellSelection.mode === 'row' && rowSelector) {
      nextRow = Number(rowSelector.dataset.selectRow);
    } else if (cellSelection.mode === 'cells' && gridCell) {
      nextRow = Number(gridCell.dataset.sheetRow);
      nextColumn = Number(gridCell.dataset.sheetColumn);
    } else return;
    if (nextRow === cellSelection.endRow && nextColumn === cellSelection.endColumn) return;
    cellSelection.endRow = nextRow;
    cellSelection.endColumn = nextColumn;
    if (!cellSelection.rangeDragging) {
      cellSelection.rangeDragging = true;
      $('#rosterTable').classList.add('range-selecting');
      const input = document.activeElement;
      if (input?.matches?.('.cell-input') && typeof input.selectionStart === 'number') input.setSelectionRange(input.selectionStart, input.selectionStart);
      globalThis.getSelection?.()?.removeAllRanges();
    }
    event.preventDefault();
    updateCellSelection();
  }, true);
  globalThis.addEventListener('mouseup', () => {
    $('#rosterTable').classList.remove('range-selecting');
    if (cellSelection) { cellSelection.dragging = false; cellSelection.rangeDragging = false; }
  });
  $('#rosterBody').addEventListener('input', (event) => {
    const input = event.target.closest('.cell-input');
    const columnId = input?.dataset.columnId;
    if (!input || !columnId || !state.columns.some((column) => column.id === columnId)) return;
    const rowIndex = Number(input.dataset.rowIndex);
    while (state.rows.length <= rowIndex) state.rows.push({});
    state.rows[rowIndex][columnId] = input.value;
    while (state.rows.length && !rowHasRosterData(state.rows.at(-1))) state.rows.pop();
    updateRosterStatus(); updateComposeState();
  });
  $('#rosterBody').addEventListener('click', async (event) => {
    const addRow = event.target.closest('#addRosterRow');
    if (addRow) {
      rosterVisibleRowFloor = Math.max(rosterVisibleRowFloor, Math.max(state.rows.length + 2, 5)) + 1;
      renderRoster();
      const rowIndex = rosterVisibleRowFloor - 1;
      setTimeout(() => $(`#rosterBody input[data-row-index="${rowIndex}"]`)?.focus(), 0);
      return;
    }
    const toggle = event.target.closest('[data-toggle-roster-row]');
    if (!toggle) return;
    const rowIndex = Number(toggle.dataset.toggleRosterRow);
    const row = state.rows[rowIndex];
    if (!row) return;
    const snapshot = rosterSnapshot();
    pushRosterHistory();
    row.__workspaceActive = row.__workspaceActive === false;
    const excluded = row.__workspaceActive === false;
    renderRoster(); updateComposeState();
    try {
      await syncWorkspaceRoster(excluded ? `${rowIndex + 1}행을 임시 제외해 프로젝트에 반영했습니다.` : `${rowIndex + 1}행을 복원해 프로젝트에 반영했습니다.`);
      if (!rosterManagerMode) updateRosterStatus(excluded ? `${rowIndex + 1}행을 임시 제외했습니다.` : `${rowIndex + 1}행을 다시 포함했습니다.`);
    } catch (error) {
      restoreRosterSnapshot(snapshot);
      await showAlert(error.message, '명단 상태를 반영하지 못했습니다');
    }
  });
  $('#rosterBody').addEventListener('focusin', (event) => { const input = event.target.closest('.cell-input[data-column-id]'); if (input) input.dataset.beforeRosterEdit = rosterSnapshot(); });
  $('#rosterBody').addEventListener('change', (event) => { const input = event.target.closest('.cell-input[data-column-id]'); if (!input?.dataset.beforeRosterEdit) return; rosterHistory.push(input.dataset.beforeRosterEdit); if (rosterHistory.length > 80) rosterHistory.shift(); rosterFuture = []; delete input.dataset.beforeRosterEdit; updateRosterStatus(); });
  $('#rosterBody').addEventListener('paste', (event) => {
    if (event.defaultPrevented) return;
    const input = event.target.closest('.cell-input');
    const pasteAnchor = event.target.closest('[data-paste-anchor="true"]');
    if (!input && !pasteAnchor) return;
    const text = event.clipboardData?.getData('text/plain') || '';
    const matrix = parseDelimited(text);
    const isStructured = matrix.length > 1 || matrix.some((row) => row.length > 1);
    if (pasteAnchor) {
      event.preventDefault();
      if (state.columns.length !== 0) return;
      if (!isStructured) { updateRosterStatus('한 셀 값만 입력하려면 먼저 컬럼을 추가하세요. 표 형태 데이터는 Ctrl+V로 바로 붙여넣을 수 있습니다.'); return; }
      applyTable(matrix);
      return;
    }
    if (!isStructured) return;
    event.preventDefault();
    const rowIndex = Number(input.dataset.rowIndex) || 0;
    const columnIndex = Number(input.dataset.columnIndex) || 0;
    applyMatrixAt(matrix, rowIndex, columnIndex);
  });
  $('#savedRosterItems').addEventListener('click', (event) => { const button = event.target.closest('[data-roster-id]'); if (button) showRosterDetail(button.dataset.rosterId); });
  $('#loadSelectedRoster').addEventListener('click', () => {
    const roster = state.savedRosters.find((item) => item.id === state.selectedRosterId);
    loadRosterIntoEditor(roster);
  });
  $('#renameRoster').addEventListener('click', async () => {
    const roster = state.savedRosters.find((item) => item.id === state.selectedRosterId); if (!roster) return;
    const name = await requestTextInput({ title: '명단 이름 변경', label: '명단 이름', defaultValue: roster.name, maxLength: 100 }); if (!name?.trim()) return;
    roster.name = name.trim(); roster.updatedAt = new Date().toISOString(); await persistNamedRoster(roster); renderRosterQuickMenu(); showRosterDetail(roster.id); state.backStack.pop();
  });
  $('#deleteRoster').addEventListener('click', async () => {
    const roster = state.savedRosters.find((item) => item.id === state.selectedRosterId); if (!roster || !await showConfirm(`“${roster.name}” 명단을 삭제할까요?`, '명단 삭제', '삭제')) return;
    state.savedRosters = state.savedRosters.filter((item) => item.id !== roster.id);
    if (launchParams.get('workspace') === '1' && globalThis.gmailFlowDesktop?.deleteSharedRoster) await globalThis.gmailFlowDesktop.deleteSharedRoster(roster.id); else await storage.set('savedRosters', state.savedRosters);
    renderSavedRosters(); renderRosterQuickMenu(); $('#savedRosterDetail').hidden = true; $('#savedRosterList').hidden = false; state.backStack.pop();
  });
  $('#templateItems').addEventListener('click', (event) => { const button = event.target.closest('[data-template-id]'); if (button) showTemplateDetail(button.dataset.templateId); });
  $('#applyTemplate').addEventListener('click', () => {
    const template = state.templates.find((item) => item.id === state.selectedTemplateId); if (!template) return;
    applyMailTemplate(template); showPage('compose');
  });
  $('#renameTemplate').addEventListener('click', async () => {
    const template = state.templates.find((item) => item.id === state.selectedTemplateId); if (!template) return;
    const name = await requestTextInput({ title: '메일 템플릿 이름 변경', label: '템플릿 이름', defaultValue: template.name, maxLength: 50 }); if (!name?.trim() || name.trim().length > 50) return;
    template.name = name.trim(); template.updatedAt = new Date().toISOString(); await storage.set('templates', state.templates); renderTemplates(); renderQuickTemplateMenu(); showTemplateDetail(template.id); state.backStack.pop();
  });
  $('#deleteTemplate').addEventListener('click', async () => {
    const template = state.templates.find((item) => item.id === state.selectedTemplateId); if (!template || !await showConfirm(`“${template.name}” 템플릿을 삭제할까요?`, '템플릿 삭제', '삭제')) return;
    state.templates = state.templates.filter((item) => item.id !== template.id);
    if (state.activeTemplateId === template.id) state.activeTemplateId = '';
    await storage.set('templates', state.templates); renderTemplates(); renderQuickTemplateMenu(); $('#templateDetailView').hidden = true; $('#templateListView').hidden = false; state.backStack.pop();
  });
  $('#structureTemplateItems').addEventListener('click', (event) => {
    const button = event.target.closest('[data-structure-template-id]'); if (button) showStructureTemplateDetail(button.dataset.structureTemplateId);
  });
  $('#applyStructureTemplate').addEventListener('click', () => {
    const template = state.structureTemplates.find((item) => item.id === state.selectedStructureTemplateId); if (!template) return;
    applyStructureToEditor(template);
  });
  $('#renameStructureTemplate').addEventListener('click', async () => {
    const template = state.structureTemplates.find((item) => item.id === state.selectedStructureTemplateId); if (!template) return;
    const name = await requestTextInput({ title: '명단 템플릿 이름 변경', label: '템플릿 이름', defaultValue: template.name, maxLength: 100 }); if (!name?.trim()) return;
    template.name = name.trim(); template.updatedAt = new Date().toISOString(); await storage.set('structureTemplates', state.structureTemplates); renderStructureTemplates(); renderStructureQuickMenu(); showStructureTemplateDetail(template.id); state.backStack.pop();
  });
  $('#deleteStructureTemplate').addEventListener('click', async () => {
    const template = state.structureTemplates.find((item) => item.id === state.selectedStructureTemplateId); if (!template || !await showConfirm(`“${template.name}” 명단 템플릿을 삭제할까요?`, '명단 템플릿 삭제', '삭제')) return;
    state.structureTemplates = state.structureTemplates.filter((item) => item.id !== template.id);
    if (state.activeStructureTemplateId === template.id) state.activeStructureTemplateId = '';
    await storage.set('structureTemplates', state.structureTemplates); renderStructureTemplates(); renderStructureQuickMenu(); $('#structureTemplateDetail').hidden = true; $('#structureTemplateList').hidden = false; state.backStack.pop();
  });
  $('#accountButton').addEventListener('click', async () => {
    $('#settingsDialog').showModal();
    renderCloudSyncStatus();
    renderOnlineSchedulerStatus();
    try { await updateConnectionStatus(); } catch (error) { $('#gmailConnectionStatus').textContent = error.message; }
  });
  $('#onlineSchedulerUrl').addEventListener('input', () => { state.onlineSchedulerConfig.url = $('#onlineSchedulerUrl').value; state.onlineSchedulerConfig.verifiedAt = ''; updateComposeState(); });
  $('#onlineSchedulerSecret').addEventListener('input', () => { state.onlineSchedulerConfig.secret = $('#onlineSchedulerSecret').value; state.onlineSchedulerConfig.verifiedAt = ''; updateComposeState(); });
  $('#testOnlineScheduler').addEventListener('click', async () => {
    const button = $('#testOnlineScheduler');
    button.disabled = true;
    button.textContent = '확인 중';
    try {
      const config = await saveOnlineSchedulerSettings({ test: true });
      const result = await sendRuntimeMessage({ type: 'online-scheduler-test', config });
      state.onlineSchedulerConfig.verifiedAt = result.verifiedAt || new Date().toISOString();
      renderOnlineSchedulerStatus(`연결됨 · ${result.senderEmail || 'Google 계정'} · ${result.triggerReady ? '1분 트리거 정상' : '트리거 확인 필요'} · 발송할 때 2~60초 간격 선택`);
      updateComposeState();
    } catch (error) {
      renderOnlineSchedulerStatus(`연결 실패 · ${error.message}`);
      await showAlert(error.message, '온라인 예약 발송 연결 실패');
    } finally {
      button.disabled = false;
      button.textContent = '연결 테스트';
    }
  });
  $('#dataStorageMode').addEventListener('change', async (event) => {
    const requestedMode = event.target.value;
    if (requestedMode === 'local') {
      clearTimeout(cloudSyncTimer);
      if (state.dataStorageMode !== 'local') cloudSyncContextRevision += 1;
      state.dataStorageMode = 'local';
      await storage.set(DATA_STORAGE_MODE_KEY, 'local');
      renderCloudSyncStatus('이 PC에만 저장하도록 변경했습니다. 내려받은 데이터는 이 PC에 유지됩니다.');
      return;
    }
    if (state.dataStorageMode !== 'drive') cloudSyncContextRevision += 1;
    state.dataStorageMode = 'drive';
    await storage.set(DATA_STORAGE_MODE_KEY, 'drive');
    renderCloudSyncStatus('Google Drive 동기화를 준비하고 있습니다…');
    if (!state.connectedEmail) {
      const connected = await requestGmailConnection();
      if (!connected) {
        if (state.dataStorageMode !== 'local') cloudSyncContextRevision += 1;
        state.dataStorageMode = 'local';
        await storage.set(DATA_STORAGE_MODE_KEY, 'local');
        renderCloudSyncStatus();
        return;
      }
    }
    await initializeCloudSync({ interactive: true, firstActivation: true });
  });
  $('#syncCloudNow').addEventListener('click', async () => {
    let firstActivation = false;
    if (!state.connectedEmail) {
      const connected = await requestGmailConnection();
      if (!connected) return;
      firstActivation = true;
    }
    await initializeCloudSync({ interactive: true, firstActivation });
  });
  $('#connectGmail').addEventListener('click', async () => {
    if (await requestGmailConnection() && state.dataStorageMode === 'drive') await initializeCloudSync({ interactive: true, firstActivation: true });
  });
  $('#switchGmail').addEventListener('click', async () => {
    if (await requestGmailConnection({ switchAccount: true }) && state.dataStorageMode === 'drive') await initializeCloudSync({ interactive: true, firstActivation: true });
  });
  $('#disconnectGmail').addEventListener('click', async () => {
    if (!await showConfirm('Google 계정에서 로그아웃할까요? 예약 작업은 다시 연결할 때까지 대기합니다.', 'Google 계정 로그아웃', '로그아웃')) return;
    cloudSyncContextRevision += 1;
    connectionStatusRequestRevision += 1;
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = null;
    state.connectedEmail = '';
    try {
      await announceCloudAccountTransition();
      await withCloudNetworkLock(async () => {
        await waitForCloudSyncIdle();
        await chrome.identity.clearAllCachedAuthTokens();
      });
      await updateConnectionStatus();
    } catch (error) {
      try { await updateConnectionStatus(); } catch (_) {}
      await showAlert(error.message, 'Google 계정 로그아웃 실패');
    }
  });
  $('#historyItems').addEventListener('click', (event) => {
    const button = event.target.closest('[data-history-batch-id]'); if (button) showHistoryBatch(button.dataset.historyBatchId);
  });
  $('#historyRecipients').addEventListener('click', (event) => {
    const button = event.target.closest('[data-history-item-id]'); if (button) showHistoryMessage(button.dataset.historyItemId);
  });
  $('#historyMessageGmailLink').addEventListener('click', async (event) => {
    event.preventDefault();
    const link = event.currentTarget;
    if (!link.href) return;
    link.setAttribute('aria-busy', 'true');
    try {
      await openGoogleUrl(link.href);
      link.title = link.dataset.accountEmail
        ? `${link.dataset.accountEmail} 계정 선택 화면을 거쳐 Chrome에서 엽니다.`
        : 'Chrome에서 Gmail을 엽니다.';
    } catch (error) {
      await showAlert(error.message, 'Gmail 열기 실패');
    } finally {
      link.removeAttribute('aria-busy');
    }
  });
  $('#editDraftBatch').addEventListener('click', openDraftBatchEditor);
  $('#refreshDraftStatus').addEventListener('click', () => {
    if (state.selectedHistoryBatchId) refreshDraftBatchStatus(state.selectedHistoryBatchId, { showErrors: true });
  });
  const closeDraftEditor = () => { if ($('#draftEditDialog').open) $('#draftEditDialog').close(); };
  $('#closeDraftEdit').addEventListener('click', closeDraftEditor);
  $('#cancelDraftEdit').addEventListener('click', closeDraftEditor);
  $('#draftEditDialog').addEventListener('cancel', (event) => { event.preventDefault(); closeDraftEditor(); });
  $('#draftEditForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const batch = state.mailBatches.find((entry) => entry.id === state.draftEditBatchId);
    if (!batch) { await showAlert('수정할 작업 기록을 찾을 수 없습니다.'); return; }
    const count = batch.items.filter((item) => item.draftId).length;
    if (!await showConfirm(`${count}개의 Gmail 초안을 현재 내용으로 일괄 수정할까요?\nGmail에서 직접 고친 내용도 덮어씁니다.`, '임시메일 일괄 수정', '수정')) return;
    const button = $('#confirmDraftEdit');
    button.disabled = true;
    button.textContent = '수정 준비 중';
    try {
      const connection = await sendRuntimeMessage({ type: 'connection-status' });
      if (!connection.connected) throw new Error('먼저 Google 계정을 다시 연결해주세요.');
      const result = await sendRuntimeMessage({
        type: 'update-draft-batch',
        batchId: batch.id,
        payload: {
          subjectTemplate: $('#draftEditSubject').value,
          bodyTemplate: $('#draftEditBody').value,
          bodyHtmlTemplate: flowRichBody('draftEditBody'),
          postscriptTemplate: $('#draftEditPostscript').value,
          attachments: state.draftEditAttachments
        }
      });
      await refreshMailActivity();
      renderDraftEditProgress();
      closeDraftEditor();
      showHistoryBatch(batch.id, { push: false });
      await showAlert(`초안 수정을 마쳤습니다.\n성공 ${result.updated}개 · 제외 ${result.skipped}개 · 실패 ${result.failed}개`, '일괄 수정 완료');
    } catch (error) {
      await refreshMailActivity();
      renderDraftEditProgress();
      await showAlert(error.message, '일괄 수정 실패');
    } finally {
      button.disabled = false;
      button.textContent = '모든 초안 수정';
    }
  });
  $('#deleteHistoryBatch').addEventListener('click', async () => {
    const batch = state.mailBatches.find((item) => item.id === state.selectedHistoryBatchId); if (!batch || !await showConfirm(`“${batch.name}” 기록을 삭제할까요?`, '기록 삭제', '삭제')) return;
    try {
      await sendRuntimeMessage({ type: 'delete-mail-batch', batchId: batch.id });
      await refreshMailActivity(); $('#historyRecipientsView').hidden = true; $('#historyListView').hidden = false; state.backStack.pop(); $('#backButton').hidden = state.backStack.length === 0;
    } catch (error) { await showAlert(error.message); }
  });
  $('#retryFailedBatch').addEventListener('click', async () => {
    const batch = state.mailBatches.find((item) => item.id === state.selectedHistoryBatchId);
    const failedItems = batch?.items.filter((item) => item.status === 'failed') || [];
    if (!batch || !failedItems.length) return;
    if (failedItems.some((item) => item.recipientAttachmentRequired && !item.recipientAttachments?.length)) {
      await showAlert('대상별 첨부 원본이 이 PC의 작업 기록에 없어 재전송하지 않았습니다. 원래 등록한 PC에서 진행해주세요.');
      return;
    }
    const connection = await sendRuntimeMessage({ type: 'connection-status' });
    if (!connection.connected) { await showAlert('이 작업의 Gmail 계정을 먼저 다시 연결해주세요.'); return; }
    if (batch.senderEmail && String(batch.senderEmail).toLowerCase() !== String(connection.email || '').toLowerCase()) {
      await showAlert(`이 작업은 ${batch.senderEmail} 계정으로 보낸 작업입니다. 같은 계정으로 연결한 뒤 다시 시도해주세요.`);
      return;
    }
    if (!await showConfirm(`미발송이 확인된 ${failedItems.length}명에게만 즉시 다시 보낼까요?\n발송 확인 및 결과 불명 대상은 포함하지 않습니다.`, '미발송 확인 대상 재전송', '본문 확인')) return;
    const retryReviewResult = await openSendReview(failedItems, '즉시 발송', '', connection.email || '', batch.attachments || []);
    if (!retryReviewResult) return;
    const button = $('#retryFailedBatch');
    button.disabled = true;
    try {
      const retried = await sendRuntimeMessage({
        type: 'enqueue-mail-batch',
        payload: {
          name: `${batch.name} · 실패 재전송`, method: '즉시 발송', senderEmail: connection.email || '', scheduledAt: '', label: '',
          sendIntervalMs: (retryReviewResult.sendIntervalSeconds || 5) * 1000,
          subjectTemplate: batch.subjectTemplate || '', bodyTemplate: batch.bodyTemplate || '', bodyHtmlTemplate: batch.bodyHtmlTemplate || '', postscriptTemplate: batch.postscriptTemplate || '',
          attachments: batch.attachments || [],
          items: failedItems.map((item) => ({ email: item.email, subject: item.subject, body: item.body, bodyHtml: item.bodyHtml || GmailFlowCore.renderRichMail(batch.bodyHtmlTemplate, item.variables || {}, batch.postscriptTemplate), variables: item.variables || {}, ...(item.recipientAttachments?.length ? { recipientAttachments: item.recipientAttachments, recipientAttachmentRequired: true } : {}) }))
        }
      });
      await refreshMailActivity();
      await showAlert(`${failedItems.length}명의 미발송 확인 대상만 새 작업으로 등록했습니다.\n안전 발송 간격으로 이어서 전송합니다.`, '재전송 등록 완료');
      showHistoryBatch(retried.id, { push: false, checkStatus: false });
    } catch (error) {
      await showAlert(error.message, '재전송 등록 실패');
    } finally {
      button.disabled = false;
    }
  });
  $('#queueItems').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-cancel-batch-id]'); if (!button) return;
    const batch = state.mailBatches.find((item) => item.id === button.dataset.cancelBatchId); if (!batch || !await showConfirm(`“${batch.name}” 작업을 취소할까요?`, '작업 취소', '취소하기')) return;
    try { await sendRuntimeMessage({ type: 'cancel-mail-batch', batchId: batch.id }); await refreshMailActivity(); }
    catch (error) { await showAlert(error.message); }
  });
  if (globalThis.chrome?.storage?.onChanged) chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.mailBatches) refreshMailActivity().then(renderDraftEditProgress);
    if (changes[CLOUD_APPLY_EPOCH_KEY]) handleExternalCloudApply(changes[CLOUD_APPLY_EPOCH_KEY].newValue);
    const accountEpochId = changes[CLOUD_ACCOUNT_EPOCH_KEY]?.newValue?.id;
    if (accountEpochId && !localAccountEpochIds.delete(accountEpochId)) {
      cloudSyncContextRevision += 1;
      connectionStatusRequestRevision += 1;
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
      state.connectedEmail = '';
      if (state.dataStorageMode === 'drive') renderCloudSyncStatus('Google 계정이 변경되었습니다. 이 창에서 다시 연결 상태를 확인해주세요.');
    }
    if (!cloudSyncApplying && !externalCloudApply && CLOUD_SYNC_KEYS.some((key) => changes[key])) {
      cloudSyncTracker.markDirty();
      armCloudSyncTimer();
    }
  });
}

async function flushCloudSyncForClose(timeoutMs = 2500) {
  if (state.dataStorageMode !== 'drive' || (!cloudSyncTracker.dirty && !cloudSyncBusy)) return true;
  if (!state.connectedEmail) {
    const remoteError = 'Google Drive 저장 모드이지만 연결된 Google 계정이 없습니다.';
    renderCloudSyncStatus(`이 PC 저장 완료 · Drive 동기화 보류 · ${remoteError}`);
    return { ok: true, localSaved: true, remotePending: true, remoteError };
  }
  let timeout = null;
  const outcome = await Promise.race([
    flushCloudSync().then(
      () => ({ settled: true, ok: true, error: null }),
      (error) => ({ settled: true, ok: false, error })
    ),
    new Promise((resolve) => { timeout = setTimeout(() => resolve({ settled: false, ok: false, error: null }), timeoutMs); })
  ]);
  clearTimeout(timeout);
  if (outcome.settled && outcome.ok) return true;
  const remoteError = outcome.error?.message || (outcome.settled
    ? 'Google Drive 동기화를 완료하지 못했습니다.'
    : 'Google Drive 동기화가 백그라운드에서 아직 끝나지 않았습니다.');
  renderCloudSyncStatus(`이 PC 저장 완료 · Drive 동기화 보류 · ${remoteError}`);
  return { ok: true, localSaved: true, remotePending: true, remoteError };
}

globalThis.flushWorkspaceEdits = async () => {
  clearTimeout(workspaceSaveTimer);
  workspaceSaveTimer = null;
  const active = document.activeElement;
  if (active && typeof active.blur === 'function') active.blur();
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (rosterManagerMode) {
    if (!rosterManagerApplied) {
      ensureRosterRowIds();
      await globalThis.gmailFlowDesktop.saveWorkspaceRoster(workspaceProjectId, { columns: state.columns, rows: state.rows, name: state.activeRosterName || '현재 명단' });
      rosterManagerApplied = true;
    }
    return true;
  }
  await flushWorkspaceSave();
  await withCloudStorageLock(() => cloudStorageWriteTail);
  return flushCloudSyncForClose();
};

async function init() {
  state.savedRosters = await storage.get('savedRosters', []);
  state.templates = await storage.get('templates', []);
  state.structureTemplates = await storage.get('structureTemplates', []);
  state.mailBatches = await storage.get('mailBatches', []);
  state.dataStorageMode = await storage.get(DATA_STORAGE_MODE_KEY, 'local') === 'drive' ? 'drive' : 'local';
  try {
    const scheduler = await sendRuntimeMessage({ type: 'online-scheduler-config-get' });
    state.onlineSchedulerConfig = { mode: 'online', url: scheduler.url, secret: scheduler.secret, verifiedAt: scheduler.verifiedAt || '' };
  } catch (_) {
    state.onlineSchedulerConfig = { mode: 'online', url: '', secret: '', verifiedAt: '' };
  }
  if (state.mailBatches.some((batch) => batch.schedulerMode === 'online' && !['completed', 'failed', 'unconfirmed', 'canceled'].includes(batch.status))) {
    try {
      await sendRuntimeMessage({ type: 'sync-online-mail-batches' });
      state.mailBatches = await storage.get('mailBatches', []);
    } catch (_) {}
  }
  state.cloudSyncMeta = await storage.get(CLOUD_SYNC_META_KEY, null);
  mountFlowRichBody('body'); mountFlowRichBody('draftEditBody');
  await restoreWorkspace();
  await restoreWorkspaceRoster();
  try { await refreshSharedRosterSources(); } catch (_) {}
  restoringWorkspace = true;
  bindEvents();
  renderRoster();
  renderSavedRosters();
  renderRosterQuickMenu();
  renderTemplates();
  renderQuickTemplateMenu();
  renderStructureTemplates();
  renderStructureQuickMenu();
  renderHistory();
  renderQueue();
  renderOperationStatus();
  renderAttachments();
  renderCloudSyncStatus();
  renderOnlineSchedulerStatus();
  updateComposeState();
  showPage(rosterManagerMode ? 'roster' : state.page);
  const accessibilityIssues = gmailFlowAccessibilityIssues();
  if (accessibilitySmoke && accessibilityIssues.length) throw new Error(`Gmail Flow accessibility smoke failed: ${accessibilityIssues.join(', ')}`);
  restoringWorkspace = false;
  try {
    const connection = await updateConnectionStatus();
    if (connection.connected && state.dataStorageMode === 'drive') await initializeCloudSync();
  } catch (_) {}
}

init();
