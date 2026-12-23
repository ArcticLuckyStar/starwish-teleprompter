/* ==========================================================================
   02 · 稿台编辑与本地脚本库
   ========================================================================== */
let savedEditorRange = null;

function rgbToHex(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(raw)) return '#' + raw.slice(1).split('').map((c) => c + c).join('');
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  const m = raw.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) return '';
  const toHex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`;
}

function safeColor(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(raw)) return rgbToHex(raw);
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/i.test(raw)) return raw.replace(/\s+/g, ' ');
  return '';
}

function normalizeCueLabel(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[【\[\s]+|[】\]\s]+$/g, '')
    .trim()
    .slice(0, 16);
}

function cueLabelOf(el) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
  return normalizeCueLabel(el.dataset?.cue || el.getAttribute?.('data-cue') || el.textContent || '');
}

function cueColorOf(el) {
  return safeColor(el?.dataset?.color || el?.getAttribute?.('data-color') || '') || '#FF8A64';
}

function cueSizeOf(el) {
  return el?.dataset?.size === 'large' ? 'large' : 'small';
}

/** 清洗编辑器富文本，只保留加粗 / 斜体 / 下划线 / 颜色 / 特殊标记 / 段落与换行。 */
function sanitizeRichHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  const output = document.createElement('div');

  function clean(source, target) {
    Array.from(source.childNodes).forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        target.appendChild(document.createTextNode(node.nodeValue || ''));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      if (tag === 'span' && (node.classList?.contains('cue-mark') || node.hasAttribute?.('data-cue'))) {
        const label = cueLabelOf(node);
        if (!label) return;
        const cue = document.createElement('span');
        cue.className = 'cue-mark';
        cue.dataset.cue = label;
        cue.dataset.color = cueColorOf(node);
        cue.dataset.size = cueSizeOf(node);
        cue.style.setProperty('--cue-color', cueColorOf(node));
        cue.setAttribute('contenteditable', 'false');
        cue.textContent = label;
        target.appendChild(cue);
        return;
      }
      if (tag === 'br') {
        target.appendChild(document.createElement('br'));
        return;
      }
      if (tag === 'p' || tag === 'div') {
        if (target === output) {
          const p = document.createElement('p');
          clean(node, p);
          output.appendChild(p);
        } else {
          if (target.childNodes.length) target.appendChild(document.createElement('br'));
          clean(node, target);
        }
        return;
      }
      let wrapper = null;
      if (tag === 'b' || tag === 'strong') wrapper = document.createElement('b');
      else if (tag === 'i' || tag === 'em') wrapper = document.createElement('i');
      else if (tag === 'u') wrapper = document.createElement('u');
      else if (tag === 'span' || tag === 'font') {
        const el = node;
        const color = safeColor(el.style?.color || el.getAttribute?.('color') || '');
        const fw = String(el.style?.fontWeight || '').toLowerCase();
        const isBold = fw === 'bold' || fw === 'bolder' || (/^\d+$/.test(fw) && Number(fw) >= 600);
        const isItalic = /italic|oblique/i.test(String(el.style?.fontStyle || ''));
        const isUnderline = /underline/i.test(String(el.style?.textDecorationLine || el.style?.textDecoration || ''));
        const makers = [];
        if (color) makers.push(() => { const s = document.createElement('span'); s.style.color = color; return s; });
        if (isBold) makers.push(() => document.createElement('b'));
        if (isItalic) makers.push(() => document.createElement('i'));
        if (isUnderline) makers.push(() => document.createElement('u'));
        if (!makers.length) {
          clean(node, target);
          return;
        }
        let root = null;
        let cursorWrap = null;
        makers.forEach((make) => {
          const w = make();
          if (!root) root = w;
          if (cursorWrap) cursorWrap.appendChild(w);
          cursorWrap = w;
        });
        clean(node, cursorWrap);
        target.appendChild(root);
        return;
      } else {
        clean(node, target);
        return;
      }
      clean(node, wrapper);
      if (wrapper.childNodes.length || wrapper.tagName !== 'SPAN') target.appendChild(wrapper);
    });
  }

  let hasBlock = Array.from(template.content.childNodes).some((n) => n.nodeType === 1 && /^(P|DIV)$/i.test(n.tagName));
  if (hasBlock) {
    clean(template.content, output);
  } else {
    const p = document.createElement('p');
    clean(template.content, p);
    output.appendChild(p);
  }

  // 去掉空段落首尾多余换行
  Array.from(output.children).forEach((p) => {
    while (p.firstChild && p.firstChild.nodeType === Node.ELEMENT_NODE && p.firstChild.tagName === 'BR') {
      if (p.children.length === 1 && p.textContent === '') break;
      p.firstChild.remove();
    }
    while (p.lastChild && p.lastChild.nodeType === Node.ELEMENT_NODE && p.lastChild.tagName === 'BR') {
      p.lastChild.remove();
    }
  });
  return output.innerHTML;
}

function sanitizeVersionHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-30).map((version) => {
    if (!version || typeof version !== 'object') return null;
    const text = normalizePlainText(version.text || '');
    const html = sanitizeRichHtml(version.html || textToHtml(text));
    if (!text.trim() && !html.trim()) return null;
    return {
      id: String(version.id || uid('ver')),
      title: String(version.title || '未命名文案').slice(0, 60),
      html,
      text,
      updatedAt: Number(version.updatedAt) || Date.now(),
    };
  }).filter(Boolean);
}

function versionSnapshot(item) {
  return {
    id: uid('ver'),
    title: item.title || '未命名文案',
    html: item.html || '',
    text: item.text || '',
    updatedAt: item.updatedAt || Date.now(),
  };
}

function textToHtml(text) {
  const normalized = normalizePlainText(text);
  if (!normalized) return '';
  return normalized.split(/\n{2,}/).flatMap((block) => block.split('\n'))
    .map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`).join('');
}

function plainTextFromEditor() {
  const editor = $('#editor');
  if (!editor) return '';
  const clone = editor.cloneNode(true);
  clone.querySelectorAll('.cue-mark').forEach((el) => el.remove());
  let text = clone.innerText || '';
  if (!text.trim()) {
    text = Array.from(clone.children).map((block) => block.innerText || '').join('\n');
  }
  return normalizePlainText(text);
}

function cueMarkCount() {
  return $('#editor')?.querySelectorAll('.cue-mark').length || 0;
}

/**
 * 把编辑器拆成结构化段落：普通文字与特殊标记两类 token。
 * 特殊标记只用于舞台高亮提示，不进入语音对齐单元。
 */
function scriptParagraphsFromEditor() {
  const editor = $('#editor');
  if (!editor) return [];
  const paragraphs = [];
  const pushText = (tokens, text) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === 'text') last.text += text;
    else tokens.push({ type: 'text', text });
  };
  const walkInline = (node, tokens) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(tokens, node.nodeValue || '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node;
    if (el.classList?.contains('cue-mark') || el.hasAttribute?.('data-cue')) {
      const label = cueLabelOf(el);
      if (label) tokens.push({ type: 'cue', text: label, color: cueColorOf(el), size: cueSizeOf(el) });
      return;
    }
    if (el.tagName === 'BR') {
      pushText(tokens, '\n');
      return;
    }
    Array.from(el.childNodes).forEach((child) => walkInline(child, tokens));
  };

  const blocks = Array.from(editor.children).filter((el) => /^(P|DIV)$/i.test(el.tagName));
  const sources = blocks.length ? blocks : [editor];
  sources.forEach((block) => {
    const tokens = [];
    Array.from(block.childNodes).forEach((child) => walkInline(child, tokens));
    const useful = tokens.some((token) => token.type === 'cue' || /[^\s]/.test(token.text || ''));
    if (useful) paragraphs.push({ tokens });
  });
  return paragraphs;
}

/* -- 编辑器状态同步 -------------------------------------------------------- */
function updateEditorStats() {
  const stats = $('#editorStats');
  if (!stats) return;
  const text = plainTextFromEditor();
  const chars = countChars(text);
  const cues = cueMarkCount();
  stats.textContent = `${chars} 字 · ${formatEstimate(chars)}${cues ? ` · ${cues} 个标记` : ''}`;
}

function setSaveState(text, tone = '') {
  const el = $('#saveState');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-saving', tone === 'saving');
}

function markDraftSaving() {
  setSaveState('正在保存…', 'saving');
  clearTimeout(app.timers.saveState);
  app.timers.saveState = setTimeout(() => {
    if (app.ui.saving) return;
    setSaveState(isDraftDirty() ? '草稿已自动保存' : '已保存到脚本库');
  }, 520);
}

function syncDraftFromEditor(options = {}) {
  const editor = $('#editor');
  const titleInput = $('#scriptTitle');
  if (!editor) return;
  app.draft.text = plainTextFromEditor();
  app.draft.html = sanitizeRichHtml(editor.innerHTML);
  if (titleInput) app.draft.title = titleInput.value.trim() || '未命名文案';
  updateEditorStats();
  markDraftSaving();
  clearTimeout(app.timers.saveDraft);
  if (options.immediate) {
    flushDraft();
  } else {
    app.timers.saveDraft = setTimeout(flushDraft, 180);
  }
}

function flushDraft() {
  writeJSON(LS.draft, {
    id: app.draft.id || null,
    title: app.draft.title || '未命名文案',
    html: app.draft.html || '',
    text: app.draft.text || '',
    updatedAt: Date.now(),
  });
}

function syncTitleFromInput() {
  const input = $('#scriptTitle');
  app.draft.title = (input?.value || '').trim() || '未命名文案';
  markDraftSaving();
  clearTimeout(app.timers.saveDraft);
  app.timers.saveDraft = setTimeout(() => {
    flushDraft();
    renderLibrary();
  }, 220);
}

function loadDraftIntoEditor(options = {}) {
  const titleInput = $('#scriptTitle');
  const editor = $('#editor');
  if (!editor) return;
  if (titleInput) titleInput.value = app.draft.title || '未命名文案';
  const cleanHtml = sanitizeRichHtml(app.draft.html || textToHtml(app.draft.text || ''));
  editor.innerHTML = cleanHtml;
  if (!plainTextFromEditor().trim() && app.draft.text && app.draft.text.trim()) {
    editor.innerHTML = textToHtml(app.draft.text);
  }
  updateEditorStats();
  setSaveState(isDraftDirty() ? '草稿已自动保存' : '已保存到脚本库');
  renderLibrary();
  if (options.focus) {
    editor.focus();
  }
}

function isDraftDirty() {
  const item = app.library.find((entry) => entry.id === app.draft.id);
  if (!item) return countChars(app.draft.text) > 0;
  return item.title !== app.draft.title || item.text !== app.draft.text || item.html !== app.draft.html;
}

/* -- 格式工具栏 ------------------------------------------------------------ */
function saveEditorSelection() {
  const editor = $('#editor');
  const sel = window.getSelection();
  if (!editor || !sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) savedEditorRange = range.cloneRange();
}

function restoreEditorSelection() {
  const editor = $('#editor');
  if (!editor) return;
  editor.focus({ preventScroll: true });
  if (!savedEditorRange) return;
  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  try { sel.addRange(savedEditorRange); } catch (error) { /* ignore */ }
}

function activeThemeTextColor() {
  const workspace = $('#workspace');
  const value = workspace ? getComputedStyle(workspace).getPropertyValue('--stage-text').trim() : '';
  return rgbToHex(value) || '#F5F1E7';
}

function updateToolbarState() {
  const editor = $('#editor');
  if (!editor) return;
  const inside = editor.contains(document.activeElement) || (savedEditorRange && editor.contains(savedEditorRange.commonAncestorContainer));
  if (!inside) return;
  ['bold', 'italic', 'underline'].forEach((cmd) => {
    const btn = $(`.tb-btn[data-cmd="${cmd}"]`);
    if (!btn) return;
    let active = false;
    try { active = document.queryCommandState(cmd); } catch (error) { active = false; }
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  let colorHex = '';
  try { colorHex = rgbToHex(document.queryCommandValue('foreColor')); } catch (error) { colorHex = ''; }
  const defaultHex = activeThemeTextColor().toLowerCase();
  $$('#editorView .tb-colors .swatch[data-color]').forEach((btn) => {
    const target = (btn.dataset.color || defaultHex).toLowerCase();
    const isDefault = !btn.dataset.color;
    const match = colorHex && (isDefault ? colorHex === defaultHex : colorHex === target);
    btn.classList.toggle('is-active', Boolean(match));
  });
}

function afterEditorCommand() {
  saveEditorSelection();
  syncDraftFromEditor();
  setTimeout(updateToolbarState, 0);
}

function runEditorCommand(cmd, value = null) {
  const editor = $('#editor');
  if (!editor) return;
  restoreEditorSelection();
  if (!editor.contains(document.activeElement) && !savedEditorRange) {
    editor.focus();
  }
  try {
    // 字形命令输出语义化 <b>/<i>/<u>；颜色命令使用内联样式
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(cmd, false, value);
  } catch (error) { /* ignore */ }
  afterEditorCommand();
}

function formatEditorColor(color) {
  const editor = $('#editor');
  if (!editor) return;
  const hex = color || activeThemeTextColor();
  restoreEditorSelection();
  if (!savedEditorRange) editor.focus();
  try {
    document.execCommand('styleWithCSS', false, true);
    document.execCommand('foreColor', false, hex);
  } catch (error) { /* ignore */ }
  afterEditorCommand();
}

function bindEditor() {
  const editor = $('#editor');
  const titleInput = $('#scriptTitle');
  if (!editor) return;

  try { document.execCommand('styleWithCSS', false, true); } catch (error) { /* ignore */ }

  editor.addEventListener('input', () => {
    syncDraftFromEditor();
  });

  editor.addEventListener('paste', (event) => {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') || '';
    if (text) {
      document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n'));
      syncDraftFromEditor();
    }
  });

  ['mouseup', 'keyup', 'focus'].forEach((evt) => editor.addEventListener(evt, () => {
    saveEditorSelection();
    setTimeout(updateToolbarState, 0);
  }));
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && editor.contains(sel.anchorNode)) {
      saveEditorSelection();
      updateToolbarState();
    }
  });

  $$('#editorView .tb-btn[data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (event) => event.preventDefault());
    btn.addEventListener('click', () => {
      const cmd = btn.dataset.cmd;
      if (cmd === 'undo' || cmd === 'redo') {
        editor.focus({ preventScroll: true });
        try { document.execCommand(cmd, false, null); } catch (error) { /* ignore */ }
        syncDraftFromEditor();
        return;
      }
      runEditorCommand(cmd);
    });
  });

  $$('#editorView .tb-colors .swatch[data-color]').forEach((btn) => {
    btn.addEventListener('mousedown', (event) => event.preventDefault());
    btn.addEventListener('click', () => formatEditorColor(btn.dataset.color || ''));
  });

  const colorInput = $('#editorColor');
  colorInput?.addEventListener('input', () => {
    formatEditorColor(colorInput.value);
  });

  titleInput?.addEventListener('input', syncTitleFromInput);
  titleInput?.addEventListener('blur', () => {
    if (!titleInput.value.trim()) {
      titleInput.value = '未命名文案';
      app.draft.title = '未命名文案';
      flushDraft();
      renderLibrary();
    }
  });
  titleInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      titleInput.blur();
    }
  });
  bindCueTools();
  bindFileTools();
}

/* -- 特殊标记（舞台提示） -------------------------------------------------- */
function closeCuePopover() {
  const popover = $('#cuePopover');
  const btn = $('#cueInsertBtn');
  if (!popover) return;
  popover.hidden = true;
  btn?.classList.remove('is-active');
  btn?.setAttribute('aria-expanded', 'false');
}

function positionCuePopover() {
  const popover = $('#cuePopover');
  const btn = $('#cueInsertBtn');
  if (!popover || !btn || popover.hidden) return;
  const rect = btn.getBoundingClientRect();
  popover.style.left = '0px';
  popover.style.top = '0px';
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  let left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.left));
  let top = rect.bottom + 8;
  if (top + height > window.innerHeight - 12) top = Math.max(12, rect.top - height - 8);
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function renderCuePresetList() {
  const list = $('#cuePresetList');
  const empty = $('#cuePresetEmpty');
  if (!list) return;
  const presets = Array.isArray(app.settings.cuePresets) ? app.settings.cuePresets : [];
  list.innerHTML = '';
  presets.forEach((label) => {
    const row = document.createElement('div');
    row.className = 'cue-preset-row';
    row.dataset.cue = label;
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'cue-preset-pick';
    pick.title = `插入「${label}」`;
    pick.innerHTML = '<span class="cue-preset-dot" aria-hidden="true"></span><span class="cue-preset-text"></span><span class="cue-preset-hint">插入</span>';
    pick.querySelector('.cue-preset-text').textContent = label;
    pick.addEventListener('click', () => insertCueMark(label));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'cue-preset-del';
    del.title = `删除预设「${label}」`;
    del.setAttribute('aria-label', `删除预设：${label}`);
    del.innerHTML = '<svg class="icon"><use href="#i-trash"/></svg>';
    del.addEventListener('click', (event) => {
      event.stopPropagation();
      deleteCuePreset(label);
    });
    row.append(pick, del);
    list.appendChild(row);
  });
  if (empty) empty.hidden = presets.length > 0;
}

function updateCueStyleControls() {
  const color = safeColor(app.settings.cueMarkColor) || '#FF8A64';
  $$('#cueColorPick button').forEach((btn) => {
    btn.classList.toggle('is-active', (btn.dataset.cueColor || '').toLowerCase() === color.toLowerCase());
  });
  $$('#cueSizeSeg button').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.size === (app.settings.cueMarkSize === 'large' ? 'large' : 'small'));
  });
}

function openCuePopover() {
  const popover = $('#cuePopover');
  const btn = $('#cueInsertBtn');
  if (!popover || !btn) return;
  saveEditorSelection();
  renderCuePresetList();
  updateCueStyleControls();
  popover.hidden = false;
  btn.classList.add('is-active');
  btn.setAttribute('aria-expanded', 'true');
  positionCuePopover();
  setTimeout(() => $('#cuePresetInput')?.focus({ preventScroll: true }), 40);
}

function toggleCuePopover() {
  const popover = $('#cuePopover');
  if (!popover) return;
  if (popover.hidden) openCuePopover();
  else closeCuePopover();
}

function insertCueMark(label) {
  const editor = $('#editor');
  const text = normalizeCueLabel(label);
  if (!editor || !text) return;
  closeCuePopover();
  const wasFocused = document.activeElement === editor;
  if (!editor.firstChild) editor.innerHTML = '<p><br></p>';
  let range = null;
  const liveSelection = window.getSelection();
  if (wasFocused && liveSelection && liveSelection.rangeCount) {
    const liveRange = liveSelection.getRangeAt(0);
    if (editor.contains(liveRange.commonAncestorContainer)) range = liveRange.cloneRange();
  }
  if (!range && savedEditorRange && editor.contains(savedEditorRange.commonAncestorContainer)) {
    range = savedEditorRange.cloneRange();
  }
  if (!range) {
    range = document.createRange();
    const lastBlock = editor.lastElementChild || editor;
    range.selectNodeContents(lastBlock);
    range.collapse(false);
  }
  const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE
    ? range.startContainer
    : range.startContainer.parentElement;
  const existing = startEl?.closest?.('.cue-mark');
  if (existing && editor.contains(existing)) {
    range.setStartAfter(existing);
    range.collapse(true);
  }
  range.deleteContents();
  const cue = document.createElement('span');
  cue.className = 'cue-mark';
  cue.dataset.cue = text;
  cue.dataset.color = safeColor(app.settings.cueMarkColor) || '#FF8A64';
  cue.dataset.size = app.settings.cueMarkSize === 'large' ? 'large' : 'small';
  cue.style.setProperty('--cue-color', cue.dataset.color);
  cue.setAttribute('contenteditable', 'false');
  cue.textContent = text;
  range.insertNode(cue);
  editor.focus({ preventScroll: true });
  const after = document.createRange();
  after.setStartAfter(cue);
  after.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(after);
  savedEditorRange = after.cloneRange();
  syncDraftFromEditor();
  toast(`已插入标记「${text}」`, 'ok', 1500);
}

function saveCuePresets(presets) {
  app.settings.cuePresets = Array.from(new Set((presets || []).map(normalizeCueLabel).filter(Boolean))).slice(0, 20);
  saveSettings();
  renderCuePresetList();
}

function addCuePreset() {
  const input = $('#cuePresetInput');
  const label = normalizeCueLabel(input?.value || '');
  if (!label) {
    toast('先输入一个标记名称', 'warn', 1800);
    input?.focus();
    return;
  }
  const presets = Array.isArray(app.settings.cuePresets) ? app.settings.cuePresets : [];
  if (presets.some((item) => item === label)) {
    toast(`预设「${label}」已存在`, 'warn', 1800);
    input?.select();
    return;
  }
  if (presets.length >= 20) {
    toast('预设最多 20 个，删掉不用的再添加', 'warn', 2200);
    return;
  }
  saveCuePresets([...presets, label]);
  if (input) {
    input.value = '';
    input.focus({ preventScroll: true });
  }
  toast(`已添加预设「${label}」`, 'ok', 1600);
}

function deleteCuePreset(label) {
  const target = normalizeCueLabel(label);
  if (!target) return;
  const presets = (app.settings.cuePresets || []).filter((item) => item !== target);
  saveCuePresets(presets);
  toast(`已删除预设「${target}」，已插入的标记不受影响`, 'ok', 2200);
}

function restoreDefaultCuePresets() {
  saveCuePresets([...(DEFAULTS.cuePresets || ['幻灯片翻页'])]);
  toast('已恢复默认预设「幻灯片翻页」', 'ok', 1800);
}

function bindCueTools() {
  const btn = $('#cueInsertBtn');
  btn?.addEventListener('mousedown', (event) => event.preventDefault());
  btn?.addEventListener('click', toggleCuePopover);
  $('#cuePopoverClose')?.addEventListener('click', closeCuePopover);
  $('#cuePresetAddBtn')?.addEventListener('click', addCuePreset);
  $('#cuePresetInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addCuePreset();
    }
  });
  $('#cueRestoreDefaultBtn')?.addEventListener('click', restoreDefaultCuePresets);
  $$('#cueColorPick button').forEach((btn) => btn.addEventListener('click', () => {
    app.settings.cueMarkColor = safeColor(btn.dataset.cueColor) || '#FF8A64';
    saveSettings();
    updateCueStyleControls();
  }));
  $$('#cueSizeSeg button').forEach((btn) => btn.addEventListener('click', () => {
    app.settings.cueMarkSize = btn.dataset.size === 'large' ? 'large' : 'small';
    saveSettings();
    updateCueStyleControls();
  }));
  document.addEventListener('mousedown', (event) => {
    const popover = $('#cuePopover');
    if (!popover || popover.hidden) return;
    if (popover.contains(event.target) || event.target.closest?.('#cueInsertBtn')) return;
    closeCuePopover();
  });
  window.addEventListener('resize', positionCuePopover);
  renderCuePresetList();
}

/* -- 版本历史、回收站与本地备份 -------------------------------------------- */
function sanitizeTrashFromStorage(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const text = normalizePlainText(item.text || '');
    const html = sanitizeRichHtml(item.html || textToHtml(text));
    if (!text.trim() && !html.trim()) return null;
    return {
      id: String(item.id || uid('doc')),
      title: String(item.title || '未命名文案').slice(0, 60),
      html,
      text,
      history: sanitizeVersionHistory(item.history),
      createdAt: Number(item.createdAt) || Date.now(),
      updatedAt: Number(item.updatedAt) || Date.now(),
      deletedAt: Number(item.deletedAt) || Date.now(),
      lastProgress: clamp(Number(item.lastProgress) || 0, 0, 1),
      lastChars: Number(item.lastChars) || countChars(text),
      lastSpeed: Number(item.lastSpeed) || 0,
      lastPracticedAt: Number(item.lastPracticedAt) || 0,
    };
  }).filter(Boolean);
}

function renderTrash() {
  const badge = document.querySelector('#libTrashBadge');
  if (badge) badge.textContent = String(app.trash.length);
  const dialog = document.querySelector('#trashDialog');
  if (dialog?.open) renderTrashList();
}

function openTrashDialog() {
  renderTrashList();
  openModal(document.querySelector('#trashDialog'));
}

function renderTrashList() {
  const list = document.querySelector('#trashList');
  const empty = document.querySelector('#trashEmpty');
  if (!list) return;
  list.innerHTML = '';
  const rows = [...app.trash].sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  if (empty) empty.hidden = rows.length > 0;
  rows.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';
    const main = document.createElement('div');
    main.className = 'history-main';
    const title = document.createElement('b');
    title.className = 'history-title';
    title.textContent = item.title || '未命名文案';
    const meta = document.createElement('span');
    meta.className = 'history-meta';
    meta.textContent = `${countChars(item.text || '')} 字 · 删除于 ${formatRelativeTime(item.deletedAt)}`;
    const preview = document.createElement('p');
    preview.className = 'history-preview';
    preview.textContent = normalizePlainText(item.text || '').replace(/\\n+/g, ' ').trim() || '（无正文）';
    main.append(title, meta, preview);
    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const restore = document.createElement('button');
    restore.className = 'btn ghost small';
    restore.type = 'button';
    restore.textContent = '恢复';
    restore.addEventListener('click', () => restoreTrashItem(item.id));
    const del = document.createElement('button');
    del.className = 'btn danger-outline small';
    del.type = 'button';
    del.textContent = '永久删除';
    del.addEventListener('click', () => permanentlyDeleteTrashItem(item.id));
    actions.append(restore, del);
    row.append(main, actions);
    list.appendChild(row);
  });
}

function restoreTrashItem(id) {
  const index = app.trash.findIndex((entry) => entry.id === id);
  if (index < 0) return;
  const item = { ...app.trash[index], id: uid('doc'), deletedAt: undefined, updatedAt: Date.now() };
  app.trash.splice(index, 1);
  app.library.unshift(item);
  writeJSON(LS.trash, app.trash);
  writeJSON(LS.library, app.library);
  renderLibrary();
  renderTrash();
  toast(`已恢复「${item.title}」`, 'ok', 1800);
}

async function permanentlyDeleteTrashItem(id) {
  const item = app.trash.find((entry) => entry.id === id);
  if (!item) return;
  const ok = await askConfirm({
    kicker: 'DELETE FOREVER',
    title: `永久删除「${item.title}」？`,
    text: '这会让稿件和它的版本历史从本机彻底消失，无法恢复。',
    okText: '永久删除',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  app.trash = app.trash.filter((entry) => entry.id !== id);
  writeJSON(LS.trash, app.trash);
  renderTrash();
  toast('已永久删除', 'ok', 1800);
}

async function emptyTrash() {
  if (!app.trash.length) return;
  const ok = await askConfirm({
    kicker: 'EMPTY TRASH',
    title: '清空回收站？',
    text: `回收站里的 ${app.trash.length} 篇稿件和版本历史将永久删除，无法恢复。`,
    okText: '清空回收站',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  app.trash = [];
  writeJSON(LS.trash, app.trash);
  renderTrash();
  toast('回收站已清空', 'ok', 1800);
}

function openHistoryDialog(itemId) {
  const item = app.library.find((entry) => entry.id === itemId);
  if (!item) return;
  app.historyItemId = itemId;
  const title = document.querySelector('#historyTitle');
  if (title) title.textContent = `版本历史 · ${item.title || '未命名文案'}`;
  renderHistoryList();
  openModal(document.querySelector('#historyDialog'));
}

function renderHistoryList() {
  const body = document.querySelector('#historyBody');
  const item = app.library.find((entry) => entry.id === app.historyItemId);
  if (!body || !item) return;
  body.innerHTML = '';
  const versions = [...(item.history || [])].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!versions.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = '还没有历史版本。每次把修改保存到脚本库时，旧版本会自动保存在这里。';
    body.appendChild(empty);
    return;
  }
  versions.forEach((version, index) => {
    const row = document.createElement('div');
    row.className = 'history-item';
    const main = document.createElement('div');
    main.className = 'history-main';
    const title = document.createElement('b');
    title.className = 'history-title';
    title.textContent = version.title || item.title || '未命名文案';
    const meta = document.createElement('span');
    meta.className = 'history-meta';
    meta.textContent = `${formatRelativeTime(version.updatedAt)} · ${countChars(version.text || '')} 字${index === 0 ? ' · 最近保存' : ''}`;
    const preview = document.createElement('p');
    preview.className = 'history-preview';
    preview.textContent = normalizePlainText(version.text || '').replace(/\\n+/g, ' ').trim() || '（无正文）';
    main.append(title, meta, preview);
    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const restore = document.createElement('button');
    restore.className = 'btn ghost small';
    restore.type = 'button';
    restore.textContent = '恢复此版本';
    restore.addEventListener('click', () => restoreLibraryVersion(version.id));
    actions.appendChild(restore);
    row.append(main, actions);
    body.appendChild(row);
  });
}

async function restoreLibraryVersion(versionId) {
  const item = app.library.find((entry) => entry.id === app.historyItemId);
  if (!item) return;
  const version = (item.history || []).find((entry) => entry.id === versionId);
  if (!version) return;
  const ok = await askConfirm({
    kicker: 'RESTORE VERSION',
    title: `恢复到「${formatRelativeTime(version.updatedAt)}」的版本？`,
    text: '当前内容会先作为新的历史版本保存下来，再替换为所选版本；恢复后仍可再次切换。',
    okText: '恢复此版本',
    cancelText: '取消',
  });
  if (!ok) return;
  const current = versionSnapshot(item);
  item.history = [...(item.history || []), current].slice(-30);
  item.title = version.title || item.title;
  item.html = version.html || '';
  item.text = version.text || '';
  item.updatedAt = Date.now();
  if (app.draft.id === item.id) {
    app.draft.title = item.title;
    app.draft.html = item.html;
    app.draft.text = item.text;
    loadDraftIntoEditor();
  }
  writeJSON(LS.library, app.library);
  flushDraft();
  renderLibrary();
  renderHistoryList();
  toast('已恢复所选版本', 'ok', 1800);
}

/* -- 导入 / 导出 / 本地备份 ------------------------------------------------ */
function markdownToPlain(text) {
  return String(text || '')
    .replace(/^```[^\n]*\n?/gm, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '');
}

function importTitleFromFile(file) {
  return String(file?.name || '导入文稿').replace(/\.[^.]+$/, '').trim().slice(0, 60) || '导入文稿';
}

async function importScriptFile(file) {
  if (!file) return;
  if (app.ui.stage === 'run') {
    toast('提词进行中，先结束本次提词再导入', 'warn', 2200);
    return;
  }
  const suffix = String(file.name || '').toLowerCase().split('.').pop();
  if (!['txt', 'md', 'markdown', 'docx'].includes(suffix)) {
    toast('暂只支持导入 .txt、.md、.markdown、.docx 文件', 'warn', 2800);
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    toast('文件太大，请选择 10 MB 以内的文稿', 'warn', 2600);
    return;
  }
  try {
    let payload;
    if (suffix === 'docx') {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/import_script', { method: 'POST', body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || data.text || `HTTP ${response.status}`);
      payload = data;
    } else {
      let text = await file.text();
      if (suffix === 'md' || suffix === 'markdown') text = markdownToPlain(text);
      text = normalizePlainText(text);
      if (!text.trim()) throw new Error('文件里没有可导入的文字');
      payload = { title: importTitleFromFile(file), text };
    }
    if (hasEditorContent() && isDraftDirty()) {
      const ok = await askConfirm({
        kicker: 'IMPORT SCRIPT',
        title: '导入会替换当前稿台？',
        text: '当前稿台里还有未保存到脚本库的内容；导入的新稿会替换它，已经保存的脚本不受影响。',
        okText: '继续导入',
        cancelText: '取消',
      });
      if (!ok) return;
    }
    app.draft = {
      id: null,
      title: String(payload.title || importTitleFromFile(file)).slice(0, 60),
      html: textToHtml(payload.text || ''),
      text: normalizePlainText(payload.text || ''),
    };
    loadDraftIntoEditor({ focus: true });
    flushDraft();
    if (IS_APP) setAppView('studio');
    toast(`已导入「${app.draft.title}」，记得保存到脚本库`, 'ok', 2600);
  } catch (error) {
    toast(`导入失败：${error.message || '未知错误'}`, 'err', 3600);
  }
}

function triggerImport() {
  document.querySelector('#importFileInput')?.click();
}

function exportCurrentScript() {
  const text = plainTextFromEditor();
  if (!text.trim() && !cueMarkCount()) {
    toast('稿台还是空的，没有可导出的内容', 'warn', 2000);
    return;
  }
  const title = (app.draft.title || '未命名文案').replace(/[\\\\/:*?"<>|]/g, '_').slice(0, 60);
  const filename = `${title}.txt`;
  const content = text;
  const save = async () => {
    if (IS_APP && window.pywebview?.api?.save_text_file) {
      const ok = await window.pywebview.api.save_text_file(filename, content, ['文本文件 (*.txt)']);
      toast(ok ? `已导出「${filename}」` : '已取消导出', ok ? 'ok' : 'info', 2000);
      return;
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`已导出「${filename}」`, 'ok', 2000);
  };
  save().catch((error) => toast(`导出失败：${error.message || '未知错误'}`, 'err', 3000));
}

function backupTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

async function exportLocalBackup() {
  const payload = {
    app: '星愿提词',
    version: 'V3.5 Release',
    exportedAt: new Date().toISOString(),
    settings: app.settings,
    draft: app.draft,
    library: app.library,
    trash: app.trash,
  };
  const text = JSON.stringify(payload, null, 2);
  const filename = `星愿提词-备份-${backupTimestamp()}.json`;
  try {
    if (IS_APP && window.pywebview?.api?.save_text_file) {
      const ok = await window.pywebview.api.save_text_file(filename, text, ['JSON 备份 (*.json)']);
      toast(ok ? '本地备份已保存' : '已取消备份', ok ? 'ok' : 'info', 2000);
      return;
    }
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('本地备份已下载', 'ok', 2000);
  } catch (error) {
    toast(`备份失败：${error.message || '未知错误'}`, 'err', 3000);
  }
}

async function importLocalBackup(file) {
  if (!file) return;
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('备份文件超过 20 MB');
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object' || !Array.isArray(data.library)) {
      throw new Error('不是有效的星愿提词备份文件');
    }
    const ok = await askConfirm({
      kicker: 'RESTORE BACKUP',
      title: '恢复这份本地备份？',
      text: '恢复会替换当前的脚本库、草稿、版本历史、回收站和设置。建议先导出一份当前备份。',
      okText: '恢复备份',
      cancelText: '取消',
    });
    if (!ok) return;
    localStorage.setItem(LS.settings, JSON.stringify(data.settings || {}));
    localStorage.setItem(LS.draft, JSON.stringify(data.draft || {}));
    localStorage.setItem(LS.library, JSON.stringify(data.library));
    localStorage.setItem(LS.trash, JSON.stringify(data.trash || []));
    loadSettings();
    app.library = sanitizeLibraryFromStorage(data.library);
    app.trash = sanitizeTrashFromStorage(data.trash);
    const draft = data.draft && typeof data.draft === 'object' ? data.draft : {};
    const text = normalizePlainText(draft.text || '');
    app.draft = {
      id: draft.id && app.library.some((item) => item.id === draft.id) ? draft.id : null,
      title: String(draft.title || '未命名文案').slice(0, 60) || '未命名文案',
      html: sanitizeRichHtml(draft.html || textToHtml(text)),
      text,
    };
    loadDraftIntoEditor();
    applySettings({ rebuild: false });
    renderLibrary();
    renderTrash();
    flushDraft();
    if (IS_APP && typeof flushDesktopUserData === 'function') flushDesktopUserData();
    toast('本地备份已恢复', 'ok', 2200);
  } catch (error) {
    toast(`恢复失败：${error.message || '未知错误'}`, 'err', 3600);
  }
}

function bindFileTools() {
  ['importBtn', 'libImportBtn'].forEach((id) => document.getElementById(id)?.addEventListener('click', triggerImport));
  ['exportBtn', 'libExportBtn'].forEach((id) => document.getElementById(id)?.addEventListener('click', exportCurrentScript));
  document.querySelector('#trashBtn')?.addEventListener('click', openTrashDialog);
  document.querySelector('#libTrashBtn')?.addEventListener('click', openTrashDialog);
  document.querySelector('#emptyTrashBtn')?.addEventListener('click', emptyTrash);
  document.querySelector('#backupBtn')?.addEventListener('click', exportLocalBackup);
  document.querySelector('#restoreBackupBtn')?.addEventListener('click', () => document.querySelector('#backupFileInput')?.click());
  const importInput = document.querySelector('#importFileInput');
  importInput?.addEventListener('change', () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    importScriptFile(file);
  });
  const backupInput = document.querySelector('#backupFileInput');
  backupInput?.addEventListener('change', () => {
    const file = backupInput.files?.[0];
    backupInput.value = '';
    importLocalBackup(file);
  });
  document.addEventListener('dragover', (event) => {
    if (event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files')) event.preventDefault();
  });
  document.addEventListener('drop', (event) => {
    const files = event.dataTransfer?.files;
    if (!files || !files.length) return;
    event.preventDefault();
    if (files.length > 1) toast('一次只导入一个文件，已选择第一个', 'info', 2200);
    importScriptFile(files[0]);
  });
}

/* -- 脚本库 ---------------------------------------------------------------- */
function buildLibraryItemFromDraft() {
  const now = Date.now();
  return {
    id: app.draft.id || uid('doc'),
    title: (app.draft.title || '').trim() || '未命名文案',
    html: sanitizeRichHtml(app.draft.html || textToHtml(app.draft.text || '')),
    text: normalizePlainText(app.draft.text || ''),
    createdAt: now,
    updatedAt: now,
    history: [],
    lastProgress: 0,
    lastChars: countChars(app.draft.text || ''),
    lastSpeed: 0,
    lastPracticedAt: 0,
  };
}

function hasEditorContent() {
  return Boolean(plainTextFromEditor().trim() || cueMarkCount() > 0);
}

function saveCurrentToLibrary() {
  const editor = $('#editor');
  const titleInput = $('#scriptTitle');
  if (editor) {
    app.draft.text = plainTextFromEditor();
    app.draft.html = sanitizeRichHtml(editor.innerHTML);
  }
  if (titleInput) {
    if (!titleInput.value.trim()) titleInput.value = '未命名文案';
    app.draft.title = titleInput.value.trim();
  }
  if (!hasEditorContent()) {
    toast('稿台还是空的，先写一点内容再保存', 'warn');
    editor?.focus();
    return false;
  }
  const now = Date.now();
  let item = app.library.find((entry) => entry.id === app.draft.id);
  if (item) {
    const changed = item.title !== app.draft.title || item.html !== app.draft.html || item.text !== app.draft.text;
    if (changed && (item.html || item.text)) {
      item.history = [...(item.history || []), versionSnapshot(item)].slice(-30);
    }
    item.title = app.draft.title;
    item.html = app.draft.html;
    item.text = app.draft.text;
    item.updatedAt = now;
  } else {
    item = buildLibraryItemFromDraft();
    app.library.unshift(item);
    app.draft.id = item.id;
  }
  writeJSON(LS.library, app.library);
  flushDraft();
  setSaveState(`已保存到脚本库 · ${formatClock(now)}`);
  renderLibrary();
  toast(`已保存「${item.title}」到本机脚本库`, 'ok', 2200);
  return true;
}

async function newScript() {
  if (app.ui.stage === 'run') exitStage();
  if (hasEditorContent() && isDraftDirty()) {
    const ok = await askConfirm({
      kicker: 'NEW SCRIPT',
      title: '新建一篇空白文案？',
      text: '当前稿台里还有没保存到脚本库的内容，新建后会替换它。已经保存过的脚本不受影响。',
      okText: '新建空白文案',
      cancelText: '先不新建',
    });
    if (!ok) return;
  }
  app.draft = { id: null, title: '未命名文案', html: '', text: '' };
  savedEditorRange = null;
  loadDraftIntoEditor({ focus: true });
  flushDraft();
  updateModeUI();
  $('#studio')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  toast('已新建空白文案，草稿会自动保存', 'ok', 2000);
}

async function openLibraryItem(id) {
  const item = app.library.find((entry) => entry.id === id);
  if (!item) return;
  if (app.ui.stage === 'run') exitStage();
  if (app.draft.id !== item.id && hasEditorContent() && isDraftDirty()) {
    const ok = await askConfirm({
      kicker: 'OPEN SCRIPT',
      title: `打开「${item.title}」？`,
      text: '当前稿台有还没保存到脚本库的修改，打开这篇会替换当前稿台。',
      okText: '打开这篇',
      cancelText: '留在当前稿台',
    });
    if (!ok) return;
  }
  app.draft = {
    id: item.id,
    title: item.title || '未命名文案',
    html: item.html || textToHtml(item.text || ''),
    text: item.text || '',
  };
  savedEditorRange = null;
  loadDraftIntoEditor({ focus: false });
  flushDraft();
  updateModeUI();
  $('#studio')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  toast(`已打开「${item.title}」`, 'ok', 1800);
}

function duplicateLibraryItem(id) {
  const source = app.library.find((entry) => entry.id === id);
  if (!source) return;
  const now = Date.now();
  const copy = {
    ...source,
    id: uid('doc'),
    title: `${source.title} 副本`.slice(0, 60),
    createdAt: now,
    updatedAt: now,
    history: Array.isArray(source.history) ? source.history.map((v) => ({ ...v })) : [],
    lastProgress: 0,
    lastChars: countChars(source.text),
    lastSpeed: 0,
    lastPracticedAt: 0,
  };
  app.library.unshift(copy);
  writeJSON(LS.library, app.library);
  renderLibrary();
  toast(`已复制为「${copy.title}」`, 'ok', 1900);
}

async function deleteLibraryItem(id) {
  const item = app.library.find((entry) => entry.id === id);
  if (!item) return;
  const ok = await askConfirm({
    kicker: 'MOVE TO TRASH',
    title: `把「${item.title}」移到回收站？`,
    text: '稿件会先放到回收站，之后可以恢复；回收站里的内容也可以永久删除。',
    okText: '移到回收站',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  app.trash.unshift({ ...item, deletedAt: Date.now() });
  app.library = app.library.filter((entry) => entry.id !== id);
  if (app.draft.id === id) {
    app.draft.id = null;
    setSaveState('草稿未保存');
  }
  writeJSON(LS.library, app.library);
  writeJSON(LS.trash, app.trash);
  flushDraft();
  renderLibrary();
  renderTrash();
  toast('已移到回收站', 'ok', 1800);
}

async function clearAllLocalData() {
  const ok = await askConfirm({
    kicker: 'CLEAR LOCAL DATA',
    title: '清除本机全部提词数据？',
    text: '这会删除本浏览器里的脚本库、当前草稿和全部设置，且无法恢复。本地语音模型文件不受影响。',
    okText: '全部清除',
    cancelText: '取消',
    danger: true,
  });
  if (!ok) return;
  stopVoice();
  stopMicTest();
  try {
    Object.values(LS).concat(Object.values(LEGACY_LS)).forEach((key) => localStorage.removeItem(key));
  } catch (error) { /* ignore */ }
  app.library = [];
  app.trash = [];
  app.draft = { id: null, title: '未命名文案', html: '', text: '' };
  app.settings = { ...DEFAULTS };
  renderLibrary();
  loadDraftIntoEditor();
  flushDraft();
  applySettings({ rebuild: false });
  if (typeof syncRememberWindowToDesktop === 'function') syncRememberWindowToDesktop();
  if (typeof syncKeepAwakeToDesktop === 'function') syncKeepAwakeToDesktop();
  if (typeof syncCloseActionToDesktop === 'function') syncCloseActionToDesktop();
  if (IS_APP && typeof flushDesktopUserData === 'function') flushDesktopUserData();
  toast('本机数据已清除', 'ok', 2000);
}

function renderLibrary() {
  const grid = $('#libGrid');
  const empty = $('#libEmpty');
  const countEl = $('#libCount');
  if (!grid) return;
  const query = app.libraryQuery.trim().toLowerCase();
  const sorted = [...app.library].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const cueLabelsOf = (item) => Array.from(String(item.html || '').matchAll(/data-cue="([^"]+)"/g)).map((m) => m[1]);
  const list = query
    ? sorted.filter((item) => `${item.title}\n${item.text}\n${cueLabelsOf(item).join(' ')}`.toLowerCase().includes(query))
    : sorted;

  if (countEl) {
    countEl.textContent = query ? `${list.length} / ${sorted.length} 篇脚本` : `${sorted.length} 篇脚本`;
  }
  const appBadge = document.getElementById('appLibBadge');
  if (appBadge) appBadge.textContent = String(sorted.length);
  grid.innerHTML = '';
  if (empty) empty.hidden = sorted.length > 0;

  if (!list.length) {
    grid.hidden = true;
    if (sorted.length > 0) {
      grid.hidden = false;
      const box = document.createElement('div');
      box.className = 'lib-noresult';
      box.style.gridColumn = '1 / -1';
      const h = document.createElement('h3');
      h.textContent = '没有找到匹配的文案';
      const p = document.createElement('p');
      p.textContent = '换个关键词试试，或者清空搜索框查看全部脚本。';
      box.append(h, p);
      grid.appendChild(box);
    }
    return;
  }
  grid.hidden = false;

  list.forEach((item) => {
    const card = document.createElement('article');
    card.className = 'lib-card' + (item.id === app.draft.id ? ' is-active' : '');
    card.dataset.id = item.id;

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'lib-open';
    openBtn.setAttribute('aria-label', `打开脚本：${item.title}`);

    const title = document.createElement('h3');
    title.className = 'lib-title';
    title.textContent = item.title || '未命名文案';

    const excerpt = document.createElement('p');
    excerpt.className = 'lib-excerpt';
    const excerptText = normalizePlainText(item.text || '').replace(/\n+/g, ' ').trim();
    const cueLabels = cueLabelsOf(item);
    excerpt.textContent = excerptText || (cueLabels.length ? `特殊标记：${cueLabels.join('、')}` : '（空白文案）');

    const meta = document.createElement('div');
    meta.className = 'lib-meta';
    const chars = document.createElement('span');
    chars.textContent = `${countChars(item.text || '')} 字`;
    const dot = document.createElement('i');
    const updated = document.createElement('span');
    updated.textContent = formatRelativeTime(item.updatedAt);
    meta.append(chars, dot, updated);
    if (cueLabels.length) {
      const cueDot = document.createElement('i');
      const cueMeta = document.createElement('span');
      cueMeta.textContent = `${cueLabels.length} 个标记`;
      meta.append(cueDot, cueMeta);
    }
    if (item.lastPracticedAt) {
      const dot2 = document.createElement('i');
      const practiced = document.createElement('span');
      practiced.textContent = `练过 ${Math.round((item.lastProgress || 0) * 100)}%`;
      meta.append(dot2, practiced);
    }
    openBtn.append(title, excerpt, meta);

    if (item.lastProgress > 0.01) {
      const progress = document.createElement('div');
      progress.className = 'lib-progress';
      progress.setAttribute('aria-hidden', 'true');
      const bar = document.createElement('i');
      bar.style.setProperty('--p', `${Math.round(clamp(item.lastProgress, 0, 1) * 100)}%`);
      progress.appendChild(bar);
      openBtn.appendChild(progress);
    }

    const actions = document.createElement('div');
    actions.className = 'lib-actions';
    const dup = document.createElement('button');
    dup.type = 'button';
    dup.className = 'lib-icon-btn';
    dup.dataset.action = 'duplicate';
    dup.title = '复制一份';
    dup.setAttribute('aria-label', `复制脚本：${item.title}`);
    dup.innerHTML = '<svg class="icon"><use href="#i-copy"/></svg>';
    const history = document.createElement('button');
    history.type = 'button';
    history.className = 'lib-icon-btn';
    history.dataset.action = 'history';
    history.title = '版本历史';
    history.setAttribute('aria-label', `查看版本历史：${item.title}`);
    history.innerHTML = '<svg class="icon"><use href="#i-history"/></svg>';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'lib-icon-btn danger';
    del.dataset.action = 'delete';
    del.title = '移到回收站';
    del.setAttribute('aria-label', `移到回收站：${item.title}`);
    del.innerHTML = '<svg class="icon"><use href="#i-trash"/></svg>';
    actions.append(dup, history, del);

    card.append(openBtn, actions);
    card.addEventListener('click', (event) => {
      const actionBtn = event.target.closest('[data-action]');
      if (actionBtn) {
        event.stopPropagation();
        if (actionBtn.dataset.action === 'duplicate') duplicateLibraryItem(item.id);
        if (actionBtn.dataset.action === 'history') openHistoryDialog(item.id);
        if (actionBtn.dataset.action === 'delete') deleteLibraryItem(item.id);
        return;
      }
      if (event.target.closest('.lib-open')) openLibraryItem(item.id);
    });
    grid.appendChild(card);
  });
  renderTrash();
}

function recordSessionToLibrary(stats) {
  if (!app.draft.id) return;
  const item = app.library.find((entry) => entry.id === app.draft.id);
  if (!item) return;
  item.lastProgress = clamp(stats.progress || 0, 0, 1);
  item.lastChars = stats.chars || 0;
  item.lastSpeed = stats.speed || 0;
  item.lastPracticedAt = Date.now();
  writeJSON(LS.library, app.library);
  renderLibrary();
}
