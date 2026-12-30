(function attachGmailFlowCore(globalScope) {
  const VARIABLE_PATTERN = /\{([^{}\r\n]+)\}/g;
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const GMAIL_FLOW_ROW_ID_KEY = '__gmailFlowRowId';

  const cleanText = (value) => String(value ?? '').trim();
  const usableColumns = (columns) => (columns || []).filter((column) => column.role !== 'excluded' && cleanText(column.name));
  const activeRows = (rows, columns) => {
    const columnIds = Array.isArray(columns)
      ? new Set(columns.map((column) => cleanText(column?.id)).filter(Boolean))
      : null;
    return (rows || []).filter((row) => row?.__workspaceActive !== false && Object.entries(row || {})
      .some(([key, value]) => !key.startsWith('__') && (!columnIds || columnIds.has(key)) && cleanText(value)));
  };

  function getVariableNames(columns) {
    return usableColumns(columns).map((column) => cleanText(column.name));
  }

  function extractVariables(...texts) {
    const found = [];
    texts.forEach((text) => {
      for (const match of String(text ?? '').matchAll(VARIABLE_PATTERN)) {
        const name = cleanText(match[1]);
        if (name && !found.includes(name)) found.push(name);
      }
    });
    return found;
  }

  function createVariableMap(columns, row) {
    const variables = {};
    usableColumns(columns).forEach((column) => {
      const name = cleanText(column.name);
      if (!(name in variables)) variables[name] = String(row?.[column.id] ?? '');
    });
    return variables;
  }

  function renderText(text, variables) {
    return String(text ?? '').replace(VARIABLE_PATTERN, (source, rawName) => {
      const name = cleanText(rawName);
      return Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : source;
    });
  }

  function isValidEmail(value) {
    return EMAIL_PATTERN.test(cleanText(value));
  }

  function createReviewApprovalSet(itemCount, approved) {
    const count = Number.isSafeInteger(Number(itemCount)) ? Math.max(0, Number(itemCount)) : 0;
    return approved ? new Set(Array.from({ length: count }, (_value, index) => index)) : new Set();
  }

  function reviewApprovalState(itemCount, approvedIndexes) {
    const count = Number.isSafeInteger(Number(itemCount)) ? Math.max(0, Number(itemCount)) : 0;
    const approvedCount = [...(approvedIndexes || [])].filter((index) => Number.isInteger(index) && index >= 0 && index < count).length;
    return { approvedCount, all: count > 0 && approvedCount === count, partial: approvedCount > 0 && approvedCount < count };
  }

  function getEmailColumns(columns) {
    const explicit = (columns || []).filter((column) => column.role === 'email');
    if (explicit.length) return explicit;
    const inferred = usableColumns(columns).filter((column) => /^(이메일|메일|email|e-mail|email address)$/i.test(cleanText(column.name)));
    return inferred.length === 1 ? inferred : [];
  }

  function validateLabel(label) {
    const normalized = String(label ?? '').replace(/\s+/g, ' ').trim();
    if (!normalized) return { normalized: '', error: '' };
    if (normalized.length > 50) return { normalized, error: '라벨은 50자 이하여야 합니다.' };
    if (/[\[\]\/]/.test(normalized)) return { normalized, error: '라벨에는 [, ], / 문자를 사용할 수 없습니다.' };
    return { normalized, error: '' };
  }

  function validateCompose(input) {
    const columns = input.columns || [];
    const rows = activeRows(input.rows, columns);
    const method = input.method || '임시 저장';
    const errors = [];
    const variableNames = getVariableNames(columns);
    const duplicateVariables = variableNames.filter((name, index) => variableNames.indexOf(name) !== index);
    if (duplicateVariables.length) errors.push(`중복된 컬럼 이름이 있습니다: ${[...new Set(duplicateVariables)].join(', ')}`);

    const requestedVariables = extractVariables(input.subject, input.body, input.postscript);
    const unknownVariables = requestedVariables.filter((name) => !variableNames.includes(name));
    if (unknownVariables.length) errors.push(`명단에 없는 변수가 있습니다: ${unknownVariables.map((name) => `{${name}}`).join(', ')}`);

    const labelResult = validateLabel(method === '즉시 발송' ? '' : input.label);
    if (labelResult.error) errors.push(labelResult.error);

    const emailColumns = getEmailColumns(columns);
    if (emailColumns.length > 1) errors.push('수신 이메일 역할은 하나의 컬럼에만 지정해야 합니다.');
    if (method !== '임시 저장' && emailColumns.length === 0) errors.push('수신 이메일 역할로 지정된 컬럼이 필요합니다.');

    if (method !== '임시 저장') {
      if (!cleanText(input.subject)) errors.push('제목을 입력해야 합니다.');
      if (!cleanText(input.body)) errors.push('내용을 입력해야 합니다.');
    }

    const emailColumn = emailColumns.length === 1 ? emailColumns[0] : null;
    if (emailColumn) {
      const emails = rows.map((row) => cleanText(row[emailColumn.id]).toLowerCase());
      if (method !== '임시 저장') {
        const missingRows = emails.reduce((list, email, index) => (!email ? [...list, index + 1] : list), []);
        if (missingRows.length) errors.push(`이메일이 비어 있는 데이터 행: ${missingRows.join(', ')}`);
      }
      const invalidRows = emails.reduce((list, email, index) => (email && !isValidEmail(email) ? [...list, index + 1] : list), []);
      if (invalidRows.length) errors.push(`이메일 형식이 잘못된 데이터 행: ${invalidRows.join(', ')}`);
      const duplicates = emails.filter((email, index) => email && emails.indexOf(email) !== index);
      if (duplicates.length) errors.push(`중복 이메일이 있습니다: ${[...new Set(duplicates)].join(', ')}`);
    }

    if (method === '예약 발송') {
      const scheduledAt = new Date(`${input.scheduleDate || ''}T${input.scheduleTime || ''}`);
      if (!input.scheduleDate || !input.scheduleTime || Number.isNaN(scheduledAt.getTime())) errors.push('예약 날짜와 시간을 올바르게 입력해야 합니다.');
      else if (scheduledAt.getTime() <= Date.now()) errors.push('예약 시간은 현재보다 미래여야 합니다.');
    }

    const emptyCount = input.emptyDraftEnabled ? Math.max(0, Number(input.emptyDraftCount) || 0) : 0;
    if (method === '임시 저장' && rows.length + emptyCount === 0) errors.push('명단을 입력하거나 빈 초안 생성 개수를 지정해주세요.');
    if (method !== '임시 저장' && rows.length === 0) errors.push('발송할 명단 데이터가 없습니다.');

    return { valid: errors.length === 0, errors, rows, emailColumns, variableNames, normalizedLabel: labelResult.normalized };
  }

  const escapeMailText = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  function recoverExcelClipboardHtml(clipboard, fragment, plainText = '') {
    if (typeof fragment !== 'string' || !/<(?:tr|td)\b/i.test(fragment) || fragment.length > 524288) return '';
    const normalize = (value) => value.trim().replace(/\r\n/g, '\n');
    const nativeFragment = normalize(clipboard.readHTML());
    const text = typeof plainText === 'string' && plainText.length < 524288 ? normalize(plainText) : '';
    if (!nativeFragment || !/<(?:tr|td)\b/i.test(nativeFragment)) return '';
    if (!normalize(fragment).includes(nativeFragment) && !(text && text === normalize(clipboard.readText()))) return '';
    const raw = clipboard.readBuffer('HTML Format');
    if (raw.length > 1048576) return '';
    const html = raw.toString('utf8');
    if (!/urn:schemas-microsoft-com:office:excel|mso-number-format/i.test(html)) return '';
    // Return only the declarations, not clipboard file locations or extra document content.
    return [...html.matchAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi)].map((match) => match[0]).join('') + nativeFragment;
  }
  const inlineImagePattern = /^data:(image\/(png|jpeg|gif));base64,([A-Za-z0-9+/]+={0,2})$/i;
  function renderRichMail(template, variables, postscript) {
    if (!template) return '';
    const html = String(template).split(/(<[^>]*>)/g).map((part, index) => index % 2 ? part : part.replace(VARIABLE_PATTERN, (token, name) => {
      const key = cleanText(name.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
      return Object.prototype.hasOwnProperty.call(variables, key) ? escapeMailText(variables[key]).replace(/\r?\n/g, '<br>') : token;
    })).join('');
    return html + (cleanText(postscript) ? '<br><br>' + escapeMailText(renderText(postscript, variables)).replace(/\r?\n/g, '<br>') : '');
  }
  function splitInlineImages(value, prefix = 'gmail-flow') {
    const html = String(value || '');
    if (html.length > 2300000) throw new Error('서식 본문이 너무 큽니다.');
    const images = [];
    const rewritten = html.replace(/<img\b[^>]*>/gi, (tag) => {
      const match = (tag.match(/\ssrc="([^"]*)"/i)?.[1] || '').match(inlineImagePattern);
      if (!match || match[3].length > 699052 || images.length >= 3) throw new Error('본문 이미지는 PNG·JPG·GIF로 한 장당 512KB, 최대 3장까지 넣을 수 있습니다.');
      const [, type, ext, data] = match;
      if (data.length % 4 !== 0 || data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) > 512 * 1024 ||
          !({ png: /^iVBORw0KGgo/, jpeg: /^\/9j\//, gif: /^R0lGOD(?:dh|lh)/ }[ext.toLowerCase()]).test(data)) throw new Error('본문 이미지 데이터가 올바르지 않습니다.');
      const id = `${prefix}-${images.length + 1}`;
      images.push({ id, type: type.toLowerCase(), data, name: `inline-${images.length + 1}.${ext.toLowerCase()}` });
      const width = Number(tag.match(/\swidth="(\d{1,4})"/i)?.[1]);
      const sized = Number.isInteger(width) && width >= 30 && width <= 1600;
      return `<img src="cid:${id}" alt="본문 이미지"${sized ? ` width="${width}"` : ''} style="${sized ? `width:${width}px;` : ''}max-width:100%;height:auto">`;
    });
    return { html: rewritten, images };
  }

  function createWorkItems(input) {
    const validation = validateCompose(input);
    const emailColumn = validation.emailColumns[0];
    const bodyTemplate = [String(input.body || '').trim(), String(input.postscript || '').trim()].filter(Boolean).join('\n\n');
    const items = validation.rows.map((row, index) => {
      const variables = createVariableMap(input.columns, row);
      const email = emailColumn ? cleanText(row[emailColumn.id]).toLowerCase() : '';
      return {
        id: `roster-${index + 1}`,
        type: 'roster',
        rowNumber: index + 1,
        email,
        variables,
        subject: renderText(input.subject, variables),
        body: renderText(bodyTemplate, variables),
        ...(input.bodyHtml ? { bodyHtml: renderRichMail(input.bodyHtml, variables, input.postscript) } : {})
      };
    });

    const emptyCount = input.method === '임시 저장' && input.emptyDraftEnabled
      ? Math.max(0, Number(input.emptyDraftCount) || 0)
      : 0;
    const blankVariables = Object.fromEntries(validation.variableNames.map((name) => [name, '']));
    for (let index = 0; index < emptyCount; index += 1) {
      items.push({
        id: `blank-${index + 1}`,
        type: 'blank',
        rowNumber: null,
        email: '',
        variables: { ...blankVariables },
        subject: renderText(input.subject, blankVariables),
        body: renderText(bodyTemplate, blankVariables),
        ...(input.bodyHtml ? { bodyHtml: renderRichMail(input.bodyHtml, blankVariables, input.postscript) } : {})
      });
    }
    return { validation, items };
  }

  function createSyncRevisionTracker() {
    let revision = 0;
    let dirty = false;
    return {
      markDirty() {
        revision += 1;
        dirty = true;
        return revision;
      },
      capture() { return revision; },
      markUploaded(uploadedRevision) {
        dirty = revision !== uploadedRevision;
        return !dirty;
      },
      clear() { dirty = false; },
      get dirty() { return dirty; }
    };
  }

  const MISSING = Symbol('missing');

  function cloneStorageValue(value) {
    if (value === MISSING || value == null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(cloneStorageValue);
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneStorageValue(entry)]));
  }

  function storageValuesEqual(left, right) {
    if (Object.is(left, right)) return true;
    if (left === MISSING || right === MISSING || left == null || right == null) return false;
    if (Array.isArray(left) || Array.isArray(right)) {
      return Array.isArray(left)
        && Array.isArray(right)
        && left.length === right.length
        && left.every((entry, index) => storageValuesEqual(entry, right[index]));
    }
    if (typeof left !== 'object' || typeof right !== 'object') return false;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length
      && leftKeys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && storageValuesEqual(left[key], right[key]));
  }

  function storageEntryIdentity(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
    if (cleanText(entry.id)) return `id:${String(entry.id)}`;
    if (cleanText(entry[GMAIL_FLOW_ROW_ID_KEY])) return `gmail-row:${String(entry[GMAIL_FLOW_ROW_ID_KEY])}`;
    if (cleanText(entry.__workspacePersonId)) return `workspace-person:${String(entry.__workspacePersonId)}`;
    return '';
  }

  function canMergeByIdentity(...collections) {
    const entries = collections.flatMap((collection) => Array.isArray(collection) ? collection : []);
    if (!entries.length) return false;
    return entries.every((entry) => storageEntryIdentity(entry))
      && collections.every((collection) => {
        if (!Array.isArray(collection)) return true;
        const ids = collection.map(storageEntryIdentity);
        return new Set(ids).size === ids.length;
      });
  }

  function stableStorageHash(value) {
    const canonicalize = (entry) => {
      if (Array.isArray(entry)) return entry.map(canonicalize);
      if (!entry || typeof entry !== 'object') return entry;
      return Object.fromEntries(Object.keys(entry)
        .filter((key) => !key.startsWith('__'))
        .sort()
        .map((key) => [key, canonicalize(entry[key])]));
    };
    const text = JSON.stringify(canonicalize(value));
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function normalizeRosterRows(rows, scope) {
    if (!Array.isArray(rows)) return rows;
    return rows.map((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row) || cleanText(row[GMAIL_FLOW_ROW_ID_KEY])) {
        return cloneStorageValue(row);
      }
      return {
        ...cloneStorageValue(row),
        [GMAIL_FLOW_ROW_ID_KEY]: `legacy-${stableStorageHash({ scope, index, row })}`
      };
    });
  }

  function normalizeCloudStorageValue(key, value) {
    const normalized = cloneStorageValue(value);
    if (key === 'workspaceDraft' && normalized && typeof normalized === 'object' && !Array.isArray(normalized)) {
      normalized.rows = normalizeRosterRows(normalized.rows, 'workspaceDraft');
    } else if (key === 'savedRosters' && Array.isArray(normalized)) {
      normalized.forEach((roster, rosterIndex) => {
        if (!roster || typeof roster !== 'object' || Array.isArray(roster)) return;
        roster.rows = normalizeRosterRows(roster.rows, `savedRoster:${cleanText(roster.id) || rosterIndex}`);
      });
    }
    return normalized;
  }

  function mergeStorageValue(base, localValue, latestValue) {
    if (storageValuesEqual(localValue, base)) return cloneStorageValue(latestValue);
    if (storageValuesEqual(latestValue, base) || storageValuesEqual(localValue, latestValue)) return cloneStorageValue(localValue);

    if (localValue === MISSING) return cloneStorageValue(latestValue);
    if (latestValue === MISSING) return cloneStorageValue(localValue);

    if (Array.isArray(localValue) && Array.isArray(latestValue)) {
      const baseArray = Array.isArray(base) ? base : [];
      if (canMergeByIdentity(baseArray, localValue, latestValue)) {
        const baseById = new Map(baseArray.map((entry) => [storageEntryIdentity(entry), entry]));
        const localById = new Map(localValue.map((entry) => [storageEntryIdentity(entry), entry]));
        const latestById = new Map(latestValue.map((entry) => [storageEntryIdentity(entry), entry]));
        const ids = [...new Set([
          ...localValue.map(storageEntryIdentity),
          ...latestValue.map(storageEntryIdentity),
          ...baseArray.map(storageEntryIdentity)
        ])];
        return ids.flatMap((id) => {
          const merged = mergeStorageValue(
            baseById.has(id) ? baseById.get(id) : MISSING,
            localById.has(id) ? localById.get(id) : MISSING,
            latestById.has(id) ? latestById.get(id) : MISSING
          );
          return merged === MISSING ? [] : [merged];
        });
      }

      const length = Math.max(Array.isArray(base) ? base.length : 0, localValue.length, latestValue.length);
      return Array.from({ length }, (_, index) => mergeStorageValue(
        Array.isArray(base) && index < base.length ? base[index] : MISSING,
        index < localValue.length ? localValue[index] : MISSING,
        index < latestValue.length ? latestValue[index] : MISSING
      )).filter((entry) => entry !== MISSING);
    }

    const localIsObject = localValue && typeof localValue === 'object' && !Array.isArray(localValue);
    const latestIsObject = latestValue && typeof latestValue === 'object' && !Array.isArray(latestValue);
    if (localIsObject && latestIsObject) {
      const baseObject = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
      const keys = new Set([...Object.keys(baseObject), ...Object.keys(localValue), ...Object.keys(latestValue)]);
      const merged = {};
      keys.forEach((key) => {
        const value = mergeStorageValue(
          Object.prototype.hasOwnProperty.call(baseObject, key) ? baseObject[key] : MISSING,
          Object.prototype.hasOwnProperty.call(localValue, key) ? localValue[key] : MISSING,
          Object.prototype.hasOwnProperty.call(latestValue, key) ? latestValue[key] : MISSING
        );
        if (value !== MISSING) merged[key] = value;
      });
      return merged;
    }

    // Both windows changed the same scalar. The current window's explicit edit wins;
    // unchanged stale fields have already selected latestValue above.
    return cloneStorageValue(localValue);
  }

  function mergeCloudStorageValue(key, baseline, localValue, latestValue) {
    if (!['savedRosters', 'templates', 'structureTemplates', 'workspaceDraft'].includes(key)) {
      throw new Error(`Unsupported cloud storage key: ${key}`);
    }
    return mergeStorageValue(baseline, localValue, latestValue);
  }

  // Keep the complete identity (including team/role); strip display punctuation, not letters or digits.
  const attachmentIdentity = (value) => {
    const text = cleanText(value).normalize('NFC');
    return /[\uFFFD\p{Cf}\p{Co}]/u.test(text) ? '' : text.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  };

  function matchRecipientAttachments(recipients, files, { prefix = '', suffix = '', fileRules = null } = {}) {
    const errors = [];
    const byIdentity = new Map();
    const emails = new Set();
    const groups = recipients.map((recipient, index) => {
      const key = attachmentIdentity(recipient.value);
      const email = cleanText(recipient.email).toLowerCase();
      if (!key || !isValidEmail(email)) errors.push(`${index + 1}번째 대상: 이름과 받는 이메일이 모두 필요합니다.`);
      if (emails.has(email)) errors.push(`${email}: 명단에 이메일이 중복됩니다.`);
      emails.add(email);
      const group = { ...recipient, key, files: [] };
      if (byIdentity.has(key)) {
        byIdentity.set(key, null);
        errors.push(`${recipient.value}: 명단에서 구분할 수 없는 이름입니다.`);
      } else byIdentity.set(key, group);
      return group;
    });
    const compile = (rule) => ({ prefix: String(rule.prefix || '').normalize('NFC'), suffixes: [...new Set(String(rule.suffix || '').normalize('NFC').split(/\r?\n/).filter((tail) => tail.trim()))], label: rule.label || '' });
    const defaultRule = compile({ prefix, suffix });
    const cachedRules = new Map();
    const filenames = new Set();
    for (const file of files) {
      const duplicateKey = String(file.name).normalize('NFC').toLowerCase();
      if (filenames.has(duplicateKey)) {
        errors.push(`${file.name}: 이름이 같은 파일이 두 개 이상 있습니다. 잘못 선택한 파일을 제거해주세요.`);
        continue;
      }
      filenames.add(duplicateKey);
      const provided = fileRules?.get(file);
      if (fileRules && !provided) { errors.push(`${file.name}: 파일 묶음을 찾지 못했습니다.`); continue; }
      if (provided && !cachedRules.has(provided)) cachedRules.set(provided, compile(provided));
      const { prefix, suffixes, label } = provided ? cachedRules.get(provided) : defaultRule;
      const context = label ? `${label} · ${file.name}` : file.name;
      const stem = String(file.name).normalize('NFC').replace(/\.[^.]+$/, '');
      const tails = suffixes.length ? suffixes.filter((tail) => stem.endsWith(tail)) : [''];
      if (!stem.startsWith(prefix) || tails.length !== 1 || stem.length <= prefix.length + tails[0].length) {
        errors.push(`${context}: 지정한 앞말·뒷말을 뗀 이름을 찾지 못했습니다.`);
        continue;
      }
      const key = attachmentIdentity(stem.slice(prefix.length, stem.length - tails[0].length));
      const recipient = byIdentity.get(key);
      if (!recipient) errors.push(`${context}: 유일하게 일치하는 명단 이름이 없습니다.`);
      else recipient.files.push(file);
    }
    for (const group of groups) {
      if (!group.files.length) errors.push(`${group.value || group.email || '이름 없음'}: 일치하는 파일이 없습니다.`);
    }
    return { groups, errors };
  }

  function parseAttachmentPageRange(value, maxCount = 9999) {
    const text = cleanText(value);
    if (!text) return null;
    const parts = text.match(/^(\d{1,4})(?:\s*[-–~]\s*(\d{1,4}))?$/u);
    const first = Number(parts?.[1]);
    const last = Number(parts?.[2] || parts?.[1]);
    if (!parts || first < 1 || last < first || last - first >= maxCount) throw new Error(`페이지는 2 또는 2-4처럼 입력해주세요.${maxCount < 9999 ? ` 한 범위는 최대 ${maxCount}쪽입니다.` : ''}`);
    return { first, last };
  }

  function verifyRecipientPdfLines(lines, { expected, identities, label }) {
    const tag = attachmentIdentity(label);
    // Match a complete field value, never a substring or a join across lines.
    const fields = lines.flatMap((line) => {
      if (!tag) return [attachmentIdentity(line)];
      const colon = line.search(/[:：]/u);
      return colon >= 0 && attachmentIdentity(line.slice(0, colon)) === tag ? [attachmentIdentity(line.slice(colon + 1))] : [];
    });
    if (tag) return fields.length === 1 && fields[0] === expected;
    const known = new Set(identities);
    const matching = fields.filter((field) => known.has(field));
    return matching.length === 1 && matching[0] === expected;
  }

  const api = { activeRows, createReviewApprovalSet, createSyncRevisionTracker, createVariableMap, createWorkItems, escapeMailText, extractVariables, getVariableNames, isValidEmail, matchRecipientAttachments, mergeCloudStorageValue, normalizeCloudStorageValue, parseAttachmentPageRange, recoverExcelClipboardHtml, renderRichMail, renderText, reviewApprovalState, splitInlineImages, validateCompose, validateLabel, verifyRecipientPdfLines };
  globalScope.GmailFlowCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
