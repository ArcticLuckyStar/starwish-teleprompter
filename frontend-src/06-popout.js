/* ==========================================================================
   06 · 独立窗口、置顶悬浮小窗与跨窗口同步
   ========================================================================== */
const CHANNEL_NAME = 'xingyuan-teleprompter-v1';

function getChannel() {
  if (!('BroadcastChannel' in window)) return null;
  if (!app.popout.channel) {
    try { app.popout.channel = new BroadcastChannel(CHANNEL_NAME); } catch (error) { app.popout.channel = null; }
  }
  return app.popout.channel;
}

function elapsedForSnapshot() {
  if (app.ui.stage !== 'run') return 0;
  if (app.ui.paused || app.ui.completed) return app.ui.elapsedBeforePause;
  return app.ui.elapsedBeforePause + (performance.now() - app.ui.sessionStartAt);
}

function buildStateSnapshot() {
  return {
    text: app.stage.text || currentScriptText(),
    paragraphs: app.stage.paragraphs || scriptParagraphsFromEditor(),
    title: app.draft.title || '未命名文案',
    settings: { ...app.settings },
    mode: app.ui.mode,
    paused: app.ui.paused,
    completed: app.ui.completed,
    cursor: app.stage.cursor,
    total: app.stage.units.length,
    statusText: app.ui.statusText,
    latencyMs: app.ui.latencyMs,
    transcriptText: app.ui.transcriptText || '',
    stats: app.ui.finalStats,
    elapsedMs: elapsedForSnapshot(),
    active: app.ui.stage === 'run',
    ts: Date.now(),
  };
}

function broadcastState(force = false) {
  const channel = getChannel();
  if (!channel || IS_READER) return;
  if (app.ui.stage !== 'run') return;
  channel.postMessage({ type: 'state', from: 'main', state: buildStateSnapshot() });
  app.popout.lastSnapshotAt = performance.now();
}

function broadcastStateThrottled(force = false) {
  if (IS_READER || app.ui.stage !== 'run') return;
  if (force) {
    clearTimeout(app.timers.broadcast);
    app.timers.broadcast = null;
    broadcastState(true);
    return;
  }
  const now = performance.now();
  const elapsed = now - (app.popout.lastSnapshotAt || 0);
  if (elapsed >= 90) {
    broadcastState(true);
    return;
  }
  if (!app.timers.broadcast) {
    app.timers.broadcast = setTimeout(() => {
      app.timers.broadcast = null;
      broadcastState(true);
    }, Math.max(20, 90 - elapsed));
  }
}

function broadcastClosed() {
  const channel = getChannel();
  stopPopoutHeartbeat();
  if (channel && !IS_READER) channel.postMessage({ type: 'closed', from: 'main', ts: Date.now() });
  app.popout.readerConnected = false;
}

function startPopoutHeartbeat() {
  if (IS_READER) return;
  clearInterval(app.popout.heartbeat);
  app.popout.heartbeat = setInterval(() => {
    if (app.ui.stage === 'run') broadcastState(true);
  }, 1100);
}

function stopPopoutHeartbeat() {
  clearInterval(app.popout.heartbeat);
  app.popout.heartbeat = null;
}

function handleReaderCommand(command) {
  if (IS_READER) return;
  if (app.ui.stage !== 'run') return;
  if (command === 'toggle-pause') togglePause();
  else if (command === 'restart') restartCurrent();
  else if (command === 'exit') exitStage();
}

function bindMainChannel() {
  const channel = getChannel();
  if (!channel || IS_READER) return;
  channel.onmessage = (event) => {
    const msg = event.data || {};
    if (msg.from === 'reader' && msg.type === 'hello') {
      app.popout.readerConnected = true;
      startPopoutHeartbeat();
      if (app.ui.stage === 'run') broadcastState(true);
      else channel.postMessage({ type: 'idle', from: 'main' });
    } else if (msg.from === 'reader' && msg.type === 'command') {
      handleReaderCommand(msg.command);
    } else if (msg.from === 'reader' && msg.type === 'reader-closed') {
      app.popout.readerConnected = false;
    }
  };
}

function closePopoutWindows() {
  clearTimeout(app.timers.broadcast);
  app.timers.broadcast = null;
  const win = app.popout.win;
  app.popout.win = null;
  if (win && !win.closed) {
    try { win.close(); } catch (error) { /* ignore */ }
  }
  const pipWin = app.popout.pipWin;
  app.popout.pipWin = null;
  app.popout.pipIframe = null;
  if (pipWin) {
    try { pipWin.close(); } catch (error) { /* ignore */ }
  }
}

function openPopoutWindow() {
  if (IS_READER || IS_APP) return;
  if (app.popout.win && !app.popout.win.closed) {
    try { app.popout.win.focus(); } catch (error) { /* ignore */ }
    broadcastState(true);
    return;
  }
  // 先同步打开窗口，避免被浏览器当成异步弹窗拦截
  const left = Math.max(0, Math.round((window.screenX || 0) + (window.outerWidth || 1200) - 900));
  const top = Math.max(0, Math.round((window.screenY || 0) + 70));
  let win = null;
  try {
    win = window.open('/?reader=1', 'xingyuanReader', `popup=yes,width=880,height=600,left=${left},top=${top},noopener=no`);
  } catch (error) { win = null; }
  if (!win) {
    toast('浏览器拦截了弹出窗口，请允许本站弹窗后再试', 'warn', 3200);
    return;
  }
  app.popout.win = win;
  try { win.focus(); } catch (error) { /* ignore */ }

  if (app.ui.stage !== 'run') {
    if (app.ui.mode === 'voice') {
      if (app.engine.state === 'loading') {
        toast('本地引擎还在加载，请稍候再试', 'warn', 2400);
        try { win.close(); } catch (error) { /* ignore */ }
        app.popout.win = null;
        return;
      }
      if (app.engine.state !== 'ready') {
        toast('未连接本地语音服务，可先改用匀速滚动', 'err', 3200);
        try { win.close(); } catch (error) { /* ignore */ }
        app.popout.win = null;
        return;
      }
    }
    beginSession(app.ui.mode);
  } else {
    broadcastState(true);
  }
}

async function openFloatingPip() {
  if (IS_READER || IS_APP) return;
  if (app.ui.stage !== 'run') {
    toast('开始提词后，就可以把内容放进置顶悬浮小窗', 'info', 2200);
    return;
  }
  if (!('documentPictureInPicture' in window)) {
    toast('当前浏览器不支持置顶悬浮小窗，可以改用「独立窗口」', 'warn', 3200);
    return;
  }
  if (app.popout.pipWin) {
    try { app.popout.pipWin.close(); } catch (error) { /* ignore */ }
    return;
  }
  try {
    const pipWin = await documentPictureInPicture.requestWindow({ width: 460, height: 310 });
    app.popout.pipWin = pipWin;
    const doc = pipWin.document;
    doc.documentElement.lang = 'zh-CN';
    doc.title = '星愿提词 · 悬浮小窗';
    const style = doc.createElement('style');
    style.textContent = 'html,body{margin:0;padding:0;height:100%;background:#0d100f;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}';
    doc.head.appendChild(style);
    const iframe = doc.createElement('iframe');
    iframe.src = '/?reader=1&pip=1';
    iframe.title = '星愿提词悬浮小窗';
    iframe.allow = 'fullscreen';
    doc.body.appendChild(iframe);
    app.popout.pipIframe = iframe;
    pipWin.addEventListener('pagehide', () => {
      if (app.popout.pipWin === pipWin) {
        app.popout.pipWin = null;
        app.popout.pipIframe = null;
      }
      toast('悬浮小窗已关闭', 'info', 1600);
    });
    toast('悬浮小窗已打开，可拖到任意位置并保持置顶', 'ok', 2500);
  } catch (error) {
    toast(`无法打开悬浮小窗：${error?.message || '浏览器未允许'}`, 'warn', 3200);
  }
}

/* ==========================================================================
   独立窗口 / 悬浮小窗页面（?reader=1）
   ========================================================================== */
function applyReaderSettingsToDom() {
  const s = app.settings;
  const ws = $('#workspace');
  if (!ws) return;
  ws.dataset.theme = s.theme;
  ws.dataset.mark = s.markMode;
  ws.style.setProperty('--stage-font-size', `${s.fontSize}px`);
  ws.style.setProperty('--read-opacity', (s.readContrast / 100).toFixed(2));
  ws.style.setProperty('--line-pos', `${s.linePos}%`);
  ws.style.setProperty('--stage-text-custom', s.textColor || 'var(--stage-text)');
  ws.classList.toggle('is-mirror', Boolean(s.mirror));
  document.body.dataset.theme = s.theme;
}

function renderReaderComplete(state) {
  const card = $('#completeCard');
  if (!card) return;
  if (state.completed && state.stats) {
    const stats = state.stats;
    const sub = $('#completeSub');
    if (sub) {
      sub.textContent = stats.progress >= 0.985
        ? '全文已读完。下面是这一遍的用时、字数和语速。'
        : `本次读到全文的 ${Math.round(stats.progress * 100)}%。`;
    }
    $('#statTime').textContent = formatDuration(stats.elapsedMs);
    $('#statChars').textContent = String(stats.chars);
    $('#statSpeed').textContent = String(stats.speed);
    card.hidden = false;
  } else {
    card.hidden = true;
  }
}

function applyReaderState(state) {
  if (!state || typeof state !== 'object') return;
  app.reader.hasState = true;
  app.reader.lastStateAt = performance.now();
  app.reader.state = state;
  app.ui.mode = state.mode === 'scroll' ? 'scroll' : 'voice';
  app.ui.paused = Boolean(state.paused);
  app.ui.completed = Boolean(state.completed);
  app.settings = { ...app.settings, ...(state.settings || {}) };
  applyReaderSettingsToDom();
  const readerChip = $('#engineChip');
  if (readerChip) {
    readerChip.hidden = app.ui.mode === 'scroll';
    const refineOn = app.engine.data?.refine?.loaded !== false && app.settings.engineMode !== 'fast';
    readerChip.textContent = refineOn ? '双引擎 · 精准' : '流式 · 极速';
  }

  const paragraphs = Array.isArray(state.paragraphs) && state.paragraphs.length
    ? state.paragraphs
    : normalizeReadingParagraphs(state.text || '');
  const key = `${JSON.stringify(paragraphs)}\u0001${app.settings.displayMode}\u0001${app.settings.fontSize}`;
  const needRebuild = !app.stage.built || app.stage.modelKey !== key;
  if (needRebuild) {
    const model = buildReadingModel(paragraphs, app.settings);
    const track = $('#stageTrack');
    track.innerHTML = '';
    track.appendChild(model.fragment);
    app.stage.modelKey = key;
    app.stage.text = state.text || '';
    app.stage.paragraphs = paragraphs;
    app.stage.units = model.units;
    app.stage.spans = model.spans;
    app.stage.blockEls = model.blockEls;
    app.stage.blockTexts = model.blockTexts;
    app.stage.built = true;
    app.stage.cursor = clamp(state.cursor || 0, 0, model.units.length);
    app.stage.oldCursor = app.stage.cursor;
    app.stage.scrollY = 0;
    app.stage.targetY = 0;
    measureStageNow();
    app.stage.scrollY = app.stage.targetY;
    applyStageTransform();
    repaintMarks(true);
  } else {
    const next = clamp(state.cursor || 0, 0, app.stage.units.length);
    app.stage.oldCursor = app.stage.cursor;
    app.stage.cursor = next;
    repaintMarks(false);
  }
  updateStageProgress();
  updateScrollTarget(false);

  const tone = app.ui.completed ? 'is-done' : app.ui.paused ? 'is-paused' : (app.ui.mode === 'voice' ? 'is-listening' : 'is-listening');
  setStageStatus(state.statusText || (app.ui.completed ? '练习完成' : app.ui.paused ? '已暂停' : app.ui.mode === 'scroll' ? '匀速滚动中' : '正在聆听'), tone);
  app.ui.latencyMs = state.latencyMs;
  updateLatencyChip();
  if (state.transcriptText) updateTicker(state.transcriptText, state.transcriptText.length > 0 && state.statusText === '正在聆听' && false);
  else hideTicker();
  const use = $('#pauseBtn use');
  if (use) use.setAttribute('href', app.ui.paused ? '#i-play' : '#i-pause');
  const pauseLabel = $('#pauseBtnLabel');
  if (pauseLabel) pauseLabel.textContent = app.ui.completed ? '已完成' : app.ui.paused ? '继续' : '暂停';
  const pauseBtn = $('#pauseBtn');
  if (pauseBtn) pauseBtn.disabled = Boolean(app.ui.completed);
  renderReaderComplete(state);
  hideStageError();
}

function sendReaderCommand(command) {
  const channel = getChannel();
  if (!channel) return;
  try { channel.postMessage({ type: 'command', from: 'reader', command }); } catch (error) { /* ignore */ }
}

function initReaderMode() {
  document.body.classList.add('reader-mode');
  if (IS_PIP) document.body.classList.add('is-pip');
  document.title = IS_PIP ? '星愿提词 · 悬浮小窗' : '星愿提词 · 独立窗口';

  // 只留下舞台与运行控制条
  const editor = $('#editorView');
  if (editor) editor.hidden = true;
  const stage = $('#stageView');
  if (stage) stage.hidden = false;
  const dockEdit = $('#dockEdit');
  if (dockEdit) dockEdit.hidden = true;
  const dockRun = $('#dockRun');
  if (dockRun) dockRun.hidden = false;
  const workspace = $('#workspace');
  if (workspace) workspace.dataset.state = 'run';
  const panel = $('#settingsPanel');
  if (panel) panel.hidden = true;
  $('#speedQuick')?.setAttribute('hidden', '');
  const ws = $('#workspace');
  if (ws) ws.classList.remove('is-mirror');
  app.ui.stage = 'run';
  app.ui.paused = true;
  app.ui.mode = 'voice';
  setStageStatus('等待主窗口…', '');
  updateLatencyChip();
  hideTicker();

  const doneBtn = $('#doneBtn');
  if (doneBtn) {
    const labelNode = doneBtn.lastChild;
    if (labelNode && labelNode.nodeType === Node.TEXT_NODE) labelNode.textContent = '关闭';
    doneBtn.title = '关闭这个提词窗口';
  }
  if (IS_PIP) {
    // 悬浮小窗不保留底部控制条，只显示舞台
    const dock = $('#dock');
    if (dock) dock.hidden = true;
  }

  // 先让舞台循环跑起来，收到状态后平滑跟随
  startStageLoop();

  const channel = getChannel();
  if (!channel) {
    showStageError('当前浏览器不支持跨窗口同步', '请使用桌面版 Edge 或 Chrome 打开独立窗口。', { allowRetry: false, allowScroll: false });
    return;
  }
  channel.onmessage = (event) => {
    const msg = event.data || {};
    if (msg.from !== 'main') return;
    if (msg.type === 'state') {
      applyReaderState(msg.state);
    } else if (msg.type === 'closed') {
      app.reader.closed = true;
      setStageStatus('主窗口已结束提词', 'is-done');
      const card = $('#completeCard');
      if (card) card.hidden = true;
      // 主窗口通常已经关掉本窗口；若没有，保留最后画面并禁用控制
      const pauseBtnEl = $('#pauseBtn');
      if (pauseBtnEl) pauseBtnEl.disabled = true;
      const restartBtnEl = $('#restartBtn');
      if (restartBtnEl) restartBtnEl.disabled = true;
    } else if (msg.type === 'idle') {
      showStageError('主窗口还没有开始提词', '请回到主窗口，点击「开始提词」后再查看这个窗口。', { allowRetry: false, allowScroll: false });
    }
  };
  channel.postMessage({ type: 'hello', from: 'reader' });
  app.popout.readerActive = true;

  // 主窗口无响应提示
  setTimeout(() => {
    if (!app.reader.hasState && !app.reader.closed) {
      showStageError('正在等待主窗口', '独立窗口需要由主窗口的「独立窗口」按钮打开；如果主窗口已关闭，请关闭本窗口后重新开始。', { allowRetry: false, allowScroll: false });
      const retry = $('#stageRetryBtn');
      if (retry) retry.hidden = true;
      const scrollBtn = $('#stageScrollBtn');
      if (scrollBtn) scrollBtn.hidden = true;
    }
  }, 2200);

  window.addEventListener('beforeunload', () => {
    try { channel.postMessage({ type: 'reader-closed', from: 'reader' }); } catch (error) { /* ignore */ }
  });
}

/* 独立窗口里的控制按钮：把命令发回主窗口 */
function bindReaderControls() {
  const channel = getChannel();
  const send = (command) => {
    if (!channel) return;
    try { channel.postMessage({ type: 'command', from: 'reader', command }); } catch (error) { /* ignore */ }
  };
  $('#pauseBtn')?.addEventListener('click', () => send('toggle-pause'));
  $('#restartBtn')?.addEventListener('click', () => send('restart'));
  $('#doneBtn')?.addEventListener('click', () => {
    send('exit');
    setTimeout(() => { try { window.close(); } catch (error) { /* ignore */ } }, 180);
  });
  $('#completeAgainBtn')?.addEventListener('click', () => send('restart'));
  $('#completeEditBtn')?.addEventListener('click', () => {
    send('exit');
    setTimeout(() => { try { window.close(); } catch (error) { /* ignore */ } }, 180);
  });
  $('#fullscreenBtn')?.addEventListener('click', () => toggleFullscreen());
  $('#stageExitBtn')?.addEventListener('click', () => {
    send('exit');
    setTimeout(() => { try { window.close(); } catch (error) { /* ignore */ } }, 180);
  });
  $('#stageRetryBtn')?.addEventListener('click', () => send('restart'));
  $('#stageScrollBtn')?.addEventListener('click', () => send('toggle-pause'));
  window.addEventListener('resize', () => {
    if (app.stage.built) {
      measureStageNow();
      updateScrollTarget(false);
    }
  });
  document.addEventListener('fullscreenchange', () => {
    setTimeout(() => {
      if (app.stage.built) {
        measureStageNow();
        updateScrollTarget(false);
      }
    }, 80);
  });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => {
      if (app.stage.built) {
        measureStageNow();
        updateScrollTarget(false);
      }
    });
    ro.observe($('#stageViewport'));
  }
}
