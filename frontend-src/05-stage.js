/* ==========================================================================
   05 · 提词舞台、匀速滚动、语音采集与跟读会话
   ========================================================================== */
const CAPTURE_WORKLET_SRC = `
class SSCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options.processorOptions || {};
    this.target = Math.max(128, Math.round(opts.targetSamples || 1280));
    this.buffer = new Float32Array(this.target);
    this.filled = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const channel = input[0];
    const n = channel.length;
    let offset = 0;
    while (offset < n) {
      const take = Math.min(n - offset, this.target - this.filled);
      for (let i = 0; i < take; i += 1) this.buffer[this.filled + i] = channel[offset + i];
      this.filled += take;
      offset += take;
      if (this.filled >= this.target) {
        let sum = 0;
        for (let i = 0; i < this.filled; i += 1) sum += this.buffer[i] * this.buffer[i];
        const rms = Math.sqrt(sum / this.filled);
        const out = this.buffer.slice(0, this.filled);
        this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('ss-capture', SSCaptureProcessor);
`;

class LinearResampler {
  constructor(inRate, outRate) {
    this.ratio = inRate / outRate;
    this.nextOut = 0;
    this.totalIn = 0;
    this.prev = 0;
  }
  process(chunk) {
    const n = chunk.length;
    if (!n) return new Float32Array(0);
    const g0 = this.totalIn;
    const out = [];
    for (;;) {
      const idx = Math.floor(this.nextOut) - g0;
      if (idx >= n) break;
      const frac = this.nextOut - Math.floor(this.nextOut);
      const a = idx >= 0 ? chunk[idx] : this.prev;
      const b = idx + 1 >= 0 && idx + 1 < n ? chunk[idx + 1] : a;
      out.push(a + (b - a) * frac);
      this.nextOut += this.ratio;
    }
    this.totalIn += n;
    this.prev = chunk[n - 1];
    return Float32Array.from(out);
  }
}

function getWorkletUrl() {
  if (!app.voice.workletUrl) {
    const blob = new Blob([CAPTURE_WORKLET_SRC], { type: 'application/javascript' });
    app.voice.workletUrl = URL.createObjectURL(blob);
  }
  return app.voice.workletUrl;
}

/* -- 舞台文本与布局 -------------------------------------------------------- */
function currentScriptText() {
  if (IS_READER) return app.reader.state?.text || '';
  return plainTextFromEditor();
}

function currentScriptParagraphs() {
  if (IS_READER) {
    if (Array.isArray(app.reader.state?.paragraphs) && app.reader.state.paragraphs.length) {
      return app.reader.state.paragraphs;
    }
    return normalizeReadingParagraphs(app.reader.state?.text || '');
  }
  return scriptParagraphsFromEditor();
}

function stageModelKey() {
  return `${JSON.stringify(currentScriptParagraphs())}\u0001${app.settings.displayMode}\u0001${app.settings.fontSize}`;
}

function rebuildStage(options = {}) {
  const { preserveCursor = true } = options;
  const track = $('#stageTrack');
  if (!track) return false;
  const text = currentScriptText();
  if (!text.trim()) {
    track.innerHTML = '';
    app.stage.built = false;
    app.stage.units = [];
    app.stage.spans = [];
    app.stage.blockEls = [];
    app.stage.cursor = 0;
    return false;
  }
  const previous = preserveCursor ? app.stage.cursor : 0;
  const paragraphs = currentScriptParagraphs();
  const model = buildReadingModel(paragraphs, app.settings);
  track.innerHTML = '';
  track.appendChild(model.fragment);
  app.stage.modelKey = stageModelKey();
  app.stage.text = text;
  app.stage.paragraphs = paragraphs;
  app.stage.units = model.units;
  app.stage.spans = model.spans;
  app.stage.blockEls = model.blockEls;
  app.stage.blockTexts = model.blockTexts;
  app.stage.built = true;
  app.stage.cursor = clamp(preserveCursor ? previous : 0, 0, model.units.length);
  app.stage.scrollY = 0;
  app.stage.targetY = 0;
  measureStageNow();
  repaintMarks(true);
  updateStageProgress();
  updateScrollTarget(true);
  return true;
}

function rebuildStageKeepingCursor() {
  if (app.ui.stage !== 'run') return;
  const cursor = app.stage.cursor;
  const wasPaused = app.ui.completed;
  rebuildStage({ preserveCursor: true });
  app.stage.cursor = clamp(cursor, 0, app.stage.units.length);
  repaintMarks(true);
  updateStageProgress();
  updateScrollTarget(true);
  if (app.ui.mode === 'scroll') {
    app.stage.scrollY = app.stage.targetY;
    applyStageTransform();
  }
  if (wasPaused) return;
  broadcastStateThrottled(true);
}

function measureStageNow() {
  if (!app.stage.built) return;
  const viewport = $('#stageViewport');
  const track = $('#stageTrack');
  if (!viewport || !track) return;
  const rect = viewport.getBoundingClientRect();
  if (!rect.height) return;
  const linePos = clamp(app.settings.linePos, 15, 50);
  app.stage.guideY = (rect.height * linePos) / 100;
  const style = getComputedStyle(track);
  const lineH = parseFloat(style.lineHeight) || app.settings.fontSize * 1.52;
  app.stage.lineH = lineH;

  const spans = app.stage.spans;
  const units = app.stage.units;
  const trackTop = track.getBoundingClientRect().top;
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    const r = span.el.getBoundingClientRect();
    span.top = r.top - trackTop;
    span.height = r.height || lineH;
    span.mid = span.top + span.height / 2;
    // 以“行基线附近”为阅读锚点，让文字落在阅读线上方而不是被线穿过
    span.anchor = span.top + lineH * 0.78;
    if (span.u1 > span.u0) {
      for (let k = span.u0; k < span.u1; k += 1) {
        units[k].top = span.top;
        units[k].mid = span.mid;
        units[k].anchor = span.anchor;
      }
    }
  }
  const first = units[0];
  const last = units[units.length - 1];
  if (first && last) {
    const firstAnchor = first.anchor != null ? first.anchor : first.mid;
    const lastAnchor = last.anchor != null ? last.anchor : last.mid;
    const minY = app.stage.guideY - firstAnchor;
    let maxY = app.stage.guideY - lastAnchor;
    if (maxY > minY) maxY = minY;
    app.stage.minY = minY;
    app.stage.maxY = maxY;
  } else {
    app.stage.minY = 0;
    app.stage.maxY = 0;
  }
  app.stage.measureDirty = false;
}

function measureStageSoon() {
  if (app.stage.measureDirty) return;
  app.stage.measureDirty = true;
  requestAnimationFrame(() => {
    if (app.ui.stage !== 'run') return;
    measureStageNow();
    if (app.ui.mode === 'scroll' && !app.ui.paused) updateCursorFromScroll();
    updateScrollTarget(false);
  });
}

function applyStageTransform() {
  const track = $('#stageTrack');
  if (!track) return;
  track.style.transform = `translate3d(0, ${app.stage.scrollY.toFixed(2)}px, 0)`;
}

function unitForCursor(cursor) {
  const units = app.stage.units;
  if (!units.length) return null;
  const idx = clamp(cursor >= units.length ? units.length - 1 : cursor, 0, units.length - 1);
  return units[idx];
}

function updateScrollTarget(immediate = false) {
  if (!app.stage.built) return;
  const unit = unitForCursor(app.stage.cursor);
  if (!unit) return;
  const anchor = unit.anchor != null ? unit.anchor : unit.mid;
  let target = app.stage.guideY - anchor;
  const top = app.stage.minY;
  const bottom = app.stage.maxY;
  target = clamp(target, bottom, top);
  app.stage.targetY = target;
  if (immediate && app.ui.mode !== 'scroll') {
    app.stage.scrollY = target;
    applyStageTransform();
  }
}

function spanIsRead(span, cursor) {
  if (span.u1 > span.u0) return span.u1 <= cursor;
  return span.u0 > 0 && span.u0 <= cursor;
}

function repaintMarks(force = false) {
  if (!app.stage.built) return;
  const cursor = app.stage.cursor;
  const spans = app.stage.spans;
  if (force) {
    for (let i = 0; i < spans.length; i += 1) {
      const span = spans[i];
      if (span.cue) continue;
      const read = spanIsRead(span, cursor);
      if (span.read !== read) {
        span.read = read;
        span.el.classList.toggle('read', read);
      }
    }
    return;
  }
  const old = app.stage.oldCursor;
  if (old === cursor) return;
  const lo = Math.min(old, cursor);
  const hi = Math.max(old, cursor);
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    if (span.cue) continue;
    if (span.u1 > span.u0) {
      if (span.u1 <= lo || span.u0 >= hi) continue;
    } else if (span.u0 < lo - 1 || span.u0 > hi + 1) {
      continue;
    }
    const read = spanIsRead(span, cursor);
    if (span.read !== read) {
      span.read = read;
      span.el.classList.toggle('read', read);
    }
  }
}

function updateStageProgress() {
  const units = app.stage.units;
  const pct = units.length ? Math.round((app.stage.cursor / units.length) * 100) : 0;
  const chip = $('#progressChip');
  if (chip) chip.textContent = `${pct}%`;
  const bar = $('#stageProgressBar');
  if (bar) bar.style.width = `${pct}%`;
}

function setStageStatus(text, tone = '') {
  app.ui.statusText = text;
  const el = $('#statusText');
  if (el) el.textContent = text;
  const wrap = $('#hudStatus');
  if (wrap) {
    wrap.classList.remove('is-listening', 'is-paused', 'is-error', 'is-done');
    if (tone) wrap.classList.add(tone);
  }
}

function updateLatencyChip() {
  const chip = $('#latencyChip');
  if (!chip) return;
  const ms = app.ui.latencyMs;
  if (ms == null || !isFinite(ms) || app.ui.mode !== 'voice') {
    chip.hidden = true;
    return;
  }
  chip.hidden = false;
  chip.textContent = ms < 1000 ? `${(ms / 1000).toFixed(2)}s` : `${(ms / 1000).toFixed(1)}s`;
  chip.title = `从音频送出到收到识别结果约 ${Math.round(ms)} ms`;
  chip.classList.toggle('is-good', ms <= 650);
  chip.classList.toggle('is-warn', ms > 650 && ms <= 1400);
}

function updateRuntimeChips(now = performance.now()) {
  const active = app.ui.stage === 'run' && !IS_READER;
  const timer = document.querySelector('#sessionTimerChip');
  const pace = document.querySelector('#paceChip');
  const remaining = document.querySelector('#remainingChip');
  [timer, pace, remaining].forEach((el) => { if (el) el.hidden = !active; });
  if (!active) return;
  const cursor = app.stage.cursor;
  const total = app.stage.units.length;
  const elapsed = app.ui.completed || app.ui.paused
    ? app.ui.elapsedBeforePause
    : app.ui.elapsedBeforePause + (now - app.ui.sessionStartAt);
  const seconds = Math.max(0, elapsed) / 1000;
  const charsPerMinute = seconds >= 2 && cursor > 0 ? Math.round(cursor / (seconds / 60)) : 0;
  if (timer) timer.textContent = formatDuration(elapsed);
  if (pace) pace.textContent = charsPerMinute > 0 ? `${charsPerMinute} 字/分` : '-- 字/分';
  if (remaining) {
    const left = Math.max(0, total - cursor);
    const leftSeconds = charsPerMinute > 0 && left > 0 ? (left / charsPerMinute) * 60 : null;
    remaining.hidden = !active || app.ui.completed || left <= 0 || leftSeconds == null;
    remaining.textContent = leftSeconds == null ? '剩余 --' : `剩余 ~${formatDuration(leftSeconds * 1000)}`;
  }
}

function updateTicker(text, refined = false) {
  const ticker = $('#transcriptTicker');
  const label = $('#transcriptText');
  if (!ticker || !label) return;
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    ticker.hidden = true;
    app.ui.transcriptText = '';
    return;
  }
  app.ui.transcriptText = clean;
  ticker.hidden = false;
  label.textContent = clean;
  ticker.classList.remove('is-fresh');
  // 触发一次重排以重播动画
  void ticker.offsetWidth;
  ticker.classList.add('is-fresh');
  const tag = ticker.querySelector('.ticker-label');
  if (tag) tag.textContent = refined ? '精修' : '听到';
}

function hideTicker() {
  const ticker = $('#transcriptTicker');
  if (ticker) ticker.hidden = true;
  app.ui.transcriptText = '';
}

/* -- 光标与滚动 ------------------------------------------------------------ */
function setCursor(n, options = {}) {
  if (!app.stage.built) return;
  const N = app.stage.units.length;
  const next = clamp(Math.round(n), 0, N);
  const old = app.stage.cursor;
  if (next === old && !options.force) return;
  app.stage.oldCursor = old;
  app.stage.cursor = next;
  repaintMarks(!options.force);
  updateStageProgress();
  if (app.ui.mode === 'voice' && options.autoScroll !== false) updateScrollTarget(false);
  if (options.source === 'user') {
    const u = unitForCursor(next);
    const anchor = u ? (u.anchor != null ? u.anchor : u.mid) : 0;
    app.stage.targetY = clamp(app.stage.guideY - anchor, app.stage.maxY, app.stage.minY);
    if (app.ui.mode === 'scroll' || options.jump) {
      app.stage.scrollY = app.stage.targetY;
      applyStageTransform();
    }
  }
  if (app.ui.completed) return;
  if (next >= Math.max(0, N - 1) && N >= 4 && options.source !== 'user') {
    scheduleComplete();
  } else {
    clearTimeout(app.timers.complete);
    app.timers.complete = null;
  }
  if (app.ui.stage === 'run') broadcastStateThrottled();
}

function scheduleComplete() {
  if (app.ui.completed) return;
  clearTimeout(app.timers.complete);
  app.timers.complete = setTimeout(() => {
    app.timers.complete = null;
    if (app.ui.stage !== 'run' || app.ui.completed) return;
    if (app.stage.cursor >= Math.max(0, app.stage.units.length - 1)) completeSession();
  }, 760);
}

function updateCursorFromScroll() {
  const units = app.stage.units;
  if (!units.length) return;
  // 一行大约越过阅读线 0.58 个行高后，才把整行记为已读，避免刚起步就整行变灰
  const threshold = app.stage.guideY - app.stage.scrollY + 2 - app.stage.lineH * 0.58;
  const anchorOf = (u) => (u.anchor != null ? u.anchor : u.mid);
  let cursor = app.stage.cursor;
  while (cursor < units.length && anchorOf(units[cursor]) <= threshold) cursor += 1;
  while (cursor > 0 && anchorOf(units[cursor - 1]) > threshold) cursor -= 1;
  if (cursor !== app.stage.cursor) setCursor(cursor, { source: 'scroll', autoScroll: false });
}

function startUniformScroll() {
  if (!app.stage.built) return;
  app.ui.paused = false;
  updatePauseUI();
  hideStageError();
  hideTicker();
  app.ui.latencyMs = null;
  updateLatencyChip();
  updateScrollTarget(true);
  app.stage.scrollY = clamp(app.stage.targetY, app.stage.maxY, app.stage.minY);
  applyStageTransform();
  setStageStatus('匀速滚动中', 'is-listening');
  $('#levelMeter')?.classList.add('is-idle');
  setMicMeter(0);
  startStageLoop();
  broadcastState(true);
}

function stageSpeedPxPerSecond() {
  return 16 * app.settings.speed * (app.settings.fontSize / 38);
}

function startStageLoop() {
  if (app.stage.raf) cancelAnimationFrame(app.stage.raf);
  app.stage.lastFrameAt = performance.now();
  app.stage.raf = requestAnimationFrame(stageLoop);
}

function stageLoop(now) {
  if (app.ui.stage !== 'run') {
    app.stage.raf = 0;
    return;
  }
  const dt = Math.min(0.06, Math.max(0.001, (now - (app.stage.lastFrameAt || now)) / 1000));
  app.stage.lastFrameAt = now;
  if (now - (app.ui.lastRuntimeChipAt || 0) > 500) {
    app.ui.lastRuntimeChipAt = now;
    updateRuntimeChips(now);
  }

  if (IS_READER) {
    // 独立窗口只跟随主窗口同步来的光标，自己不做匀速计时
    const k = 1 - Math.exp(-dt * 7);
    if (Math.abs(app.stage.targetY - app.stage.scrollY) > 0.15) {
      app.stage.scrollY += (app.stage.targetY - app.stage.scrollY) * k;
      applyStageTransform();
    }
    app.stage.raf = requestAnimationFrame(stageLoop);
    return;
  }

  if (app.ui.completed) {
    app.stage.raf = 0;
    return;
  }

  if (app.ui.mode === 'scroll') {
    if (!app.ui.paused) {
      const speed = stageSpeedPxPerSecond();
      app.stage.scrollY -= speed * dt;
      if (app.stage.scrollY <= app.stage.maxY) {
        app.stage.scrollY = app.stage.maxY;
        applyStageTransform();
        updateCursorFromScroll();
        if (app.stage.cursor < app.stage.units.length) setCursor(app.stage.units.length, { source: 'scroll', autoScroll: false });
        completeSession();
        return;
      }
      applyStageTransform();
      updateCursorFromScroll();
    }
  } else {
    // 语音跟随：平滑靠近当前阅读位置
    const k = 1 - Math.exp(-dt * 6.5);
    const diff = app.stage.targetY - app.stage.scrollY;
    if (Math.abs(diff) > 0.15) {
      app.stage.scrollY += diff * k;
      applyStageTransform();
    }
  }
  app.stage.raf = requestAnimationFrame(stageLoop);
}

/* -- 错误与完成面板 -------------------------------------------------------- */
function showStageError(title, message, options = {}) {
  const { allowScroll = true, allowRetry = true } = options;
  const box = $('#stageError');
  if (!box) return;
  $('#stageErrorTitle').textContent = title;
  $('#stageErrorText').textContent = message;
  $('#stageRetryBtn').hidden = !allowRetry;
  $('#stageScrollBtn').hidden = !allowScroll;
  box.hidden = false;
  app.ui.paused = true;
  updatePauseUI();
  setStageStatus('语音跟随已中断', 'is-error');
  setMicMeter(0);
}

function hideStageError() {
  const box = $('#stageError');
  if (box) box.hidden = true;
}

async function retryVoiceFromError() {
  if (app.ui.stage !== 'run') return;
  hideStageError();
  app.ui.paused = false;
  app.ui.completed = false;
  updatePauseUI();
  if (app.ui.mode !== 'voice') {
    app.ui.mode = 'voice';
    updateModeUI();
  }
  startStageLoop();
  await startVoiceWrapped();
}

function switchToScrollFromError() {
  if (app.ui.stage !== 'run') return;
  stopVoice();
  hideStageError();
  app.ui.mode = 'scroll';
  app.ui.paused = false;
  app.ui.completed = false;
  updateModeUI();
  startUniformScroll();
}

function computeSessionStats() {
  const N = app.stage.units.length;
  const cursor = Math.min(app.stage.cursor, N);
  const elapsedMs = app.ui.completed || app.ui.paused
    ? app.ui.elapsedBeforePause
    : app.ui.elapsedBeforePause + (performance.now() - app.ui.sessionStartAt);
  const safeElapsed = Math.max(1, elapsedMs);
  const speed = Math.round(cursor / (safeElapsed / 60000));
  return {
    elapsedMs: safeElapsed,
    chars: cursor,
    totalChars: N,
    progress: N ? cursor / N : 0,
    speed,
  };
}

function completeSession() {
  if (app.ui.stage !== 'run' || app.ui.completed) return;
  clearTimeout(app.timers.complete);
  app.timers.complete = null;
  const elapsedMs = app.ui.elapsedBeforePause + (performance.now() - app.ui.sessionStartAt);
  app.ui.elapsedBeforePause = elapsedMs;
  app.ui.completed = true;
  app.ui.paused = true;
  const stats = computeSessionStats();
  app.ui.finalStats = stats;
  stopVoice();
  cancelAnimationFrame(app.stage.raf);
  app.stage.raf = 0;
  setStageStatus('练习完成', 'is-done');
  setMicMeter(0);
  updatePauseUI();
  updateRuntimeChips();
  updateLatencyChip();
  if (stats.progress >= 0.985) {
    $('#completeSub').textContent = '全文已读完。下面是这一遍的用时、字数和语速。';
  } else {
    $('#completeSub').textContent = `本次读到全文的 ${Math.round(stats.progress * 100)}%。下面是这一遍的用时、字数和语速。`;
  }
  $('#statTime').textContent = formatDuration(stats.elapsedMs);
  $('#statChars').textContent = String(stats.chars);
  $('#statSpeed').textContent = String(stats.speed);
  const card = $('#completeCard');
  if (card) card.hidden = false;
  recordSessionToLibrary(stats);
  broadcastState(true);
}

function finishManually() {
  if (app.ui.stage !== 'run') return;
  if (app.stage.cursor > 0 && !app.ui.completed) {
    const stats = computeSessionStats();
    recordSessionToLibrary(stats);
  }
  exitStage();
  toast('已结束本次提词', 'ok', 1800);
}

/* -- 语音采集与 WebSocket -------------------------------------------------- */
function cleanupCaptureLocal(parts) {
  try { parts.source?.disconnect(); } catch (error) { /* ignore */ }
  try { parts.worklet?.disconnect(); } catch (error) { /* ignore */ }
  try { parts.sink?.disconnect(); } catch (error) { /* ignore */ }
  try { if (parts.ctx && parts.ctx.state !== 'closed') parts.ctx.close(); } catch (error) { /* ignore */ }
  try { parts.stream?.getTracks().forEach((track) => track.stop()); } catch (error) { /* ignore */ }
}

function stopVoice() {
  const v = app.voice;
  v.gen = (v.gen || 0) + 1;
  v.stopReason = 'manual';
  v.active = false;
  v.sending = false;
  v.wsReady = false;
  v.playerStarted = false;
  try { if (v.workletNode) v.workletNode.port.onmessage = null; } catch (error) { /* ignore */ }
  try { v.sourceNode?.disconnect(); } catch (error) { /* ignore */ }
  try { v.workletNode?.disconnect(); } catch (error) { /* ignore */ }
  try { v.sinkNode?.disconnect(); } catch (error) { /* ignore */ }
  try { if (v.audioCtx && v.audioCtx.state !== 'closed') v.audioCtx.close(); } catch (error) { /* ignore */ }
  try { v.mediaStream?.getTracks().forEach((track) => track.stop()); } catch (error) { /* ignore */ }
  const ws = v.ws;
  v.ws = null;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    try { ws.close(); } catch (error) { /* ignore */ }
  }
  v.mediaStream = null;
  v.audioCtx = null;
  v.sourceNode = null;
  v.workletNode = null;
  v.sinkNode = null;
  v.resampler = null;
  v.lastSendAt = 0;
  setMicMeter(0);
}

function handleVoiceFailure(title, message, options = {}) {
  if (app.ui.stage !== 'run') return;
  stopVoice();
  showStageError(title, message, options);
}

function handleVoiceSocketMessage(data) {
  if (!data || typeof data !== 'object') return;
  switch (data.type) {
    case 'ready': {
      app.voice.wsReady = true;
      if (app.ui.stage === 'run' && !app.ui.paused) {
        setStageStatus('正在聆听', 'is-listening');
      }
      try { app.voice.ws?.send(JSON.stringify({ type: 'config', mode: app.settings.engineMode })); } catch (error) { /* ignore */ }
      break;
    }
    case 'partial':
      if (app.ui.stage === 'run') onAsrPartial(data);
      break;
    case 'final':
      if (app.ui.stage === 'run') onAsrFinal(data);
      break;
    case 'error':
      handleVoiceFailure('本地语音引擎暂时不可用', data.message || '引擎返回了错误，请重试语音或改用匀速滚动。');
      break;
    case 'replaced':
      handleVoiceFailure('语音会话被另一个窗口接管', data.message || '另一个提词窗口开始了新的语音跟随，本窗口可重试或使用匀速滚动。');
      break;
    default:
      break;
  }
}

async function startVoiceWrapped() {
  if (app.ui.stage !== 'run' || app.ui.mode !== 'voice') return;
  stopVoice();
  const gen = (app.voice.gen = (app.voice.gen || 0) + 1);
  app.voice.stopReason = null;
  app.ui.paused = false;
  app.ui.latencyMs = null;
  updatePauseUI();
  hideStageError();
  hideTicker();
  updateLatencyChip();
  setStageStatus('正在请求麦克风…', '');
  $('#levelMeter')?.classList.add('is-idle');

  let stream = null;
  let ctx = null;
  let source = null;
  let worklet = null;
  let sink = null;
  let ws = null;

  const stale = () => gen !== app.voice.gen || app.ui.stage !== 'run' || app.ui.mode !== 'voice';
  const abandon = () => cleanupCaptureLocal({ source, worklet, sink, ctx, stream });

  try {
    stream = await requestUserAudio(app.settings.micId);
    if (stale()) { abandon(); return; }
    loadMicrophones();

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('当前浏览器不支持 Web Audio，无法采集麦克风。');
    ctx = new AudioCtx({ latencyHint: 'interactive' });
    if (!ctx.audioWorklet) throw new Error('当前浏览器不支持 AudioWorklet，请使用桌面版 Edge 或 Chrome。');
    await ctx.audioWorklet.addModule(getWorkletUrl());
    if (stale()) { abandon(); return; }
    if (ctx.state === 'suspended') await ctx.resume();
    if (stale()) { abandon(); return; }

    source = ctx.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(ctx, 'ss-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions: { targetSamples: Math.max(256, Math.round(ctx.sampleRate * 0.08)) },
    });
    sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(worklet);
    worklet.connect(sink);
    sink.connect(ctx.destination);

    const resampler = ctx.sampleRate === 16000 ? null : new LinearResampler(ctx.sampleRate, 16000);
    setStageStatus('正在连接本地引擎…', '');

    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/asr?mode=${encodeURIComponent(app.settings.engineMode)}`);
    ws.binaryType = 'arraybuffer';
    const myWs = ws;

    Object.assign(app.voice, {
      active: true,
      ws: myWs,
      wsReady: false,
      mediaStream: stream,
      audioCtx: ctx,
      sourceNode: source,
      workletNode: worklet,
      sinkNode: sink,
      resampler,
      sending: !app.ui.paused,
      lastSendAt: 0,
      levelSmooth: 0,
      stopReason: null,
    });

    worklet.port.onmessage = (event) => {
      if (app.voice.ws !== myWs || !app.voice.active) return;
      const { pcm, rms } = event.data || {};
      if (!pcm) return;
      const level = clamp((Math.sqrt(Math.max(0, rms || 0)) - 0.006) * 8, 0, 1);
      app.voice.levelSmooth = app.voice.levelSmooth * 0.55 + level * 0.45;
      setMicMeter(app.voice.levelSmooth);
      if (!app.voice.sending || app.ui.paused) return;
      const raw = new Float32Array(pcm);
      const out = resampler ? resampler.process(raw) : raw;
      if (!out.length) return;
      if (myWs.readyState === WebSocket.OPEN && myWs.bufferedAmount < 768 * 1024) {
        try {
          myWs.send(out.buffer);
          app.voice.lastSendAt = performance.now();
        } catch (error) { /* ignore */ }
      }
    };

    myWs.onopen = () => {
      if (app.voice.ws !== myWs) return;
      try { myWs.send(JSON.stringify({ type: 'config', mode: app.settings.engineMode })); } catch (error) { /* ignore */ }
    };
    myWs.onmessage = (event) => {
      if (app.voice.ws !== myWs) return;
      let data;
      try { data = JSON.parse(event.data); } catch (error) { return; }
      handleVoiceSocketMessage(data);
    };
    myWs.onclose = () => {
      if (app.voice.ws !== myWs) return;
      if (app.voice.active && app.voice.stopReason !== 'manual') {
        handleVoiceFailure('与本地语音服务的连接中断了', '请确认启动窗口仍在运行，然后重试语音；也可以切换到匀速滚动继续练习。');
      }
    };
    myWs.onerror = () => { /* onclose 接手 */ };
  } catch (error) {
    if (gen === app.voice.gen) {
      abandon();
      stopVoice();
      const name = error?.name || '';
      const isMic = ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'SecurityError', 'DevicesNotFoundError', 'TrackStartError', 'AbortError'].includes(name);
      if (isMic) {
        handleVoiceFailure('麦克风没有开启', micErrorMessage(error));
      } else {
        handleVoiceFailure('本地语音引擎连接失败', error?.message || '无法启动本地语音识别，请重试或改用匀速滚动。');
      }
    } else {
      abandon();
    }
  }
}

/* -- 会话生命周期 ---------------------------------------------------------- */
function updatePauseUI() {
  const paused = Boolean(app.ui.paused || app.ui.completed);
  const use = $('#pauseBtn use');
  if (use) use.setAttribute('href', paused ? '#i-play' : '#i-pause');
  const label = $('#pauseBtnLabel');
  if (label) label.textContent = paused ? (app.ui.completed ? '已完成' : '继续') : '暂停';
  const btn = $('#pauseBtn');
  if (btn) btn.disabled = Boolean(app.ui.completed);
}

function togglePause() {
  if (app.ui.stage !== 'run' || app.ui.completed) return;
  if (!$('#stageError')?.hidden) return;
  app.ui.paused = !app.ui.paused;
  if (app.ui.paused) {
    app.ui.elapsedBeforePause += performance.now() - app.ui.sessionStartAt;
    if (app.voice.active) {
      app.voice.sending = false;
      if (app.voice.audioCtx?.state === 'running') app.voice.audioCtx.suspend().catch(() => {});
    }
    setMicMeter(0);
    setStageStatus('已暂停', 'is-paused');
    $('#levelMeter')?.classList.add('is-idle');
  } else {
    app.ui.sessionStartAt = performance.now();
    if (app.ui.mode === 'voice') {
      if (app.voice.active) {
        app.voice.sending = true;
        app.voice.audioCtx?.resume().catch(() => {});
        setStageStatus('正在聆听', 'is-listening');
      } else {
        startVoiceWrapped();
      }
    } else {
      setStageStatus('匀速滚动中', 'is-listening');
    }
  }
  updatePauseUI();
  updateRuntimeChips();
  broadcastState(true);
}

function beginSession(mode) {
  if (app.ui.starting) return;
  closeCuePopover();
  const text = plainTextFromEditor();
  if (!text.trim()) {
    toast('稿台还是空的，先输入要念的稿子', 'warn');
    $('#editor')?.focus();
    return;
  }
  if (mode === 'voice') {
    if (app.engine.state === 'loading') {
      toast('本地引擎还在加载，请稍等一两秒再开始', 'warn', 2600);
      return;
    }
    if (app.engine.state !== 'ready') {
      const banner = $('#serviceBanner');
      if (banner && !banner.hidden) banner.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
      toast(app.engine.state === 'offline' ? '未连接本地语音服务，请先运行启动脚本；也可改用匀速滚动' : '本地语音引擎不可用，请查看引擎详情', 'err', 3600);
      return;
    }
  }
  if (app.ui.stage === 'run') return;
  stopMicTest();
  flushDraft();
  app.ui.starting = true;
  clearTimeout(app.timers.complete);
  app.ui.stage = 'run';
  app.ui.mode = mode === 'scroll' ? 'scroll' : 'voice';
  app.ui.paused = false;
  app.ui.completed = false;
  app.ui.finalStats = null;
  app.ui.sessionStartAt = performance.now();
  app.ui.elapsedBeforePause = 0;
  app.ui.latencyMs = null;
  app.ui.transcriptText = '';
  resetAlignment();
  hideStageError();
  hideTicker();
  const card = $('#completeCard');
  if (card) card.hidden = true;
  const latency = $('#latencyChip');
  if (latency) latency.hidden = true;
  $('#editorView').hidden = true;
  $('#stageView').hidden = false;
  $('#dockEdit').hidden = true;
  $('#dockRun').hidden = false;
  const workspace = $('#workspace');
  workspace.dataset.state = 'run';
  updatePauseUI();
  updateModeUI();
  rebuildStage({ preserveCursor: false });
  app.ui.starting = false;
  // 把整个提词舞台滚进视野，避免页面向下滚动后看不到顶部状态与阅读线
  if (!IS_READER && !IS_APP) {
    requestAnimationFrame(() => {
      $('#studio')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    });
  }
  startStageLoop();
  updateRuntimeChips();
  if (app.ui.mode === 'voice') {
    setStageStatus('正在开启麦克风…', '');
    startVoiceWrapped();
  } else {
    startUniformScroll();
  }
  broadcastState(true);
}

function restartCurrent() {
  if (app.ui.stage !== 'run') return;
  clearTimeout(app.timers.complete);
  app.timers.complete = null;
  hideStageError();
  const card = $('#completeCard');
  if (card) card.hidden = true;
  app.ui.completed = false;
  app.ui.paused = false;
  app.ui.finalStats = null;
  app.ui.latencyMs = null;
  app.ui.elapsedBeforePause = 0;
  app.ui.sessionStartAt = performance.now();
  app.stage.cursor = 0;
  app.stage.oldCursor = 0;
  resetAlignment();
  updatePauseUI();
  updateLatencyChip();
  hideTicker();
  repaintMarks(true);
  updateStageProgress();
  updateScrollTarget(true);
  app.stage.scrollY = clamp(app.stage.targetY, app.stage.maxY, app.stage.minY);
  applyStageTransform();
  if (app.ui.mode === 'voice') {
    if (app.voice.active && app.voice.ws && app.voice.ws.readyState === WebSocket.OPEN) {
      try { app.voice.ws.send(JSON.stringify({ type: 'reset' })); } catch (error) { /* ignore */ }
      app.voice.sending = true;
      app.voice.audioCtx?.resume().catch(() => {});
      setStageStatus('正在聆听', 'is-listening');
    } else {
      startVoiceWrapped();
    }
  } else {
    startUniformScroll();
  }
  startStageLoop();
  broadcastState(true);
}

function exitStage(options = {}) {
  if (app.ui.stage !== 'run') return;
  clearTimeout(app.timers.complete);
  app.timers.complete = null;
  cancelAnimationFrame(app.stage.raf);
  app.stage.raf = 0;
  stopVoice();
  if (IS_APP && document.body.classList.contains('app-fullscreen')) {
    setNativeFullscreenFromUi(false);
  }
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  app.ui.stage = 'edit';
  app.ui.paused = false;
  app.ui.completed = false;
  app.ui.mode = app.settings.mode;
  app.ui.latencyMs = null;
  hideStageError();
  hideTicker();
  const card = $('#completeCard');
  if (card) card.hidden = true;
  $('#editorView').hidden = false;
  $('#stageView').hidden = true;
  $('#dockEdit').hidden = false;
  $('#dockRun').hidden = true;
  const workspace = $('#workspace');
  workspace.dataset.state = 'edit';
  updateModeUI();
  updatePauseUI();
  setMicMeter(0);
  closePopoutWindows();
  broadcastClosed();
  updateRuntimeChips();
  updateScrollTarget(false);
}

/* -- 舞台点击定位与滚轮 ---------------------------------------------------- */
function handleStageClick(event) {
  if (app.ui.stage !== 'run' || app.ui.completed) return;
  if (!$('#stageError')?.hidden || !$('#completeCard')?.hidden) return;
  const spanEl = event.target.closest('.tk');
  if (!spanEl) return;
  const span = spanEl.__ssSpan;
  if (!span) return;
  const N = app.stage.units.length;
  const target = clamp(Math.min(span.u0, Math.max(0, N - 1)), 0, N);
  clearTimeout(app.timers.complete);
  app.timers.complete = null;
  setCursor(target, { source: 'user', force: true, fromClick: true, jump: true });
  app.stage.scrollY = app.stage.targetY;
  applyStageTransform();
  resetAlignment();
  if (app.ui.mode === 'voice' && app.voice.ws && app.voice.ws.readyState === WebSocket.OPEN) {
    try { app.voice.ws.send(JSON.stringify({ type: 'reset' })); } catch (error) { /* ignore */ }
  }
  broadcastState(true);
}

function handleStageWheel(event) {
  if (app.ui.stage !== 'run' || app.ui.mode !== 'scroll' || app.ui.completed) return;
  if (event.target.closest('.complete-inner')) return;
  event.preventDefault();
  if (!app.ui.paused && $('#stageError')?.hidden) {
    // 手动滚动时先暂停，避免和自动滚动打架
    togglePause();
  }
  if (!$('#stageError')?.hidden) return;
  const delta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
  app.stage.scrollY = clamp(app.stage.scrollY - delta * 0.9, app.stage.maxY, app.stage.minY);
  applyStageTransform();
  updateCursorFromScroll();
  app.stage.targetY = app.stage.scrollY;
  broadcastStateThrottled(true);
}

/* -- 全屏（网页模式用 DOM 全屏；桌面模式用原生窗口全屏） ------------------ */
function applyNativeFullscreen(active) {
  if (!IS_APP) return;
  const on = Boolean(active);
  document.body.classList.toggle('app-fullscreen', on);
  const btn = $('#fullscreenBtn');
  if (btn) {
    btn.title = on ? '退出全屏 (Esc)' : '全屏提词 (F)';
    btn.setAttribute('aria-label', on ? '退出全屏' : '全屏提词');
  }
  setTimeout(() => {
    if (app.ui.stage === 'run' && app.stage.built) {
      measureStageNow();
      if (app.ui.mode === 'scroll') {
        app.stage.targetY = app.stage.scrollY;
        updateCursorFromScroll();
      } else {
        updateScrollTarget(true);
      }
    }
  }, 140);
}

async function setNativeFullscreenFromUi(active) {
  const want = Boolean(active);
  const api = window.pywebview && window.pywebview.api;
  applyNativeFullscreen(want);
  if (api && typeof api.set_fullscreen === 'function') {
    try {
      const state = await api.set_fullscreen(want);
      applyNativeFullscreen(Boolean(state));
      return Boolean(state);
    } catch (error) {
      applyNativeFullscreen(!want);
      toast('切换全屏失败：' + (error && error.message ? error.message : '窗口未响应'), 'warn', 2400);
      return !want;
    }
  }
  return want;
}

async function toggleFullscreen() {
  const workspace = $('#workspace');
  if (!workspace) return;
  if (IS_APP) {
    const api = window.pywebview && window.pywebview.api;
    if (!api || typeof api.set_fullscreen !== 'function') {
      toast('桌面窗口正在初始化，请稍后再试', 'warn', 1800);
      return;
    }
    await setNativeFullscreenFromUi(!document.body.classList.contains('app-fullscreen'));
    return;
  }
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      if (app.ui.settingsOpen) setSettingsOpen(false);
      await workspace.requestFullscreen();
    }
  } catch (error) {
    toast('当前浏览器没有允许全屏，可尝试按 F11', 'warn', 2600);
  }
}

function handleFullscreenChange() {
  const active = Boolean(document.fullscreenElement);
  const btn = $('#fullscreenBtn');
  if (btn) {
    btn.title = active ? '退出全屏 (Esc)' : '全屏提词 (F)';
    btn.setAttribute('aria-label', active ? '退出全屏' : '全屏提词');
  }
  if (app.ui.stage === 'run') {
    setTimeout(() => {
      measureStageNow();
      updateScrollTarget(app.ui.mode !== 'scroll');
      if (app.ui.mode === 'scroll') app.stage.targetY = app.stage.scrollY;
    }, 80);
  }
}
