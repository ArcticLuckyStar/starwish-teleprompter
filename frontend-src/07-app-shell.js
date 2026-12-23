/* ==========================================================================
   07 · 桌面应用外壳（?app=1）
   侧边栏视图切换、应用内行为与桌面窗口协作
   ========================================================================== */

/* -- 桌面版用户数据镜像（不随端口 / 浏览器源变化） ------------------------ */
let desktopUserDataTimer = null;

function desktopUserDataPayload() {
  return {
    settings: readJSON(LS.settings, null),
    draft: readJSON(LS.draft, null),
    library: readJSON(LS.library, []),
    trash: readJSON(LS.trash, []),
  };
}

function flushDesktopUserData() {
  if (!IS_APP) return;
  const api = window.pywebview && window.pywebview.api;
  if (!api || typeof api.save_userdata !== 'function') return;
  try {
    const pending = api.save_userdata(desktopUserDataPayload());
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (error) { /* ignore */ }
}

function scheduleDesktopUserDataSync() {
  if (!IS_APP) return;
  clearTimeout(desktopUserDataTimer);
  desktopUserDataTimer = setTimeout(flushDesktopUserData, 260);
}

function waitForPywebviewApi(timeoutMs = 1600) {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearInterval(timer);
      window.removeEventListener('pywebviewready', check);
      resolve(value || null);
    };
    const check = () => {
      const api = window.pywebview && window.pywebview.api;
      if (api && typeof api.load_userdata === 'function') {
        finish(api);
        return true;
      }
      if (performance.now() - started > timeoutMs) {
        finish(api || null);
        return true;
      }
      return false;
    };
    window.addEventListener('pywebviewready', check);
    timer = setInterval(check, 60);
    check();
  });
}

async function hydrateDesktopUserData() {
  const api = await waitForPywebviewApi();
  if (!api || typeof api.load_userdata !== 'function') return;
  try {
    const data = await api.load_userdata();
    if (!data || typeof data !== 'object') return;
    if (data.settings && typeof data.settings === 'object') localStorage.setItem(LS.settings, JSON.stringify(data.settings));
    if (data.draft && typeof data.draft === 'object') localStorage.setItem(LS.draft, JSON.stringify(data.draft));
    if (Array.isArray(data.library)) localStorage.setItem(LS.library, JSON.stringify(data.library));
    if (Array.isArray(data.trash)) localStorage.setItem(LS.trash, JSON.stringify(data.trash));
  } catch (error) { /* ignore */ }
}

function syncAppNavActive() {
  if (!IS_APP) return;
  const view = document.body.dataset.appView || 'studio';
  $$('.app-nav-item[data-app-nav]').forEach((btn) => {
    const active = btn.dataset.appNav === view;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

function setAppView(view) {
  if (!IS_APP) return;
  const next = ['library', 'settings'].includes(view) ? view : 'studio';
  if (next !== 'studio' && app.ui.stage === 'run') {
    toast('提词进行中，先完成或结束本次提词再切换页面', 'info', 2300);
    return;
  }
  document.body.dataset.appView = next;
  syncAppNavActive();
  if (next !== 'studio') setSettingsOpen(false);
  if (next === 'settings') updateSettingsControls();
  requestAnimationFrame(() => {
    if (app.ui.stage === 'run' && app.stage.built) {
      measureStageNow();
      if (app.ui.mode === 'scroll') app.stage.targetY = app.stage.scrollY;
      else updateScrollTarget(true);
    }
  });
}

/* -- 软件设置（桌面版为页面，网页版为居中浮层） -------------------------- */
function openSoftwareSettings() {
  if (IS_APP) {
    setAppView('settings');
    return;
  }
  document.body.classList.add('show-software-settings');
  document.body.classList.add('is-locked');
  updateSettingsControls();
  const sheet = document.getElementById('softwareSheet');
  if (sheet) sheet.scrollTop = 0;
  setTimeout(() => document.getElementById('softwareCloseBtn')?.focus(), 40);
}

function closeSoftwareSettings() {
  if (IS_APP) {
    setAppView('studio');
    return;
  }
  document.body.classList.remove('show-software-settings');
  document.body.classList.remove('is-locked');
  document.getElementById('footerSettings')?.focus();
}

function openDesktopFolder(kind) {
  const api = window.pywebview && window.pywebview.api;
  if (api && typeof api.open_folder === 'function') {
    try {
      const pending = api.open_folder(kind === 'logs' ? 'logs' : 'data');
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (error) { /* ignore */ }
    return;
  }
  toast('网页版没有本地数据文件夹；桌面版可一键打开', 'info', 2400);
}

function syncRememberWindowToDesktop() {
  const api = window.pywebview && window.pywebview.api;
  if (api && typeof api.set_remember_window === 'function') {
    try {
      const pending = api.set_remember_window(Boolean(app.settings.rememberWindow));
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (error) { /* ignore */ }
  }
}

function syncKeepAwakeToDesktop() {
  const api = window.pywebview && window.pywebview.api;
  if (api && typeof api.set_keep_awake === 'function') {
    try {
      const pending = api.set_keep_awake(Boolean(app.settings.keepAwake));
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (error) { /* ignore */ }
  }
}

function syncCloseActionToDesktop() {
  const api = window.pywebview && window.pywebview.api;
  if (api && typeof api.set_close_action === 'function') {
    try {
      const pending = api.set_close_action(app.settings.closeAction === 'exit' ? 'exit' : 'tray');
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (error) { /* ignore */ }
  }
}

/* -- 自绘标题栏与窗口控制（桌面版） -------------------------------------- */
function updateWindowMaxState(maximized) {
  const on = Boolean(maximized);
  document.body.classList.toggle('window-maximized', on);
  const btn = document.getElementById('winMaxBtn');
  if (btn) {
    const use = btn.querySelector('use');
    if (use) use.setAttribute('href', on ? '#i-restore' : '#i-maximize');
    btn.title = on ? '还原' : '最大化';
    btn.setAttribute('aria-label', on ? '还原窗口' : '最大化');
  }
}

async function refreshWindowState() {
  const api = window.pywebview && window.pywebview.api;
  if (!api || typeof api.is_maximized !== 'function') return;
  try {
    updateWindowMaxState(Boolean(await api.is_maximized()));
  } catch (error) { /* ignore */ }
}

async function toggleWindowMaximize() {
  const api = window.pywebview && window.pywebview.api;
  if (!api || typeof api.toggle_maximize !== 'function') return;
  try {
    updateWindowMaxState(Boolean(await api.toggle_maximize()));
  } catch (error) { /* ignore */ }
}

function initTitlebar() {
  if (!IS_APP) return;
  const bar = document.getElementById('appTitlebar');
  if (!bar) return;

  bar.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('button, a, input, select, .titlebar-no-drag')) return;
    event.preventDefault();
    const api = window.pywebview && window.pywebview.api;
    if (!api || typeof api.begin_move !== 'function') return;
    const wasMax = document.body.classList.contains('window-maximized');
    if (wasMax) updateWindowMaxState(false);
    try {
      const pending = api.begin_move();
      if (pending && typeof pending.then === 'function') {
        pending.then(() => refreshWindowState()).catch(() => refreshWindowState());
      }
    } catch (error) { refreshWindowState(); }
  });

  bar.addEventListener('dblclick', (event) => {
    if (event.target.closest('button, a, input, select')) return;
    toggleWindowMaximize();
  });

  document.getElementById('winMinBtn')?.addEventListener('click', () => {
    const api = window.pywebview && window.pywebview.api;
    try { if (api && api.minimize) api.minimize(); } catch (error) { /* ignore */ }
  });
  document.getElementById('winMaxBtn')?.addEventListener('click', toggleWindowMaximize);
  document.getElementById('winCloseBtn')?.addEventListener('click', () => {
    const api = window.pywebview && window.pywebview.api;
    try {
      if (api && api.hide_to_tray) api.hide_to_tray();
      else if (api && api.close) api.close();
    } catch (error) { /* ignore */ }
  });

  document.querySelectorAll('.win-resize').forEach((zone) => {
    zone.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const api = window.pywebview && window.pywebview.api;
      if (!api || typeof api.begin_resize !== 'function') return;
      try { api.begin_resize(zone.dataset.resize || 'se'); } catch (error) { /* ignore */ }
    });
  });

  window.addEventListener('pywebviewready', () => {
    refreshWindowState();
    syncRememberWindowToDesktop();
    syncKeepAwakeToDesktop();
    syncCloseActionToDesktop();
  });
  setTimeout(refreshWindowState, 450);
}

function handleAboutBiliClick(event) {
  if (!IS_APP) return; // 网页模式由 <a target="_blank"> 直接打开新标签页
  event.preventDefault();
  const url = 'https://space.bilibili.com/362493716';
  const api = window.pywebview && window.pywebview.api;
  if (api && typeof api.open_external === 'function') {
    try {
      const pending = api.open_external(url);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (error) { /* ignore */ }
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function initAppShell() {
  if (!IS_APP) return;
  document.body.dataset.appView = 'studio';

  $$('.app-nav-item[data-app-nav]').forEach((btn) => {
    btn.addEventListener('click', () => setAppView(btn.dataset.appNav));
  });

  $('#appHelpNav')?.addEventListener('click', () => openModal($('#helpDialog')));
  $('#appEngineBtn')?.addEventListener('click', openEngineDialog);

  // 应用内禁用浏览器式右键菜单（输入区、可编辑区除外）
  document.addEventListener('contextmenu', (event) => {
    const target = event.target;
    if (target && target.closest && target.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
  });

  // 提词过程中误按刷新会丢失会话；桌面外壳里直接拦截常见刷新快捷键
  document.addEventListener('keydown', (event) => {
    if (event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  window.addEventListener('beforeunload', () => {
    clearTimeout(desktopUserDataTimer);
    flushDesktopUserData();
  });

  initTitlebar();
  setAppView('studio');
  updateSettingsControls();
  syncRememberWindowToDesktop();
  syncKeepAwakeToDesktop();
  syncCloseActionToDesktop();
}
