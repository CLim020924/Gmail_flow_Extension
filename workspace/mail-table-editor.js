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
    const select = (command, label, choices) => `<select ${prefix}-select="${command}" aria-label="${label}" title="${label}"><option value="" disabled selected>${label}</option>${choices.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select>`;
    return `<div class="mail-editor-ribbon ${flow ? '' : 'rich-toolbar'}" ${flow ? 'data-flow-tools' : `data-editor-toolbar="${editorId}"`} role="group" aria-label="본문 편집 도구">
      <section class="mail-ribbon-group"><div class="mail-ribbon-row"><span class="mail-ribbon-font-picker"><input type="text" data-mail-font-name list="${editorId}FontNames" maxlength="104" autocomplete="off" spellcheck="false" placeholder="글꼴 검색·직접 입력" aria-label="글꼴 이름" title="목록에서 고르거나 글꼴 이름을 입력·붙여넣고 Enter. 설치되지 않은 글꼴은 대체 글꼴로 표시됩니다."><datalist id="${editorId}FontNames">${fontNames.map((name) => `<option value="${name}"></option>`).join('')}</datalist><button type="button" data-mail-font-apply title="글꼴 적용 (Enter)" aria-label="글꼴 적용">✓</button></span>${select('fontSize', '크기', ['10','13','16','18','24','32','48'].map((size, i) => [i + 1, size]))}</div>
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
    if (command === 'fontGrow' || command === 'fontShrink') {
      const current = Number(document.queryCommandValue('fontSize')) || 3;
      return document.execCommand('fontSize', false, String(Math.max(1, Math.min(7, current + (command === 'fontGrow' ? 1 : -1)))));
    }
    return document.execCommand(command, false, value);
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
  globalThis.MailTableEditor = { mount, ribbon, applyTextCommand, bindFontPicker, safeFontFace };
})();
