/* ==========================================================================
   01 · 核心状态、工具与弹窗
   ========================================================================== */
const PARAMS = new URLSearchParams(location.search);
const IS_READER = PARAMS.get('reader') === '1';
const IS_PIP = PARAMS.get('pip') === '1';
const IS_APP = document.documentElement.classList.contains('app-mode');

const LS = {
  settings: 'xingyuan.settings.v1',
  draft: 'xingyuan.draft.v1',
  library: 'xingyuan.library.v1',
  trash: 'xingyuan.trash.v1',
};
// 旧版本（声随提词）使用的存储键；启动时自动迁移一次
const LEGACY_LS = {
  settings: 'shengSui.settings.v1',
  draft: 'shengSui.draft.v1',
  library: 'shengSui.library.v1',
};
const UI_THEMES = Object.freeze({
  pure: { label: '纯白', color: '#FFFFFF' },
  warm: { label: '米黄', color: '#F1EDE3' },
  white: { label: '米白', color: '#F4F2EC' },
  gray: { label: '浅灰', color: '#E7E9E6' },
  dark: { label: '黑色', color: '#0E100F' },
});

const SIDEBAR_THEMES = Object.freeze({
  ink: { label: '墨黑', tone: '深色' },
  slate: { label: '石墨', tone: '深色' },
  umber: { label: '深棕', tone: '深色' },
  cream: { label: '米白', tone: '浅色' },
  mist: { label: '雾灰', tone: '浅色' },
  pure: { label: '纯白', tone: '浅色' },
});

function migrateLegacyStorage() {
  try {
    Object.keys(LS).forEach((key) => {
      if (!localStorage.getItem(LS[key]) && localStorage.getItem(LEGACY_LS[key])) {
        localStorage.setItem(LS[key], localStorage.getItem(LEGACY_LS[key]));
      }
    });
  } catch (error) { /* ignore */ }
}

const DEFAULTS = Object.freeze({
  uiTheme: 'pure',
  sidebarTheme: 'ink',
  theme: 'ink',
  textColor: '',
  fontSize: 44,
  lineHeight: 1.52,
  fontWeight: 500,
  linePos: 30,
  displayMode: 'auto',
  markMode: 'dim',
  readContrast: 46,
  mirror: false,
  mode: 'voice',
  engineMode: 'accurate',
  sensitivity: 'standard',
  speed: 1.4,
  micId: '',
  rememberWindow: true,
  keepAwake: true,
  closeAction: 'tray',
  cuePresets: ['幻灯片翻页'],
  cueMarkColor: '#FF8A64',
  cueMarkSize: 'small',
});

const SENSITIVITY = Object.freeze({
  robust:   { label: '稳健', lookback: 26, lookahead: 110, minScore: 6.5, minMatches: 3, gapScript: 0.75, gapText: 1.05, mismatch: -2.6, maxJumpBase: 12, maxJumpPer: 2.6 },
  standard: { label: '标准', lookback: 32, lookahead: 120, minScore: 5.0, minMatches: 2, gapScript: 0.80, gapText: 1.00, mismatch: -2.4, maxJumpBase: 16, maxJumpPer: 3.2 },
  sensitive:{ label: '灵敏', lookback: 40, lookahead: 130, minScore: 3.6, minMatches: 2, gapScript: 0.90, gapText: 0.90, mismatch: -2.0, maxJumpBase: 22, maxJumpPer: 4.0 },
});

const SAMPLE_TITLE = '星愿提词 · 演示稿';
const SAMPLE_PARAGRAPHS = [
  '大家好，欢迎使用<b>星愿提词</b>。',
  '这是一款完全运行在本地的语音提词器。你只需要看着屏幕，按照自己的节奏自然表达，文字就会随着你的声音向前推进。',
  '无论是口播、讲课、演讲，还是视频配音，都不需要联网，也不用担心稿件被上传到云端。停顿、重复，或者临时跳行，阅读进度都会尽力跟上你。',
  '接下来，你可以试试调整字号、速度和阅读线位置，找到最舒服的提词节奏。<u>准备好了吗？现在就开始吧。</u>',
];
const SAMPLE_HTML = SAMPLE_PARAGRAPHS.map((p) => `<p>${p}</p>`).join('');
const SAMPLE_TEXT = [
  '大家好，欢迎使用星愿提词。',
  '这是一款完全运行在本地的语音提词器。你只需要看着屏幕，按照自己的节奏自然表达，文字就会随着你的声音向前推进。',
  '无论是口播、讲课、演讲，还是视频配音，都不需要联网，也不用担心稿件被上传到云端。停顿、重复，或者临时跳行，阅读进度都会尽力跟上你。',
  '接下来，你可以试试调整字号、速度和阅读线位置，找到最舒服的提词节奏。准备好了吗？现在就开始吧。',
].join('\n\n');

/* -- 基础工具 -------------------------------------------------------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function uid(prefix = 's') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function normalizePlainText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

function countChars(text) {
  return String(text ?? '').replace(/\s+/g, '').length;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatEstimate(chars) {
  if (!chars) return '约 0 分钟';
  const seconds = Math.round((chars / 260) * 60);
  if (seconds < 60) return `约 ${Math.max(5, Math.round(seconds / 5) * 5)} 秒`;
  const m = Math.floor(seconds / 60);
  const s = Math.round((seconds % 60) / 10) * 10;
  return s >= 60 ? `约 ${m + 1} 分钟` : `约 ${m} 分 ${s} 秒`;
}

function formatRelativeTime(ts) {
  if (!ts) return '刚刚';
  const diff = Date.now() - Number(ts);
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  const d = new Date(Number(ts));
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${sameYear ? '' : d.getFullYear() + '年'}${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatClock(ts) {
  const d = new Date(Number(ts) || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (error) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (IS_APP && typeof scheduleDesktopUserDataSync === 'function') scheduleDesktopUserDataSync();
    return true;
  } catch (error) {
    return false;
  }
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function debounce(fn, wait = 200) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/* -- 全局状态 -------------------------------------------------------------- */
const app = {
  settings: { ...DEFAULTS },
  draft: { id: null, title: '未命名文案', html: '', text: '' },
  library: [],
  trash: [],
  libraryQuery: '',
  historyItemId: null,
  engine: { state: 'loading', data: null, error: null, pollTimer: null, lastCheckAt: 0 },
  ui: {
    stage: 'edit',          // edit | run
    mode: 'voice',          // voice | scroll
    paused: false,
    completed: false,
    settingsOpen: false,
    saving: false,
    starting: false,
    sessionStartAt: 0,
    elapsedBeforePause: 0,
    finalStats: null,
    statusText: '准备就绪',
    latencyMs: null,
    transcriptText: '',
  },
  stage: {
    built: false,
    text: '',
    units: [],
    spans: [],
    blocks: [],
    blockEls: [],
    cursor: 0,
    oldCursor: 0,
    scrollY: 0,
    targetY: 0,
    minY: 0,
    maxY: 0,
    guideY: 0,
    lineH: 68,
    raf: 0,
    lastFrameAt: 0,
    lastUnitTop: 0,
    measureDirty: true,
    sessionChars: 0,
  },
  align: {
    committed: '',
    partial: '',
    activeUtterance: null,
    cursorAtStart: 0,
    lastRaw: '',
    lastAcceptedAt: 0,
    debug: null,
  },
  voice: {
    active: false,
    ws: null,
    wsReady: false,
    mediaStream: null,
    audioCtx: null,
    sourceNode: null,
    workletNode: null,
    sinkNode: null,
    resampler: null,
    sending: false,
    lastSendAt: 0,
    workletUrl: null,
    retryCount: 0,
    mode: 'accurate',
    stopReason: null,
  },
  micTest: { active: false, stream: null, ctx: null, source: null, analyser: null, raf: 0, timer: null },
  popout: { win: null, pipWin: null, pipIframe: null, channel: null, readerActive: false, lastSnapshotAt: 0 },
  reader: { hasState: false, state: null, connected: false, textKey: '' },
  timers: { saveDraft: null, saveState: null, broadcast: null, ticker: null, complete: null },
  lastFocusBeforeDialog: null,
};

/* -- Toast ----------------------------------------------------------------- */
function toast(message, type = 'info', ms = 2800) {
  const stack = $('#toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'info' ? '' : type}`.trim();
  el.textContent = message;
  stack.appendChild(el);
  while (stack.children.length > 4) stack.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  }, ms);
}

/* -- 弹窗 ------------------------------------------------------------------ */
function openModal(dialog) {
  if (!dialog || dialog.open) return;
  app.lastFocusBeforeDialog = document.activeElement;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function closeModal(dialog) {
  if (!dialog) return;
  if (dialog.open && typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

function anyModalOpen() {
  return $$('dialog[open]').length > 0;
}

let confirmResolver = null;
function askConfirm(options = {}) {
  const { title = '确认操作', text = '', okText = '确认', cancelText = '取消', kicker = 'CONFIRM', danger = false } = options;
  const dialog = $('#confirmDialog');
  if (!dialog) return Promise.resolve(window.confirm(text || title));
  $('#confirmKicker').textContent = kicker;
  $('#confirmTitle').textContent = title;
  $('#confirmText').textContent = text;
  const ok = $('#confirmOk');
  const cancel = $('#confirmCancel');
  ok.textContent = okText;
  cancel.textContent = cancelText;
  ok.classList.toggle('danger', Boolean(danger));
  return new Promise((resolve) => {
    confirmResolver = resolve;
    openModal(dialog);
    setTimeout(() => (danger ? cancel : ok).focus(), 30);
  });
}

function resolveConfirm(value) {
  const dialog = $('#confirmDialog');
  if (dialog && dialog.open) closeModal(dialog);
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(value);
  }
}

function bindDialogBasics() {
  const confirmDialog = $('#confirmDialog');
  $('#confirmOk')?.addEventListener('click', () => resolveConfirm(true));
  $('#confirmCancel')?.addEventListener('click', () => resolveConfirm(false));
  confirmDialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    resolveConfirm(false);
  });
  confirmDialog?.addEventListener('click', (event) => {
    if (event.target === confirmDialog) resolveConfirm(false);
  });

  $$('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog && dialog.id !== 'confirmDialog') closeModal(dialog);
    });
  });
  $$('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.closest('dialog')));
  });
}
