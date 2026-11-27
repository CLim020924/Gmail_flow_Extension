/* Shared by Workspace and Gmail Flow. The mail contains only inline cell styles. */
(() => {
  const fonts = {
    sans: ['맑은 고딕', '굴림', '돋움', '나눔고딕', '나눔스퀘어', '나눔스퀘어라운드', '나눔바른고딕', '본고딕', 'Noto Sans KR', 'Noto Sans CJK KR', 'Pretendard', 'SUIT', 'Spoqa Han Sans Neo', 'Apple SD Gothic Neo', 'AppleGothic', 'Arial', 'Arial Black', 'Helvetica', 'Helvetica Neue', 'Aptos', 'Aptos Display', 'Calibri', 'Segoe UI', 'Tahoma', 'Verdana', 'Trebuchet MS', 'Century Gothic', 'Franklin Gothic Medium', 'Gill Sans', 'Futura', 'Avenir', 'Roboto', 'Inter', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Noto Sans', 'Source Sans 3', 'Ubuntu', 'DejaVu Sans', 'Helvetica Neue', 'Impact', 'Comic Sans MS', 'Microsoft YaHei', 'Meiryo', 'Yu Gothic', 'sans-serif', 'system-ui'],
    serif: ['바탕', '궁서', '나눔명조', '본명조', 'Noto Serif KR', 'Noto Serif CJK KR', '함초롬바탕', 'Times New Roman', 'Georgia', 'Cambria', 'Constantia', 'Garamond', 'Palatino Linotype', 'Book Antiqua', 'Baskerville', 'Didot', 'Noto Serif', 'Source Serif 4', 'serif'],
    mono: ['Consolas', 'Courier New', 'Courier', 'Cascadia Code', 'D2Coding', 'JetBrains Mono', 'Menlo', 'Monaco', 'SF Mono', 'Source Code Pro', 'Fira Code', 'Liberation Mono', 'monospace']
  };
  const aliases = { '맑은 고딕': 'Malgun Gothic', '굴림': 'Gulim', '돋움': 'Dotum', '바탕': 'Batang', '궁서': 'Gungsuh', '나눔고딕': 'Nanum Gothic', '나눔명조': 'Nanum Myeongjo', '본고딕': 'Noto Sans CJK KR', '본명조': 'Noto Serif CJK KR' };
  const fontNames = [...new Set([...fonts.sans, ...fonts.serif, ...fonts.mono, ...Object.values(aliases)])];
  const genericFont = /^(?:serif|sans-serif|monospace|system-ui|cursive|fantasy)$/i;
  function normalizeFontName(value) {
    const name = String(value || '').trim().replace(/^(?:"([^"]*)"|'([^']*)')$/, '$1$2').trim().replace(/\s+/g, ' ');
    return name.length <= 100 && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._&'()-]*$/u.test(name) ? name : '';
  }
  const cssFontName = (name) => genericFont.test(name) ? name.toLowerCase() : `"${name}"`;
  function safeFontFace(value) {
    const names = String(value || '').slice(0, 800).split(',').map(normalizeFontName);
    return names.length <= 8 && names.every(Boolean) ? names.map(cssFontName).join(', ') : '';
  }
  function fontStack(value) {
    const name = normalizeFontName(value);
    if (!name || genericFont.test(name)) return name.toLowerCase();
    const lower = name.toLowerCase();
    const matches = (group) => fonts[group].some((font) => font.toLowerCase() === lower || aliases[font]?.toLowerCase() === lower);
    const fallbacks = matches('mono') ? ['Consolas', 'Courier New', 'monospace'] : matches('serif') ? ['Georgia', 'Times New Roman', 'serif'] : [/[\p{Script=Hangul}]/u.test(name) ? '맑은 고딕' : 'Arial', 'sans-serif'];
    const seen = new Set();
    return [name, aliases[name], ...fallbacks].filter((font) => {
      if (!font || seen.has(font.toLowerCase())) return false;
      seen.add(font.toLowerCase()); return true;
    }).map(cssFontName).join(', ');
  }

  const icons = {
    left: '<path d="M2 4h14M2 8h9M2 12h14M2 16h9"/>', center: '<path d="M2 4h14M5 8h8M2 12h14M5 16h8"/>', right: '<path d="M2 4h14M7 8h9M2 12h14M7 16h9"/>',
    bullets: '<path d="M7 4h9M7 9h9M7 14h9M2 4h1m-1 5h1m-1 5h1"/>', numbered: '<path d="M7 4h9M7 9h9M7 14h9M2 2v4M2 8h2l-2 3h2M2 13h2v3H2"/>',
    link: '<path d="m7 11 4-4m-4 7-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 3 0m2-3 1-1a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-3 0"/>', picture: '<rect x="2" y="3" width="14" height="12" rx="1"/><path d="m3 13 4-4 3 3 2-2 4 4"/><circle cx="12" cy="7" r="1"/>',
    grid: '<rect x="2" y="2" width="14" height="14"/><path d="M2 7h14M2 11h14M7 2v14m4-14v14"/>', top: '<path d="M2 3h14M5 7h8M5 10h8"/>', middle: '<path d="M2 3h14M5 8h8M5 11h8M2 16h14"/>', bottom: '<path d="M2 16h14M5 9h8M5 12h8"/>',
    wrap: '<path d="M2 4h14M2 8h10a3 3 0 0 1 0 6H7m2-2-2 2 2 2"/>', merge: '<rect x="2" y="3" width="14" height="12"/><path d="m7 6-3 3 3 3m4-6 3 3-3 3"/>'
  };
  const icon = (name) => `<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">${icons[name]}</svg>`;
  function ribbon(kind, editorId) {
    const flow = kind === 'flow'; const prefix = flow ? 'data-flow' : 'data-rich';
    const button = (command, label, body, pressed = false) => `<button type="button" ${prefix}-command="${command}" aria-label="${label}" title="${label}"${pressed ? ' aria-pressed="false"' : ''}>${body}</button>`;
    return `<div class="mail-editor-ribbon ${flow ? '' : 'rich-toolbar'}" ${flow ? 'data-flow-tools' : `data-editor-toolbar="${editorId}"`} role="group" aria-label="본문 편집 도구">
      <section class="mail-ribbon-group"><div class="mail-ribbon-row"><span class="mail-ribbon-font-picker"><input type="text" data-mail-font-name list="${editorId}FontNames" maxlength="104" autocomplete="off" spellcheck="false" placeholder="글꼴 검색·직접 입력" aria-label="글꼴 이름" title="목록에서 고르거나 글꼴 이름을 입력·붙여넣고 Enter. 설치되지 않은 글꼴은 대체 글꼴로 표시됩니다."><datalist id="${editorId}FontNames">${fontNames.map((name) => `<option value="${name}"></option>`).join('')}</datalist><button type="button" data-mail-font-apply title="글꼴 적용 (Enter)" aria-label="글꼴 적용">✓</button></span><span class="mail-ribbon-size-picker"><input type="number" min="6" max="96" step="0.5" list="${editorId}FontSizes" placeholder="크기" aria-label="글자 크기 (pt)" title="6~96pt 숫자를 입력하고 Enter" data-mail-font-size><datalist id="${editorId}FontSizes">${[8,9,10,11,12,14,16,18,20,24,28,32,36,48,72].map((size) => `<option value="${size}"></option>`).join('')}</datalist><button type="button" data-mail-size-apply aria-label="글자 크기 적용" title="글자 크기 적용 (Enter)">✓</button></span></div>
      <div class="mail-ribbon-row">${button('bold','굵게','<b>가</b>',true)}${button('italic','기울임','<i>가</i>',true)}${button('underline','밑줄','<u>가</u>',true)}${button('strikeThrough','취소선','<s>가</s>',true)}${button('fontGrow','글자 크기 키우기','가<sup>+</sup>')}${button('fontShrink','글자 크기 줄이기','가<sup>−</sup>')}</div>
      <div class="mail-ribbon-row"><label class="mail-ribbon-color" title="글자색">글자색 <input type="color" ${prefix}-color="foreColor" value="#202124" aria-label="글자색"></label><span class="mail-ribbon-pair">${button('hiliteColor','형광펜','형광펜')}<input type="color" ${prefix}-color="hiliteColor" value="#fff2cc" aria-label="형광펜 색 선택" title="형광펜 색 선택"></span></div><span class="mail-ribbon-caption">글꼴</span></section>
      <section class="mail-ribbon-group"><div class="mail-ribbon-row">${button('justifyLeft','왼쪽 정렬',icon('left'))}${button('justifyCenter','가운데 정렬',icon('center'))}${button('justifyRight','오른쪽 정렬',icon('right'))}</div>
      <div class="mail-ribbon-row">${button('insertUnorderedList','글머리 목록',icon('bullets'))}${button('insertOrderedList','번호 목록',icon('numbered'))}${button('justifyFull','양쪽 정렬','≡')}</div>
      <div class="mail-ribbon-row">${button('outdent','내어쓰기','⇤')}${button('indent','들여쓰기','⇥')}</div><span class="mail-ribbon-caption">맞춤</span></section>
      <section class="mail-ribbon-group mail-ribbon-insert"><div class="mail-ribbon-row"><button type="button" ${flow ? 'data-flow-link' : 'data-inline-link'} title="링크 삽입" aria-label="링크 삽입">${icon('link')}</button><button type="button" ${flow ? 'data-flow-image' : 'data-inline-picture'} title="사진 삽입" aria-label="사진 삽입">${icon('picture')}</button><input type="file" accept="image/png,image/jpeg,image/gif" ${flow ? 'data-flow-file' : 'data-inline-file'} aria-label="본문 사진 선택" hidden>
      <details class="mail-ribbon-more"><summary title="본문 편집 도구 더보기" aria-label="본문 편집 도구 더보기">⋯</summary><div>${button('removeFormat','서식 지우기','서식 지우기')}</div></details></div><div class="mail-ribbon-row" data-ribbon-table-slot></div><span class="mail-ribbon-caption">삽입 · 표</span></section>
    </div>`;
  }
  function applyTextCommand(command, value = null) {
    if (command === 'fontSizeExact') {
      const selection = getSelection();
      if (!selection?.rangeCount) return false;
      const editor = document.activeElement;
      if (!editor?.isContentEditable || !editor.contains(selection.getRangeAt(0).commonAncestorContainer)) return false;
      const size = Number(value);
      if (!Number.isFinite(size) || size < 6 || size > 96) return false;
      if (selection.isCollapsed) {
        const ok = document.execCommand('insertHTML', false, `<span data-mail-size-caret style="font-size:${size}pt">\u200b</span>`);
        const node = selection.anchorNode;
        if (ok && node?.nodeType === Node.TEXT_NODE && node.textContent.endsWith('\u200b')) selection.collapse(node, node.length);
        return ok;
      }
      const before = new Set(editor.querySelectorAll('font[size="7"]'));
      document.execCommand('styleWithCSS', false, false);
      if (!document.execCommand('fontSize', false, '7')) return false;
      for (const node of editor.querySelectorAll('font[size="7"]')) {
        if (!before.has(node)) { node.removeAttribute('size'); node.style.fontSize = `${size}pt`; }
      }
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    if (command === 'fontGrow' || command === 'fontShrink') {
      const current = Number(document.queryCommandValue('fontSize')) || 3;
      return document.execCommand('fontSize', false, String(Math.max(1, Math.min(7, current + (command === 'fontGrow' ? 1 : -1)))));
    }
    return document.execCommand(command, false, value);
  }

  function stripSizeCarets(root) {
    for (const placeholder of root.querySelectorAll('[data-mail-size-caret]')) {
      const walker = document.createTreeWalker(placeholder, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (text.data.includes('\u200b')) { text.data = text.data.replace('\u200b', ''); break; }
      }
      if (!placeholder.textContent && !placeholder.children.length) placeholder.remove();
    }
  }

  let installedLookup;
  let installedAt = 0;
  function installedFonts() {
    const list = globalThis.workspaceDesktop?.listInstalledFonts || globalThis.gmailFlowDesktop?.listInstalledFonts;
    if (!list) return Promise.resolve([]);
    if (!installedLookup || Date.now() - installedAt > 60_000) {
      installedAt = Date.now();
      installedLookup = Promise.resolve().then(() => list()).catch(() => []);
    }
    return installedLookup;
  }

  function bindFontPicker(toolbar, applyFormat) {
    const sizeField = toolbar.querySelector('[data-mail-font-size]');
    const applySize = () => {
      if (!sizeField.value || !sizeField.reportValidity()) return;
      applyFormat('fontSizeExact', sizeField.value);
    };
    sizeField.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); applySize(); }
    });
    toolbar.querySelector('[data-mail-size-apply]').addEventListener('click', applySize);
    const field = toolbar.querySelector('[data-mail-font-name]');
    const knownFonts = new Set(fontNames.map((name) => name.toLowerCase()));
    const mergeInstalled = async () => {
      const names = await installedFonts();
      if (!Array.isArray(names)) return;
      const installed = [...new Set(names.map(normalizeFontName).filter(Boolean))].sort(new Intl.Collator('ko', { sensitivity: 'base', numeric: true }).compare);
      const items = new Map();
      for (const name of [...installed, ...fontNames]) {
        const key = name.toLowerCase();
        if (!items.has(key)) items.set(key, name);
      }
      const list = field.list;
      if (!list) return;
      const existing = Array.from(list.options, (option) => option.value);
      const ordered = [...items.values()];
      if (existing.length === ordered.length && existing.every((name, i) => name === ordered[i])) return;
      list.replaceChildren(...Array.from(items, ([key, name]) => {
        knownFonts.add(key);
        const option = document.createElement('option'); option.value = name; return option;
      }));
    };
    void mergeInstalled();
    field.addEventListener('focus', () => { void mergeInstalled(); });
    const apply = () => {
      const name = normalizeFontName(field.value);
      const stack = fontStack(name);
      if (!stack) {
        field.setCustomValidity('글꼴 이름을 입력하세요. 쉼표나 CSS 같은 서식 코드는 넣을 수 없습니다.');
        field.reportValidity(); return;
      }
      field.setCustomValidity('');
      field.value = name;
      applyFormat('fontName', stack);
    };
    field.addEventListener('input', (event) => {
      field.setCustomValidity('');
      // Chromium's suggestion picker supplies a native replacement rather than ordinary typing/paste.
      if (!event.isComposing && event.isTrusted && [undefined, 'insertReplacementText'].includes(event.inputType) && knownFonts.has(field.value.trim().toLowerCase())) apply();
    });
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation(); apply();
    });
    toolbar.querySelector('[data-mail-font-apply]').addEventListener('click', apply);
  }

  function gridFor(table) {
    const grid = [];
    const bounds = new Map();
    const rows = Array.from(table.rows);
    rows.forEach((row, y) => {
      grid[y] ||= [];
      let x = 0;
      for (const cell of row.cells) {
        while (grid[y][x]) x++;
        const width = cell.colSpan;
        let height = 1;
        while ((cell.rowSpan === 0 || height < cell.rowSpan) && rows[y + height]?.parentElement === row.parentElement) height++;
        bounds.set(cell, { left: x, right: x + width - 1, top: y, bottom: y + height - 1 });
        for (let dy = 0; dy < height; dy++) {
          grid[y + dy] ||= [];
          for (let dx = 0; dx < width; dx++) grid[y + dy][x + dx] = cell;
        }
        x += width;
      }
    });
    return bounds;
  }

  function columnCount(grid) {
    let count = 0;
    for (const cell of grid.values()) count = Math.max(count, cell.right + 1);
    return count;
  }
  const pixel = (value, min = 1, max = 1600) => Math.max(min, Math.min(max, Math.round(value)));
  function newCell(row, reference = null) {
    const cell = document.createElement(row.parentElement?.tagName === 'THEAD' ? 'th' : 'td');
    cell.style.border = '1px solid #999'; cell.style.padding = '4px 6px';
    cell.append(document.createElement('br')); row.insertBefore(cell, reference); return cell;
  }
  function insertTableDimensions(rows, columns) {
    const table = document.createElement('table'); table.style.borderCollapse = 'collapse';
    const body = table.createTBody();
    for (let i = 0; i < rows; i++) {
      const row = body.insertRow();
      for (let j = 0; j < columns; j++) { const cell = newCell(row); cell.style.width = '92px'; }
    }
    return table;
  }

  function changeStructure(table, action, y, x) {
    const bounds = gridFor(table); const rows = [...table.rows]; const columns = columnCount(bounds);
    if (action === 'add-row') {
      if (rows.length >= 100) return false;
      const next = rows[y + 1]?.parentElement === rows[y].parentElement ? rows[y + 1] : null;
      const row = document.createElement('tr'); rows[y].parentElement.insertBefore(row, next);
      const handled = new Set();
      for (const [cell, loc] of bounds) {
        if (loc.top <= y && loc.bottom > y) {
          cell.rowSpan = loc.bottom - loc.top + 2;
          for (let col = loc.left; col <= loc.right; col++) handled.add(col);
        }
      }
      for (let col = 0; col < columns; col++) if (!handled.has(col)) newCell(row);
    } else if (action === 'delete-row') {
      if (rows.length <= 1) return false;
      for (const [cell, loc] of bounds) {
        if (loc.top < y && loc.bottom >= y) cell.rowSpan = loc.bottom - loc.top;
        else if (loc.top === y && loc.bottom > y) {
          cell.rowSpan = loc.bottom - loc.top;
          const next = rows[y + 1];
          const ref = [...next.cells].find((candidate) => (bounds.get(candidate)?.left ?? -1) > loc.left);
          next.insertBefore(cell, ref || null);
        }
      }
      rows[y].remove();
    } else if (action === 'add-column' || action === 'delete-column') {
      if (action === 'add-column' && columns >= 30 || action === 'delete-column' && columns <= 1) return false;
      if (action === 'add-column') {
        const coveredRows = new Set();
        for (const [cell, loc] of bounds) if (loc.left <= x && loc.right > x) {
          cell.colSpan++;
          for (let row = loc.top; row <= loc.bottom; row++) coveredRows.add(row);
        }
        rows.forEach((row, i) => {
          if (coveredRows.has(i)) return;
          const ref = [...row.cells].find((cell) => (bounds.get(cell)?.left ?? -1) > x);
          newCell(row, ref || null);
        });
      } else for (const [cell, loc] of bounds) if (loc.left <= x && loc.right >= x) {
        if (cell.colSpan > 1) cell.colSpan--; else cell.remove();
      }
      // Spreadsheet colgroups describe the old column layout. Keep widths on individual cells.
      [...table.children].filter((node) => node.tagName === 'COLGROUP').forEach((node) => node.remove());
    } else return false;
    return true;
  }

  function installObjectTools(editor, toolbar, caret) {
    const surface = toolbar.parentElement;
    const slot = toolbar.querySelector('[data-ribbon-table-slot]');
    const add = document.createElement('button'); add.type = 'button'; add.textContent = '표 삽입'; add.dataset.mailObjectInsert = '';
    const settings = document.createElement('button'); settings.type = 'button'; settings.textContent = '표·사진 설정'; settings.dataset.mailObjectSettings = ''; settings.hidden = true;
    slot.append(add, settings);
    const panel = document.createElement('div'); panel.className = 'mail-object-panel'; panel.hidden = true;
    panel.innerHTML = `<div data-object-new hidden><strong>표 삽입</strong><label>행 <input type="number" min="1" max="100" value="3" data-object-rows></label><span>×</span><label>열 <input type="number" min="1" max="30" value="3" data-object-columns></label><button type="button" data-object-create>만들기</button></div>
      <div data-object-edit hidden><strong data-object-title></strong><span data-object-position></span><div data-object-table-only><button type="button" data-object-action="add-row">아래 행 추가</button><button type="button" data-object-action="delete-row">이 행 삭제</button><button type="button" data-object-action="add-column">오른쪽 열 추가</button><button type="button" data-object-action="delete-column">이 열 삭제</button></div>
      <div><label>전체 너비 <input type="number" min="30" max="1600" data-object-width></label><label data-object-height-label>전체 높이 <input type="number" min="16" max="1600" data-object-height></label><button type="button" data-object-action="object-size">적용</button></div>
      <div data-object-cell-size><label>이 행 높이 <input type="number" min="16" max="1600" data-object-row-height></label><button type="button" data-object-action="row-size">적용</button><label>이 열 너비 <input type="number" min="16" max="1600" data-object-column-width></label><button type="button" data-object-action="column-size">적용</button></div></div>
      <button type="button" data-object-close>닫기</button><small data-object-status aria-live="polite"></small>`;
    toolbar.after(panel);
    const handles = document.createElement('div'); handles.className = 'mail-object-handles'; handles.hidden = true;
    handles.innerHTML = `<button type="button" data-object-move title="끌어서 본문 안에서 이동" aria-label="끌어서 이동">✥</button><button type="button" data-object-resize title="끌어서 크기 조절" aria-label="끌어서 크기 조절">↘</button>`;
    surface.append(handles);
    const q = (key) => panel.querySelector(`[data-object-${key}]`);
    let object = null; let cell = null; let drag = null;
    const isTable = () => object?.tagName === 'TABLE';
    const getPos = () => isTable() ? gridFor(object).get(cell) || { top: 0, left: 0 } : { top: 0, left: 0 };
    const paintHandles = () => {
      if (!object || !editor.contains(object)) { handles.hidden = true; settings.hidden = true; return; }
      const r = object.getBoundingClientRect(); const e = editor.getBoundingClientRect();
      handles.hidden = r.width === 0 || r.bottom <= Math.max(0, e.top) || r.top >= Math.min(innerHeight, e.bottom) || r.right <= e.left || r.left >= e.right;
      if (handles.hidden) return;
      const position = (button, x, y) => { button.style.left = `${x}px`; button.style.top = `${y}px`; };
      position(handles.firstElementChild, Math.max(e.left, r.left) + 1, Math.max(e.top, r.top) + 1);
      position(handles.lastElementChild, Math.min(e.right, r.right) - 22, Math.min(e.bottom, r.bottom) - 22);
    };
    const updateFields = () => {
      if (!object || !editor.contains(object)) return;
      const rect = object.getBoundingClientRect(); const tabular = isTable();
      q('title').textContent = tabular ? '표 설정' : '사진 설정 (비율 유지)';
      q('height-label').hidden = !tabular; q('table-only').hidden = !tabular; q('cell-size').hidden = !tabular;
      q('width').value = pixel(rect.width); q('height').value = pixel(rect.height);
      if (tabular) {
        const { top, left } = getPos();
        q('position').textContent = `${top + 1}행 · ${left + 1}열 기준`;
        q('row-height').value = pixel(object.rows[top]?.getBoundingClientRect().height || 28);
        q('column-width').value = pixel((cell?.getBoundingClientRect().width || rect.width / columnCount(gridFor(object))) / (cell?.colSpan || 1));
      } else q('position').textContent = '';
    };
    const selectObject = (candidate, selectedCell) => {
      object = candidate; cell = selectedCell || null;
      settings.hidden = !object; if (object && !q('edit').hidden) updateFields(); paintHandles();
    };
    const targetAt = (target) => {
      const candidate = target?.closest?.('img,table');
      return candidate && editor.contains(candidate) ? candidate : null;
    };
    const show = (create) => {
      panel.hidden = false; q('new').hidden = !create; q('edit').hidden = create; q('status').textContent = '';
      if (create) q('rows').focus(); else updateFields();
    };
    const reset = () => { panel.hidden = true; q('edit').hidden = true; selectObject(null); drag = null; };
    add.addEventListener('click', () => { caret.capture(); show(true); });
    settings.addEventListener('click', () => { if (object) show(false); });
    q('close').addEventListener('click', reset);
    editor.addEventListener('click', (event) => {
      const candidate = targetAt(event.target);
      if (!candidate && !q('new').hidden) return;
      if (!candidate) reset(); else selectObject(candidate, event.target.closest('td,th'));
    });
    editor.addEventListener('contextmenu', (event) => {
      const candidate = targetAt(event.target); if (!candidate) return;
      event.preventDefault(); selectObject(candidate, event.target.closest('td,th')); show(false);
    });
    editor.addEventListener('input', paintHandles);
    document.addEventListener('scroll', paintHandles, true);
    window.addEventListener('resize', paintHandles);
    const read = (key) => { const input = q(key); return input.value && input.reportValidity() ? Number(input.value) : null; };
    const changed = () => { editor.dispatchEvent(new Event('input', { bubbles: true })); updateFields(); paintHandles(); };
    const create = () => {
      const rows = read('rows'); const columns = read('columns');
      if (!rows || !columns || rows * columns > 1500) { q('status').textContent = '한 표에 최대 1,500개 셀까지 만들 수 있습니다.'; return; }
      caret.restore();
      const range = getSelection().rangeCount && getSelection().getRangeAt(0).cloneRange();
      if (range) { range.collapse(false); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); }
      const template = insertTableDimensions(rows, columns); template.setAttribute('data-mail-object-new', '');
      if (document.execCommand('insertHTML', false, template.outerHTML + '<div><br></div>')) {
        const inserted = editor.querySelector('table[data-mail-object-new]');
        if (inserted) {
          inserted.removeAttribute('data-mail-object-new'); inserted.style.borderCollapse = 'collapse';
          for (const td of inserted.querySelectorAll('td')) { td.style.border = '1px solid #999'; td.style.padding = '4px 6px'; td.style.width = '92px'; }
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        }
        reset();
      }
    };
    q('create').addEventListener('click', create);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); reset(); return; }
      if (event.key !== 'Enter' || !event.target.matches('input')) return;
      event.preventDefault(); event.stopPropagation();
      if (!q('new').hidden) create(); else event.target.closest('div')?.querySelector('button')?.click();
    });
    const measureTable = (target) => {
      const rect = target.getBoundingClientRect();
      return { width: rect.width, height: rect.height,
        cells: [...gridFor(target).keys()].map((cell) => cell.getBoundingClientRect().width),
        rows: [...target.rows].map((row) => row.getBoundingClientRect().height),
        cols: [...target.querySelectorAll(':scope > colgroup > col')].map((col) => col.getBoundingClientRect().width) };
    };
    const resizeObject = (width, height, target = object, tableSize = null) => {
      target.style.width = `${pixel(width, 30)}px`;
      if (target.tagName === 'TABLE') {
        target.style.tableLayout = 'fixed'; target.style.height = `${pixel(height, 16)}px`;
        if (tableSize?.width > 0 && tableSize.height > 0) {
          const scaleWidth = pixel(width, 30) / tableSize.width;
          const scaleHeight = pixel(height, 16) / tableSize.height;
          [...gridFor(target).keys()].forEach((td, i) => { if (tableSize.cells[i] > 0) td.style.width = `${pixel(tableSize.cells[i] * scaleWidth, 16)}px`; if (td.style.height) td.style.removeProperty('height'); });
          [...target.rows].forEach((row, i) => { if (tableSize.rows[i] > 0) row.style.height = `${pixel(tableSize.rows[i] * scaleHeight, 16)}px`; });
          [...target.querySelectorAll(':scope > colgroup > col')].forEach((col, i) => { if (tableSize.cols[i] > 0) col.style.width = `${pixel(tableSize.cols[i] * scaleWidth, 16)}px`; });
        }
      } else { target.style.height = 'auto'; target.removeAttribute('height'); }
      target.setAttribute('width', String(pixel(width, 30)));
    };
    const restoreClone = (clone, row, col) => {
      // Replace via the native edit history; non-selected table content remains intact.
      clone.querySelectorAll('[data-mail-cell-picked]').forEach((node) => node.removeAttribute('data-mail-cell-picked'));
      const parent = object.parentNode; const index = [...parent.childNodes].indexOf(object);
      const previous = new Set(editor.querySelectorAll(clone.tagName));
      clone.setAttribute('data-mail-object-replacement', '');
      editor.focus(); const range = document.createRange(); range.selectNode(object);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      if (!document.execCommand('insertHTML', false, clone.outerHTML)) return;
      const positioned = parent.childNodes[index];
      const current = editor.querySelector('[data-mail-object-replacement]') || (positioned?.nodeName === clone.nodeName && editor.contains(positioned) && !previous.has(positioned) ? positioned : [...editor.querySelectorAll(clone.tagName)].find((node) => !previous.has(node)));
      if (current?.nodeName !== clone.nodeName) { reset(); return; }
      current.removeAttribute('data-mail-object-replacement');
      const live = [current, ...current.querySelectorAll('tr,td,th,img,col')];
      const original = [clone, ...clone.querySelectorAll('tr,td,th,img,col')];
      if (live.length === original.length) live.forEach((node, i) => {
        for (const key of ['style', 'width', 'height']) {
          const value = original[i].getAttribute(key);
          if (value != null) node.setAttribute(key, value); else node.removeAttribute(key);
        }
      });
      const chosen = clone.tagName === 'TABLE' ? [...gridFor(current)].find(([, loc]) => loc.top <= row && loc.bottom >= row && loc.left <= col && loc.right >= col)?.[0] : null;
      selectObject(current, chosen); selection.collapse(current.parentNode, [...current.parentNode.childNodes].indexOf(current) + 1); changed();
    };
    panel.addEventListener('click', (event) => {
      const action = event.target.closest('[data-object-action]')?.dataset.objectAction;
      if (!action || !object || !editor.contains(object)) return;
      const { top, left } = getPos(); const clone = object.cloneNode(true);
      if (action === 'object-size') {
        const width = read('width'); const height = isTable() ? read('height') : 0;
        if (!width || isTable() && !height) return;
        resizeObject(width, height, clone, isTable() ? measureTable(object) : null);
      } else if (isTable() && action === 'row-size') {
        const height = read('row-height'); if (!height) return;
        clone.rows[top].style.height = `${height}px`;
        [...clone.rows[top].cells].filter((td) => td.rowSpan === 1).forEach((td) => { td.style.height = `${height}px`; });
      } else if (isTable() && action === 'column-size') {
        const width = read('column-width'); if (!width) return;
        clone.style.tableLayout = 'fixed';
        const bounds = gridFor(clone);
        const delta = width - (cell?.getBoundingClientRect().width || width) / (cell?.colSpan || 1);
        const total = pixel(object.getBoundingClientRect().width + delta, 30);
        clone.style.width = `${total}px`; clone.setAttribute('width', String(total));
        for (const [td, pos] of bounds) if (pos.left === left && pos.right === left) td.style.width = `${width}px`;
        const count = columnCount(bounds); const widths = Array(count).fill(object.getBoundingClientRect().width / count);
        for (const [td, pos] of gridFor(object)) {
          if (pos.left === pos.right) widths[pos.left] = td.getBoundingClientRect().width || widths[pos.left];
        }
        widths[left] = width;
        [...clone.children].filter((node) => node.tagName === 'COLGROUP').forEach((node) => node.remove());
        const group = document.createElement('colgroup');
        widths.forEach((value) => { const col = document.createElement('col'); col.style.width = `${pixel(value, 16)}px`; group.append(col); });
        clone.insertBefore(group, [...clone.children].find((node) => node.tagName !== 'CAPTION') || null);
      } else if (!isTable() || !changeStructure(clone, action, top, left)) {
        q('status').textContent = '마지막 행·열은 삭제할 수 없고 표는 최대 100행 × 30열까지 편집할 수 있습니다.'; return;
      }
      q('status').textContent = '';
      restoreClone(clone, Math.min(top, (clone.rows?.length || 1) - 1), Math.min(left, isTable() ? columnCount(gridFor(clone)) - 1 : 0));
    });
    handles.addEventListener('pointerdown', (event) => {
      const button = event.target.closest('button');
      if (event.button !== 0 || !button || !object) return;
      event.preventDefault(); const rect = object.getBoundingClientRect();
      const move = button.hasAttribute('data-object-move');
      drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, move, object,
        before: move ? null : object.cloneNode(true), tableSize: !move && isTable() ? measureTable(object) : null };
      try { button.setPointerCapture(event.pointerId); } catch (_) {}
    });
    document.addEventListener('pointermove', (event) => {
      if (!drag || drag.pointer !== event.pointerId || drag.object !== object) return;
      const dx = event.clientX - drag.x; const dy = event.clientY - drag.y;
      if (drag.move) editor.classList.toggle('mail-object-moving', Math.abs(dx) + Math.abs(dy) > 4);
      else if (Math.abs(dx) + Math.abs(dy) > 2) { drag.changed = true; resizeObject(drag.width + dx, drag.height + dy, object, drag.tableSize); paintHandles(); }
    });
    const endDrag = (event, cancel = false) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      const action = drag; drag = null; editor.classList.remove('mail-object-moving');
      if (!object || action.object !== object || !editor.contains(object)) return;
      if (!action.move) {
        if (!action.changed) return;
        const after = object.cloneNode(true);
        const restoreNodes = [object, ...object.querySelectorAll('tr,td,th,img,col')];
        const beforeNodes = [action.before, ...action.before.querySelectorAll('tr,td,th,img,col')];
        restoreNodes.forEach((node, index) => ['style','width','height'].forEach((key) => {
          const value = beforeNodes[index]?.getAttribute(key);
          if (value == null) node.removeAttribute(key); else node.setAttribute(key, value);
        }));
        if (!cancel) { const { top, left } = getPos(); restoreClone(after, top, left); }
        else paintHandles();
        return;
      }
      if (cancel || Math.abs(event.clientX - action.x) + Math.abs(event.clientY - action.y) <= 4) return;
      handles.hidden = true;
      const destination = document.elementFromPoint(event.clientX, event.clientY);
      if (!editor.contains(destination) || object.contains(destination)) { paintHandles(); return; }
      const nearbyTable = destination.closest('table');
      const range = document.caretRangeFromPoint(event.clientX, event.clientY);
      const safeRange = range && editor.contains(range.startContainer);
      if (object.tagName === 'TABLE') {
        let block = nearbyTable || destination;
        if (block === editor && safeRange) block = range.startContainer;
        while (block && block !== editor && block.parentNode !== editor) block = block.parentNode;
        if (block === editor || !block) editor.append(object);
        else if (block.nodeType === Node.ELEMENT_NODE && event.clientY > block.getBoundingClientRect().top + block.getBoundingClientRect().height / 2) block.after(object);
        else block.before(object);
      } else if (safeRange && !object.contains(range.startContainer)) { range.collapse(true); range.insertNode(object); }
      else editor.append(object);
      changed();
    };
    document.addEventListener('pointerup', (event) => endDrag(event));
    document.addEventListener('pointercancel', (event) => endDrag(event, true));
    return { reset };
  }

  function mount(editor, toolbar) {
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.innerHTML = `${icon('grid')}<span>표 셀</span>`; toggle.setAttribute('aria-pressed', 'false');
    toggle.title = '표 셀 서식 편집'; toggle.dataset.mailTableToggle = '';
    const panel = document.createElement('div');
    panel.className = 'mail-table-panel'; panel.hidden = true;
    panel.innerHTML = `<div class="mail-ribbon-row mail-table-format"><span data-cell-status aria-live="polite"></span>
      <span class="mail-ribbon-pair"><button type="button" data-cell-action="fill" title="선택 셀 채우기">채우기</button><input type="color" data-cell-fill value="#fff2cc" aria-label="셀 채우기 색" title="셀 채우기 색"></span>
      <span class="mail-ribbon-pair"><button type="button" data-cell-action="border" title="선택 셀에 모든 테두리 적용" aria-label="모든 테두리">${icon('grid')}</button><input type="color" data-cell-ink value="#273442" aria-label="셀 테두리 색" title="셀 테두리 색"></span>
      <select data-cell-width aria-label="셀 테두리 굵기" title="셀 테두리 굵기"><option value="1">얇게</option><option value="2">보통</option><option value="3">굵게</option></select>
      <details class="mail-ribbon-more"><summary aria-label="셀 서식 더보기" title="셀 서식 더보기">⋯</summary><div><button type="button" data-cell-action="clearFill">채우기 없음</button><button type="button" data-cell-action="clearBorder">테두리 없음</button></div></details></div>
      <div class="mail-ribbon-row mail-table-align">${[['left','왼쪽 맞춤'],['center','가운데 맞춤'],['right','오른쪽 맞춤'],['top','위쪽 맞춤'],['middle','세로 가운데 맞춤'],['bottom','아래쪽 맞춤'],['wrap','셀 텍스트 줄 바꿈'],['merge','셀 병합하고 가운데 맞춤']].map(([action,label]) => `<button type="button" data-cell-action="${action}" title="${label}" aria-label="${label}">${icon(action)}</button>`).join('')}</div>`;
    (toolbar.querySelector('[data-ribbon-table-slot]') || toolbar).append(toggle);
    toolbar.append(panel);
    const status = panel.querySelector('[data-cell-status]');
    const actions = [...panel.querySelectorAll('button')];
    const marker = 'data-mail-cell-picked';
    let active = false; let dragging = null; let anchor = null; let head = null; let picked = [];
    const canMerge = (cells, grid) => {
      if (cells.length < 2 || cells.some((cell) => cell.colSpan !== 1 || cell.rowSpan !== 1 || cell.parentElement.parentElement !== cells[0].parentElement.parentElement)) return false;
      const points = cells.map((cell) => grid.get(cell));
      const xs = points.map(({ left }) => left); const ys = points.map(({ top }) => top);
      return cells.length === (Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1);
    };
    const tableOf = (cell) => cell?.closest('table');
    const ownCell = (node) => {
      const cell = (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.('td,th');
      return cell && editor.contains(cell) ? cell : null;
    };
    const clear = () => {
      picked.forEach((cell) => cell.removeAttribute(marker)); picked = [];
      status.textContent = '셀을 클릭하거나 드래그하세요.';
      actions.forEach((button) => { button.disabled = true; });
    };
    const select = (first, last) => {
      clear(); const table = tableOf(first);
      if (!editor.contains(table) || table !== tableOf(last)) return;
      const grid = gridFor(table); const a = grid.get(first); const b = grid.get(last);
      if (!a || !b) return;
      const rect = { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
      picked = [...grid].filter(([, cell]) => cell.left <= rect.right && cell.right >= rect.left && cell.top <= rect.bottom && cell.bottom >= rect.top).map(([cell]) => cell);
      picked.forEach((cell) => cell.setAttribute(marker, ''));
      status.textContent = `${picked.length}개 셀 선택`;
      actions.forEach((button) => { button.disabled = !picked.length || (button.dataset.cellAction === 'merge' && !canMerge(picked, grid)); });
    };
    const setActive = (enabled) => {
      active = enabled; dragging = null; anchor = head = null; clear();
      toggle.setAttribute('aria-pressed', String(active)); panel.hidden = !active;
      editor.toggleAttribute('data-mail-cell-mode', active);
      if (active) {
        const selection = getSelection();
        anchor = ownCell(selection?.anchorNode); head = ownCell(selection?.focusNode);
        if (anchor && head) select(anchor, head);
        selection?.removeAllRanges();
      }
    };
    toggle.addEventListener('click', () => setActive(!active));
    editor.addEventListener('pointerdown', (event) => {
      const cell = ownCell(event.target);
      if (!active || event.button !== 0 || !cell) return;
      event.preventDefault();
      if (!event.shiftKey || tableOf(anchor) !== tableOf(cell)) anchor = cell;
      head = cell; dragging = event.pointerId; select(anchor, head); getSelection()?.removeAllRanges();
    });
    editor.addEventListener('pointermove', (event) => {
      if (dragging === null || dragging !== event.pointerId) return;
      const cell = ownCell(document.elementFromPoint(event.clientX, event.clientY));
      if (cell && cell !== head && tableOf(cell) === tableOf(anchor)) { head = cell; select(anchor, head); }
    });
    const stopDrag = (event) => { if (event.pointerId === dragging) dragging = null; };
    document.addEventListener('pointerup', stopDrag, true);
    document.addEventListener('pointercancel', stopDrag, true);
    const escape = (event) => {
      if (!active || event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); setActive(false); toggle.focus();
    };
    toolbar.addEventListener('keydown', escape); editor.addEventListener('keydown', escape);
    panel.addEventListener('click', (event) => {
      const action = event.target.closest('[data-cell-action]')?.dataset.cellAction;
      if (!action || !picked.length) return;
      const table = tableOf(picked[0]);
      if (!editor.contains(table) || picked.some((cell) => !table.contains(cell))) { setActive(false); return; }
      const grid = gridFor(table); const cells = [...grid.keys()];
      if (action === 'merge' && !canMerge(picked, grid)) return;
      const targets = picked.map((cell) => cells.indexOf(cell));
      const anchorIndex = cells.indexOf(anchor); const headIndex = cells.indexOf(head);
      const clone = table.cloneNode(true);
      clone.querySelectorAll(`[${marker}]`).forEach((node) => node.removeAttribute(marker));
      let updated = [...gridFor(clone).keys()];
      const fill = panel.querySelector('[data-cell-fill]').value;
      const ink = panel.querySelector('[data-cell-ink]').value;
      const width = panel.querySelector('[data-cell-width]').value;
      const mergedIndex = targets[0];
      if (action === 'merge') {
        const main = updated[mergedIndex]; const points = picked.map((cell) => grid.get(cell));
        const xs = points.map(({ left }) => left); const ys = points.map(({ top }) => top);
        main.colSpan = Math.max(...xs) - Math.min(...xs) + 1; main.rowSpan = Math.max(...ys) - Math.min(...ys) + 1;
        main.style.textAlign = 'center';
        for (const index of targets.slice(1)) {
          const next = updated[index];
          if (next.textContent.trim() || next.querySelector('img,table')) {
            if (main.textContent.trim() || main.querySelector('img,table')) main.append(document.createElement('br'));
            main.append(...next.childNodes);
          }
          next.remove();
        }
        updated = [...gridFor(clone).keys()];
      } else targets.forEach((index) => {
        const { style } = updated[index];
        if (action === 'fill' || action === 'clearFill') style.background = action === 'fill' ? fill : 'transparent';
        else if (action === 'border' || action === 'clearBorder') style.border = action === 'border' ? `${width}px solid ${ink}` : '0 none transparent';
        else if (['left','center','right'].includes(action)) style.textAlign = action;
        else if (['top','middle','bottom'].includes(action)) style.verticalAlign = action;
        else if (action === 'wrap') style.whiteSpace = picked.every((cell) => cell.style.whiteSpace === 'normal') ? 'nowrap' : 'normal';
      });
      const parent = table.parentNode; const index = [...parent.childNodes].indexOf(table);
      clear(); editor.focus();
      const selection = getSelection(); const range = document.createRange(); range.selectNode(table);
      selection.removeAllRanges(); selection.addRange(range);
      if (!document.execCommand('insertHTML', false, clone.outerHTML)) { select(anchor, head); return; }
      const replaced = parent.childNodes[index];
      const edit = replaced?.nodeName === 'TABLE' ? [...gridFor(replaced).keys()] : [];
      // Chromium's insertHTML can drop a border style when it matches the editor's CSS.
      // Restore the explicit inline styles so mail clients don't need that stylesheet.
      if (edit.length === updated.length) {
        edit.forEach((cell, i) => {
          const style = updated[i].getAttribute('style');
          if (style === null) cell.removeAttribute('style'); else cell.setAttribute('style', style);
        });
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      }
      anchor = edit[action === 'merge' ? mergedIndex : anchorIndex] || null;
      head = edit[action === 'merge' ? mergedIndex : headIndex] || null;
      if (anchor && head) select(anchor, head);
      selection.removeAllRanges(); toggle.focus();
    });
    editor.addEventListener('input', () => {
      if (active && anchor && !editor.contains(anchor)) clear();
    });
    return { reset: () => setActive(false) };
  }
  globalThis.MailTableEditor = { mount, ribbon, applyTextCommand, bindFontPicker, safeFontFace, stripSizeCarets, installObjectTools };
})();
