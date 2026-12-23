/* ==========================================================================
   04 · 设置、引擎状态与麦克风
   ========================================================================== */
function loadSettings() {
  const stored = readJSON(LS.settings, {});
  const merged = { ...DEFAULTS, ...(stored && typeof stored === 'object' ? stored : {}) };
  app.settings = {
    uiTheme: ['pure', 'warm', 'white', 'gray', 'dark'].includes(merged.uiTheme) ? merged.uiTheme : DEFAULTS.uiTheme,
    sidebarTheme: Object.prototype.hasOwnProperty.call(SIDEBAR_THEMES, merged.sidebarTheme) ? merged.sidebarTheme : DEFAULTS.sidebarTheme,
    theme: ['ink', 'night', 'paper'].includes(merged.theme) ? merged.theme : DEFAULTS.theme,
    textColor: safeColor(merged.textColor) ? rgbToHex(safeColor(merged.textColor)) || '' : '',
    fontSize: Math.round(clamp(merged.fontSize, 26, 96)),
    lineHeight: Math.round(clamp(merged.lineHeight == null ? 1.52 : merged.lineHeight, 1.3, 2) * 100) / 100,
    fontWeight: [500, 700, 900].includes(Number(merged.fontWeight)) ? Number(merged.fontWeight) : 500,
    linePos: Math.round(clamp(merged.linePos, 15, 50)),
    displayMode: merged.displayMode === 'original' ? 'original' : 'auto',
    markMode: ['none', 'highlight', 'dim'].includes(merged.markMode) ? merged.markMode : 'dim',
    readContrast: Math.round(clamp(merged.readContrast, 30, 100)),
    mirror: Boolean(merged.mirror),
    mode: merged.mode === 'scroll' ? 'scroll' : 'voice',
    engineMode: merged.engineMode === 'fast' ? 'fast' : 'accurate',
    sensitivity: SENSITIVITY[merged.sensitivity] ? merged.sensitivity : 'standard',
    speed: Math.round(clamp(merged.speed, 0.5, 4) * 10) / 10,
    micId: typeof merged.micId === 'string' ? merged.micId : '',
    rememberWindow: merged.rememberWindow !== false,
    keepAwake: merged.keepAwake !== false,
    closeAction: merged.closeAction === 'exit' ? 'exit' : 'tray',
    cueMarkColor: safeColor(merged.cueMarkColor) ? rgbToHex(safeColor(merged.cueMarkColor)) || DEFAULTS.cueMarkColor : DEFAULTS.cueMarkColor,
    cueMarkSize: merged.cueMarkSize === 'large' ? 'large' : 'small',
    cuePresets: Array.isArray(merged.cuePresets)
      ? Array.from(new Set(merged.cuePresets.map((v) => String(v || '').trim()).filter(Boolean))).slice(0, 20)
      : [...DEFAULTS.cuePresets],
  };
  app.ui.mode = app.settings.mode;
}

function saveSettings() {
  writeJSON(LS.settings, app.settings);
}

function setRangeFill(el) {
  if (!el) return;
  const min = Number(el.min) || 0;
  const max = Number(el.max) || 100;
  const val = Number(el.value) || 0;
  const pct = max === min ? 0 : ((val - min) / (max - min)) * 100;
  el.style.setProperty('--fill', `${clamp(pct, 0, 100)}%`);
}

function updateSettingsControls() {
  const s = app.settings;
  const setRange = (sel, value) => {
    const el = $(sel);
    if (!el) return;
    el.value = String(value);
    setRangeFill(el);
  };
  setRange('#fontSizeRange', s.fontSize);
  setRange('#lineHeightRange', s.lineHeight);
  setRange('#linePosRange', s.linePos);
  setRange('#readContrastRange', s.readContrast);
  setRange('#speedRange', s.speed);
  const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  setText('#fontSizeOut', `${s.fontSize} px`);
  setText('#lineHeightOut', Number(s.lineHeight).toFixed(2));
  setText('#linePosOut', `${s.linePos}%`);
  setText('#readContrastOut', `${s.readContrast}%`);
  setText('#speedOut', `${s.speed.toFixed(1)}×`);
  setText('#dockSpeed', `${s.speed.toFixed(1)}×`);
  setText('#dockFont', String(s.fontSize));

  $$('#uiThemePick button').forEach((btn) => {
    const active = btn.dataset.uiTheme === s.uiTheme;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  $$('#sidebarThemePick button').forEach((btn) => {
    const active = btn.dataset.sidebarTheme === s.sidebarTheme;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  $$('#themePick button').forEach((btn) => {
    const active = btn.dataset.theme === s.theme;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  const activeColor = (s.textColor || '').toLowerCase();
  $$('#textColorPick .swatch[data-color]').forEach((btn) => {
    const val = (btn.dataset.color || '').toLowerCase();
    const active = val ? val === activeColor : !activeColor;
    btn.classList.toggle('is-active', active);
  });
  const toggleSeg = (sel, value) => {
    $$(`${sel} button`).forEach((btn) => btn.classList.toggle('is-active', String(btn.dataset.value) === String(value)));
  };
  toggleSeg('#fontWeightSeg', s.fontWeight);
  toggleSeg('#displayModeSeg', s.displayMode);
  toggleSeg('#markModeSeg', s.markMode);
  toggleSeg('#engineModeSeg', s.engineMode);
  toggleSeg('#sensitivitySeg', s.sensitivity);
  toggleSeg('#closeActionSeg', s.closeAction);
  const mirror = $('#mirrorToggle');
  if (mirror) mirror.checked = s.mirror;
  const rememberToggle = $('#rememberWindowToggle');
  if (rememberToggle) rememberToggle.checked = s.rememberWindow !== false;
  const keepAwakeToggle = $('#keepAwakeToggle');
  if (keepAwakeToggle) keepAwakeToggle.checked = s.keepAwake !== false;
  const contrastField = $('#readContrastField');
  if (contrastField) contrastField.style.opacity = s.markMode === 'dim' ? '1' : '.5';
  const note = $('#engineModeNote');
  if (note) {
    const canRefine = app.engine.data?.refine?.loaded;
    note.textContent = s.engineMode === 'fast'
      ? '仅使用流式引擎，延迟最低；不做句末二次精修，适合环境安静、追求即时跟随的场合。'
      : (canRefine === false
        ? '当前只检测到流式引擎，SenseVoice 未加载，将自动以流式结果为准。'
        : '流式引擎即时出字，停顿或句末由 SenseVoice 精修，兼顾速度与准确率。');
  }
}

function applySettings(options = {}) {
  const s = app.settings;
  const workspace = $('#workspace');
  if (workspace) {
    workspace.dataset.theme = s.theme;
    workspace.dataset.mark = s.markMode;
    workspace.style.setProperty('--stage-font-size', `${s.fontSize}px`);
    workspace.style.setProperty('--stage-line-height', String(s.lineHeight));
    workspace.style.setProperty('--stage-font-weight', String(s.fontWeight));
    workspace.style.setProperty('--read-opacity', (s.readContrast / 100).toFixed(2));
    workspace.style.setProperty('--line-pos', `${s.linePos}%`);
    workspace.style.setProperty('--stage-text-custom', s.textColor || 'var(--stage-text)');
    workspace.classList.toggle('is-mirror', Boolean(s.mirror));
  }
  document.body.dataset.theme = s.theme;
  document.documentElement.dataset.uiTheme = s.uiTheme;
  const sidebar = document.getElementById('appSidebar');
  if (sidebar) sidebar.dataset.sidebarTheme = s.sidebarTheme;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', (UI_THEMES[s.uiTheme] || UI_THEMES.pure).color);
  updateSettingsControls();
  updateEngineChip();
  if (app.ui.stage === 'run') {
    if (options.rebuild === 'display') rebuildStageKeepingCursor();
    else if (options.rebuild === 'font') {
      measureStageSoon();
      scheduleStageRebuild();
    } else if (options.measure) {
      measureStageSoon();
    }
    requestAnimationFrame(() => updateScrollTarget(true));
  }
}

function updateEngineChip() {
  const chip = $('#engineChip');
  if (!chip) return;
  const canRefine = app.engine.data?.refine?.loaded !== false && app.settings.engineMode !== 'fast';
  chip.textContent = canRefine ? '双引擎 · 精准' : '流式 · 极速';
  const mode = app.ui.stage === 'run' ? app.ui.mode : app.settings.mode;
  chip.hidden = mode === 'scroll';
}

function updateModeUI() {
  const mode = app.ui.mode;
  const isRun = app.ui.stage === 'run';
  const v = $('#modeVoice');
  const s = $('#modeScroll');
  if (v) {
    v.setAttribute('aria-selected', mode === 'voice' ? 'true' : 'false');
    v.disabled = isRun;
  }
  if (s) {
    s.setAttribute('aria-selected', mode === 'scroll' ? 'true' : 'false');
    s.disabled = isRun;
  }
  const label = $('#startBtnLabel');
  if (label) label.textContent = mode === 'voice' ? '开始提词' : '开始匀速滚动';
  const use = $('#startBtn use');
  if (use) use.setAttribute('href', mode === 'voice' ? '#i-mic' : '#i-scroll');
  const hint = $('#dockHint');
  if (hint) hint.textContent = mode === 'voice'
    ? '将启用本地语音引擎，按你的语速跟读'
    : '无需麦克风，按设定速度匀速推进';
  const speedQuick = $('#speedQuick');
  if (speedQuick) speedQuick.hidden = mode !== 'scroll';
  updateEngineChip();
}

function setMode(mode, options = {}) {
  if (app.ui.stage === 'run' && !options.force) return;
  const next = mode === 'scroll' ? 'scroll' : 'voice';
  app.ui.mode = next;
  app.settings.mode = next;
  saveSettings();
  updateModeUI();
  if (app.ui.stage === 'run') {
    if (next === 'scroll') {
      stopVoice();
      startUniformScroll();
    } else {
      startVoiceWrapped();
    }
  }
}

function scheduleStageRebuild() {
  clearTimeout(app.timers.stageRebuild);
  app.timers.stageRebuild = setTimeout(() => {
    if (app.ui.stage === 'run') rebuildStageKeepingCursor();
  }, 160);
}

function handleSettingChange(key) {
  const s = app.settings;
  if (key === 'fontSize' || key === 'lineHeight' || key === 'fontWeight') {
    applySettings({ rebuild: 'font' });
  } else if (key === 'displayMode') {
    applySettings({ rebuild: 'display' });
  } else if (key === 'linePos') {
    applySettings({ measure: true });
  } else {
    applySettings({});
  }
  saveSettings();
  updateModeUI();
  if (key === 'rememberWindow' && typeof syncRememberWindowToDesktop === 'function') syncRememberWindowToDesktop();
  if (key === 'keepAwake' && typeof syncKeepAwakeToDesktop === 'function') syncKeepAwakeToDesktop();
  if (key === 'closeAction' && typeof syncCloseActionToDesktop === 'function') syncCloseActionToDesktop();
  if (key === 'engineMode' && app.voice.ws && app.voice.ws.readyState === WebSocket.OPEN) {
    try { app.voice.ws.send(JSON.stringify({ type: 'config', mode: s.engineMode })); } catch (error) { /* ignore */ }
  }
  if ((key === 'fontSize' || key === 'lineHeight' || key === 'fontWeight' || key === 'speed' || key === 'sensitivity') && app.ui.stage === 'run') {
    broadcastStateThrottled(true);
  }
}

/* -- 设置面板开关 ---------------------------------------------------------- */
function setSettingsOpen(open) {
  const panel = $('#settingsPanel');
  const body = $('#studioBody');
  const toggle = $('#settingsToggle');
  if (!panel || !body || !toggle) return;
  app.ui.settingsOpen = Boolean(open);
  panel.hidden = !open;
  body.classList.toggle('settings-open', Boolean(open));
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  toggle.classList.toggle('is-active', Boolean(open));
  if (IS_APP && typeof syncAppNavActive === 'function') syncAppNavActive();
  if (open) {
    if (window.innerWidth <= 1020) {
      setTimeout(() => panel.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' }), 60);
    }
    requestAnimationFrame(() => {
      if (app.ui.stage === 'run') {
        measureStageNow();
        updateScrollTarget(true);
      }
    });
  }
}

function bindSettings() {
  const bindRange = (sel, key, format) => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('input', () => {
      const value = Number(el.value);
      app.settings[key] = key === 'speed' ? Math.round(value * 10) / 10 : key === 'lineHeight' ? Math.round(value * 100) / 100 : Math.round(value);
      const out = $({ fontSize: '#fontSizeOut', lineHeight: '#lineHeightOut', linePos: '#linePosOut', readContrast: '#readContrastOut', speed: '#speedOut' }[key]);
      if (out) out.textContent = format(app.settings[key]);
      setRangeFill(el);
      // 同步快捷读数
      if (key === 'fontSize') { const d = $('#dockFont'); if (d) d.textContent = String(app.settings.fontSize); }
      if (key === 'speed') { const d = $('#dockSpeed'); if (d) d.textContent = `${app.settings.speed.toFixed(1)}×`; }
      handleSettingChange(key);
    });
  };
  bindRange('#fontSizeRange', 'fontSize', (v) => `${v} px`);
  bindRange('#lineHeightRange', 'lineHeight', (v) => Number(v).toFixed(2));
  bindRange('#linePosRange', 'linePos', (v) => `${v}%`);
  bindRange('#readContrastRange', 'readContrast', (v) => `${v}%`);
  bindRange('#speedRange', 'speed', (v) => `${v.toFixed(1)}×`);

  $$('#uiThemePick button').forEach((btn) => btn.addEventListener('click', () => {
    app.settings.uiTheme = btn.dataset.uiTheme;
    handleSettingChange('uiTheme');
  }));

  $$('#sidebarThemePick button').forEach((btn) => btn.addEventListener('click', () => {
    app.settings.sidebarTheme = btn.dataset.sidebarTheme;
    handleSettingChange('sidebarTheme');
  }));

  $$('#themePick button').forEach((btn) => btn.addEventListener('click', () => {
    app.settings.theme = btn.dataset.theme;
    handleSettingChange('theme');
  }));

  $$('#textColorPick .swatch[data-color]').forEach((btn) => btn.addEventListener('click', () => {
    app.settings.textColor = btn.dataset.color ? rgbToHex(btn.dataset.color) : '';
    handleSettingChange('textColor');
  }));
  const stageColor = $('#stageColor');
  stageColor?.addEventListener('input', () => {
    app.settings.textColor = rgbToHex(stageColor.value);
    handleSettingChange('textColor');
  });

  const bindSeg = (sel, key) => {
    $$(`${sel} button`).forEach((btn) => btn.addEventListener('click', () => {
      app.settings[key] = key === 'fontWeight' ? Number(btn.dataset.value) : btn.dataset.value;
      handleSettingChange(key);
    }));
  };
  bindSeg('#fontWeightSeg', 'fontWeight');
  bindSeg('#displayModeSeg', 'displayMode');
  bindSeg('#markModeSeg', 'markMode');
  bindSeg('#engineModeSeg', 'engineMode');
  bindSeg('#sensitivitySeg', 'sensitivity');
  bindSeg('#closeActionSeg', 'closeAction');

  $('#mirrorToggle')?.addEventListener('change', (event) => {
    app.settings.mirror = event.target.checked;
    handleSettingChange('mirror');
  });

  $('#rememberWindowToggle')?.addEventListener('change', (event) => {
    app.settings.rememberWindow = event.target.checked;
    handleSettingChange('rememberWindow');
  });

  $('#keepAwakeToggle')?.addEventListener('change', (event) => {
    app.settings.keepAwake = event.target.checked;
    handleSettingChange('keepAwake');
  });

  $('#micSelect')?.addEventListener('change', (event) => {
    app.settings.micId = event.target.value || '';
    saveSettings();
  });

  $('#settingsToggle')?.addEventListener('click', () => setSettingsOpen(!app.ui.settingsOpen));
  $('#settingsClose')?.addEventListener('click', () => setSettingsOpen(false));

  $('#resetDisplayBtn')?.addEventListener('click', () => {
    ['theme', 'textColor', 'fontSize', 'lineHeight', 'fontWeight', 'linePos', 'displayMode', 'markMode', 'readContrast', 'mirror'].forEach((key) => {
      app.settings[key] = DEFAULTS[key];
    });
    saveSettings();
    applySettings({ rebuild: 'display' });
    toast('提词设置已恢复默认', 'ok', 1800);
  });

  // 软件设置页面 / 浮层
  $('#softwareCloseBtn')?.addEventListener('click', closeSoftwareSettings);
  $('#footerSettings')?.addEventListener('click', openSoftwareSettings);
  $('#openSoftwareSettingsLink')?.addEventListener('click', openSoftwareSettings);
  $('#softwareSheet')?.addEventListener('click', (event) => {
    if (!IS_APP && event.target === event.currentTarget) closeSoftwareSettings();
  });
  $('#swOpenAboutBtn')?.addEventListener('click', () => openModal($('#aboutDialog')));
  $('#swOpenHelpBtn')?.addEventListener('click', () => openModal($('#helpDialog')));
  $('#openDataBtn')?.addEventListener('click', () => openDesktopFolder('data'));
  $('#openLogsBtn')?.addEventListener('click', () => openDesktopFolder('logs'));
  $('#resetSoftwareBtn')?.addEventListener('click', () => {
    ['uiTheme', 'sidebarTheme', 'engineMode', 'rememberWindow', 'keepAwake', 'closeAction', 'cueMarkColor', 'cueMarkSize'].forEach((key) => {
      app.settings[key] = DEFAULTS[key];
    });
    saveSettings();
    if (typeof syncRememberWindowToDesktop === 'function') syncRememberWindowToDesktop();
    if (typeof syncKeepAwakeToDesktop === 'function') syncKeepAwakeToDesktop();
    if (typeof syncCloseActionToDesktop === 'function') syncCloseActionToDesktop();
    applySettings({});
    toast('软件设置已恢复默认', 'ok', 1800);
  });

  $('#clearDataBtn')?.addEventListener('click', clearAllLocalData);
  $('#engineDetailBtn')?.addEventListener('click', openEngineDialog);
  $('#engineRefreshBtn')?.addEventListener('click', () => checkEngineStatus({ manual: true }));
  $('#micTestBtn')?.addEventListener('click', toggleMicTest);

  // 设置面板初始化
  updateSettingsControls();
  updateModeUI();
  if (app.settings.mirror) $('#mirrorToggle').checked = true;
}

/* -- 引擎状态 -------------------------------------------------------------- */
function setEngineVisualState(visualState, label) {
  const pill = $('#enginePill');
  if (pill) pill.dataset.state = visualState;
  const pillText = $('#enginePillText');
  if (pillText) pillText.textContent = label;
  const hero = $('#heroState');
  if (hero) {
    hero.classList.toggle('is-ready', visualState === 'ready');
    hero.classList.toggle('is-error', visualState === 'error' || visualState === 'offline');
    hero.lastChild.textContent = visualState === 'ready' ? '运行中' : visualState === 'loading' ? '加载中' : visualState === 'offline' ? '未连接' : '加载失败';
  }
}

function renderEngineStatus() {
  const state = app.engine.state;
  const data = app.engine.data;
  const labelMap = { ready: '就绪', loading: '加载中', offline: '未启动', error: '加载失败' };
  setEngineVisualState(state, labelMap[state] || '未连接');

  const visual = $('#engineVisual');
  visual?.classList.toggle('is-live', state === 'ready');
  const heroMeta = $('#heroMeta');
  if (heroMeta) {
    if (state === 'ready' && data) {
      heroMeta.textContent = `加载 ${(data.loadMs / 1000).toFixed(1)} 秒 · ${data.threads} 线程 · 常驻`;
    } else if (state === 'loading') {
      heroMeta.textContent = '首次加载约 4–15 秒';
    } else if (state === 'offline') {
      heroMeta.textContent = '请运行启动脚本';
    } else {
      heroMeta.textContent = '模型加载失败';
    }
  }

  const dot = $('#settingsEngineDot');
  if (dot) {
    dot.className = 'ecm-dot' + (state === 'ready' ? ' is-ready' : state === 'loading' ? ' is-loading' : (state === 'offline' || state === 'error') ? ' is-error' : '');
  }
  const title = $('#settingsEngineTitle');
  if (title) {
    title.textContent = state === 'ready' ? '本地引擎已就绪'
      : state === 'loading' ? '正在加载本地模型…'
      : state === 'offline' ? '未连接到本地语音服务' : '本地引擎加载失败';
  }
  const sub = $('#settingsEngineSub');
  if (sub) {
    if (state === 'ready' && data) {
      sub.textContent = `${data.streaming?.name || 'Zipformer'}${data.refine?.loaded ? ' + ' + (data.refine?.name || 'SenseVoice') : ''} · 音频不出本机`;
    } else if (state === 'offline') {
      sub.textContent = '请双击项目目录里的「启动提词器.bat」，再刷新本页。';
    } else if (state === 'error') {
      sub.textContent = app.engine.error || '请查看引擎详情。';
    } else {
      sub.textContent = '正在把两个本地模型载入内存，首次约 4–15 秒…';
    }
  }

  const banner = $('#serviceBanner');
  if (banner) {
    if (state === 'ready') {
      banner.hidden = true;
      banner.innerHTML = '';
    } else if (state === 'loading') {
      banner.hidden = false;
      banner.className = 'service-banner';
      banner.innerHTML = '<b>本地语音引擎正在加载…</b><span>首次约 4–15 秒，加载完成后即可开始语音跟随。</span>';
    } else if (state === 'offline') {
      banner.hidden = false;
      banner.className = 'service-banner is-error';
      banner.innerHTML = '<b>没有连接到本地语音服务。</b><span>请确认已运行「启动提词器.bat」，并通过 http://127.0.0.1:8765 打开本页；匀速滚动仍可使用。</span><button class="text-btn" type="button" data-action="retry-engine">重新检测</button>';
    } else {
      banner.hidden = false;
      banner.className = 'service-banner is-error';
      banner.innerHTML = `<b>本地引擎加载失败。</b><span>${escapeHtml(app.engine.error || '未知错误')}</span><button class="text-btn" type="button" data-action="retry-engine">重新检测</button>`;
    }
    banner.querySelector('[data-action="retry-engine"]')?.addEventListener('click', () => checkEngineStatus({ manual: true }));
  }

  // 桌面外壳侧边栏里的引擎状态
  const appDot = document.getElementById('appEngineDot');
  if (appDot) appDot.className = 'ecm-dot' + (state === 'ready' ? ' is-ready' : state === 'loading' ? ' is-loading' : (state === 'offline' || state === 'error') ? ' is-error' : '');
  const appTitle = document.getElementById('appEngineTitle');
  if (appTitle) appTitle.textContent = state === 'ready' ? '本地引擎已就绪' : state === 'loading' ? '正在加载本地模型…' : state === 'offline' ? '未连接本地服务' : '引擎加载失败';
  const appSub = document.getElementById('appEngineSub');
  if (appSub) {
    if (state === 'ready' && data) appSub.textContent = data.refine?.loaded ? '双引擎 · 本地化处理' : '流式引擎 · 本地化处理';
    else if (state === 'loading') appSub.textContent = '首次约 4–15 秒，请稍候…';
    else if (state === 'offline') appSub.textContent = '点击查看连接方法';
    else appSub.textContent = '点击查看错误详情';
  }

  // 软件设置页里的引擎状态卡片
  const swDot = document.getElementById('swEngineDot');
  if (swDot) swDot.className = 'ecm-dot' + (state === 'ready' ? ' is-ready' : state === 'loading' ? ' is-loading' : (state === 'offline' || state === 'error') ? ' is-error' : '');
  const swTitle = document.getElementById('swEngineTitle');
  if (swTitle) swTitle.textContent = state === 'ready' ? '本地引擎已就绪' : state === 'loading' ? '正在加载本地模型…' : state === 'offline' ? '未连接本地语音服务' : '引擎加载失败';
  const swSub = document.getElementById('swEngineSub');
  if (swSub) {
    if (state === 'ready' && data) swSub.textContent = '音频只在本机内存中处理，不上传、不保存';
    else if (state === 'loading') swSub.textContent = '正在把两个本地模型载入内存，首次约 4–15 秒…';
    else if (state === 'offline') swSub.textContent = '请重新启动星愿提词，或检查安全软件是否拦截了本地端口。';
    else swSub.textContent = app.engine.error || '请查看引擎详情。';
  }
  const swMeta = document.getElementById('swEngineMeta');
  if (swMeta) {
    if (state === 'ready' && data) {
      swMeta.textContent = `${data.engine || 'sherpa-onnx'} ${data.version || ''} · 加载 ${((data.loadMs || 0) / 1000).toFixed(1)} 秒 · ${data.threads || 2} 线程 · ${data.refine?.loaded ? 'Zipformer + SenseVoice' : '仅 Zipformer'}`.replace(/\s+/g, ' ').trim();
    } else if (state === 'loading') swMeta.textContent = 'LOADING ZIPFORMER + SENSEVOICE…';
    else if (state === 'offline') swMeta.textContent = 'OFFLINE · 127.0.0.1';
    else swMeta.textContent = 'ENGINE ERROR';
  }

  updateEngineChip();
  updateSettingsControls();
  if ($('#engineDialog')?.open) renderEngineDialogBody();
}

async function checkEngineStatus(options = {}) {
  const { manual = false, silent = false } = options;
  clearTimeout(app.engine.pollTimer);
  let nextPoll = 0;
  if (location.protocol === 'file:') {
    app.engine.state = 'offline';
    app.engine.data = null;
    app.engine.error = '页面是以文件方式打开的，未连接本地语音服务';
    app.engine.lastCheckAt = Date.now();
    renderEngineStatus();
    if (manual) toast('请双击「启动提词器.bat」并通过它打开页面，语音跟随才可用', 'err', 3200);
    return;
  }
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    app.engine.data = data;
    app.engine.error = data.error || null;
    if (data.ready) {
      app.engine.state = 'ready';
      if (!app.engine.micsLoaded) loadMicrophones();
    } else if (data.loading) {
      app.engine.state = 'loading';
      nextPoll = 700;
    } else {
      app.engine.state = 'error';
      app.engine.error = data.error || '本地语音引擎尚未就绪';
    }
  } catch (error) {
    app.engine.state = 'offline';
    app.engine.data = null;
    app.engine.error = '无法连接本地语音服务';
    nextPoll = 2500;
  }
  app.engine.lastCheckAt = Date.now();
  renderEngineStatus();
  if (manual) {
    const messages = {
      ready: ['本地引擎运行正常', 'ok'],
      loading: ['引擎正在加载，请稍候', 'info'],
      offline: ['还没有连接到本地语音服务', 'err'],
      error: ['引擎加载失败，请查看详情', 'err'],
    };
    const [msg, type] = messages[app.engine.state] || ['已重新检测', 'info'];
    if (!silent) toast(msg, type, 2200);
  }
  if (nextPoll && !IS_READER) {
    app.engine.pollTimer = setTimeout(() => checkEngineStatus({ silent: true }), nextPoll);
  }
}

function openEngineDialog() {
  renderEngineDialogBody();
  openModal($('#engineDialog'));
}

function renderEngineDialogBody() {
  const body = $('#engineDialogBody');
  if (!body) return;
  const state = app.engine.state;
  const data = app.engine.data;
  const stateLabel = { ready: '就绪，可开始语音跟随', loading: '正在加载模型…', offline: '服务未连接', error: '加载失败' }[state] || '未知';
  if (state === 'offline') {
    body.innerHTML = `
      <p class="detail-note">本页需要由本机语音服务提供支持。请关闭当前页面，双击项目目录中的 <b>启动提词器.bat</b>，等待浏览器自动打开 <b>http://127.0.0.1:8765</b>。</p>
      <div class="engine-detail-item is-wide"><span>WHY LOCALHOST</span><b>语音服务只监听 127.0.0.1，外部网络无法访问；页面与音频流都走本机回环。</b></div>
      <p class="detail-note" style="margin-top:12px">如果仍无法连接，可查看启动窗口里的错误提示，或确认端口 8765 没有被其它程序占用。</p>`;
    return;
  }
  if (state === 'error') {
    body.innerHTML = `
      <p class="detail-note">语音引擎没有成功载入。常见原因是模型文件缺失或损坏，可运行 <b>python download_models.py</b> 重新校验 / 下载模型后重启服务。</p>
      <div class="engine-detail-item is-wide"><span>ERROR</span><b>${escapeHtml(app.engine.error || '未知错误')}</b></div>`;
    return;
  }
  const d = data || {};
  const loaded = state === 'ready';
  body.innerHTML = `
    <div class="engine-detail-grid">
      <div class="engine-detail-item"><span>STATUS</span><b>${stateLabel}</b></div>
      <div class="engine-detail-item"><span>ENGINE</span><b>${escapeHtml(d.engine || 'sherpa-onnx')} ${escapeHtml(d.version || '')}</b></div>
      <div class="engine-detail-item"><span>SAMPLE RATE / CHUNK</span><b>${escapeHtml(String(d.sampleRate || 16000))} Hz · ${escapeHtml(String(d.chunkMs || 80))} ms</b></div>
      <div class="engine-detail-item"><span>THREADS</span><b>${escapeHtml(String(d.threads || 2))} 线程 · CPU 推理</b></div>
      <div class="engine-detail-item"><span>LOAD TIME</span><b>${d.loadMs ? (d.loadMs / 1000).toFixed(1) + ' 秒' : '—'}</b></div>
      <div class="engine-detail-item"><span>WARM-UP</span><b>${d.warmupMs != null ? d.warmupMs + ' ms' : '—'}</b></div>
      <div class="engine-detail-item is-wide"><span>PRIVACY</span><b>${escapeHtml(d.privacy || '音频只在本机内存中处理，不上传、不保存')}</b></div>
    </div>
    <div class="detail-model-row"><i class="${d.streaming?.loaded ? 'ok' : ''}"></i><b>${escapeHtml(d.streaming?.name || 'Zipformer 中文流式')}</b><span>${d.streaming?.loaded ? '已加载' : '未加载'} · ${escapeHtml(d.streaming?.detail || '')}</span></div>
    <div class="detail-model-row"><i class="${d.refine?.loaded ? 'ok' : ''}"></i><b>${escapeHtml(d.refine?.name || 'SenseVoice 精修')}</b><span>${d.refine?.loaded ? '已加载' : '未加载'} · ${escapeHtml(d.refine?.detail || d.refine?.error || '')}</span></div>
    <p class="detail-note" style="margin-top:14px">识别在独立的本机 Python 进程中完成，浏览器只通过本机回环 WebSocket 传输 16 kHz 单声道音频。关闭启动窗口即停止服务。</p>`;
}

/* -- 麦克风设备 ------------------------------------------------------------ */
async function loadMicrophones() {
  const select = $('#micSelect');
  if (!select || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    app.engine.micsLoaded = true;
    const current = app.settings.micId || '';
    select.innerHTML = '';
    const def = document.createElement('option');
    def.value = '';
    def.textContent = '系统默认麦克风';
    select.appendChild(def);
    let found = current === '';
    inputs.forEach((device, index) => {
      if (!device.deviceId || device.deviceId === 'default' || device.deviceId === 'communications') return;
      const opt = document.createElement('option');
      opt.value = device.deviceId;
      opt.textContent = device.label || `麦克风 ${index + 1}`;
      if (device.deviceId === current) found = true;
      select.appendChild(opt);
    });
    if (!found && current) {
      const opt = document.createElement('option');
      opt.value = current;
      opt.textContent = '已保存的麦克风（当前未连接）';
      select.appendChild(opt);
    }
    select.value = current;
  } catch (error) { /* ignore */ }
}

function audioConstraints(deviceId) {
  const audio = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  if (deviceId) audio.deviceId = { exact: deviceId };
  return { audio };
}

async function requestUserAudio(deviceId) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前浏览器不支持麦克风采集，请使用桌面版 Edge 或 Chrome。');
  }
  try {
    return await navigator.mediaDevices.getUserMedia(audioConstraints(deviceId));
  } catch (error) {
    if (deviceId && error && (error.name === 'OverconstrainedError' || error.name === 'NotFoundError')) {
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw error;
  }
}

function micErrorMessage(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '麦克风权限被拒绝。请点击地址栏左侧的图标，把麦克风改为「允许」，然后点「重试语音」。';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '没有找到可用的麦克风，请检查设备连接后重试。';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '麦克风被其它程序占用了，请关闭正在使用麦克风的应用后重试。';
  }
  return error?.message || '无法打开麦克风，请检查系统声音设置后重试。';
}

function setMicMeter(value) {
  const fill = $('#micMeterFill');
  if (fill) fill.style.width = `${clamp(value, 0, 1) * 100}%`;
  const level = $('#levelMeter');
  if (level) {
    level.style.setProperty('--lvl', clamp(value, 0, 1).toFixed(3));
    level.classList.toggle('is-idle', value < 0.012);
  }
}

async function toggleMicTest() {
  if (app.micTest.active) {
    stopMicTest();
    return;
  }
  if (app.ui.stage === 'run') {
    toast('提词进行中，输入电平会实时显示在舞台上', 'info', 2000);
    return;
  }
  stopVoice();
  const btn = $('#micTestBtn');
  try {
    if (btn) btn.textContent = '正在打开…';
    const stream = await requestUserAudio(app.settings.micId);
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    app.micTest = { active: true, stream, ctx, source, analyser, raf: 0, timer: null };
    loadMicrophones();
    if (btn) btn.textContent = '停止';
    const buffer = new Float32Array(analyser.fftSize);
    let smooth = 0;
    const loop = () => {
      if (!app.micTest.active) return;
      analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);
      const level = clamp((rms - 0.008) * 9, 0, 1);
      smooth = smooth * 0.55 + level * 0.45;
      setMicMeter(smooth);
      app.micTest.raf = requestAnimationFrame(loop);
    };
    loop();
    app.micTest.timer = setTimeout(() => stopMicTest(), 6000);
  } catch (error) {
    stopMicTest();
    toast(micErrorMessage(error), 'err', 4200);
  }
}

function stopMicTest() {
  if (app.micTest.raf) cancelAnimationFrame(app.micTest.raf);
  if (app.micTest.timer) clearTimeout(app.micTest.timer);
  try { app.micTest.source?.disconnect(); } catch (error) { /* ignore */ }
  try { app.micTest.stream?.getTracks().forEach((t) => t.stop()); } catch (error) { /* ignore */ }
  try { if (app.micTest.ctx && app.micTest.ctx.state !== 'closed') app.micTest.ctx.close(); } catch (error) { /* ignore */ }
  app.micTest = { active: false, stream: null, ctx: null, source: null, analyser: null, raf: 0, timer: null };
  const btn = $('#micTestBtn');
  if (btn) btn.textContent = '测试';
  setMicMeter(0);
}
