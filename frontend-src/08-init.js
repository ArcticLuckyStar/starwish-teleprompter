/* ==========================================================================
   07 · 事件绑定与启动
   ========================================================================== */
function initHeroWave() {
  const host = $('#heroWave');
  if (!host) return;
  const heights = [18, 34, 52, 28, 66, 84, 46, 72, 96, 58, 38, 78, 100, 64, 42, 86, 54, 30, 70, 92, 48, 62, 36, 80, 56, 24, 44, 76, 50, 32, 60, 26, 14, 28];
  const accents = new Set([6, 7, 12, 17, 21]);
  host.innerHTML = '';
  heights.forEach((h, i) => {
    const bar = document.createElement('i');
    bar.style.setProperty('--h', String(h));
    bar.style.setProperty('--dur', `${(1.9 + ((i * 7) % 11) * 0.12).toFixed(2)}s`);
    bar.style.setProperty('--delay', `${(-((i * 5) % 13) * 0.11).toFixed(2)}s`);
    if (accents.has(i)) bar.classList.add('accent');
    host.appendChild(bar);
  });
}

function updateHeaderState() {
  const header = $('#siteHeader');
  if (!header) return;
  header.classList.toggle('is-stuck', window.scrollY > 8);
}

function bumpSetting(key, delta) {
  if (key === 'speed') {
    app.settings.speed = Math.round(clamp(app.settings.speed + delta, 0.5, 4) * 10) / 10;
  } else if (key === 'fontSize') {
    app.settings.fontSize = Math.round(clamp(app.settings.fontSize + delta, 26, 96));
  }
  handleSettingChange(key);
}

function bindStageControls() {
  $('#modeVoice')?.addEventListener('click', () => setMode('voice'));
  $('#modeScroll')?.addEventListener('click', () => setMode('scroll'));

  $('#startBtn')?.addEventListener('click', () => beginSession(app.ui.mode));
  $('#saveBtn')?.addEventListener('click', () => saveCurrentToLibrary());
  $('#newBtn')?.addEventListener('click', () => newScript());
  $('#libSaveBtn')?.addEventListener('click', () => saveCurrentToLibrary());
  $('#libNewBtn')?.addEventListener('click', () => newScript());

  $('#pauseBtn')?.addEventListener('click', () => togglePause());
  $('#restartBtn')?.addEventListener('click', () => restartCurrent());
  $('#doneBtn')?.addEventListener('click', () => finishManually());

  $('#completeAgainBtn')?.addEventListener('click', () => restartCurrent());
  $('#completeEditBtn')?.addEventListener('click', () => exitStage());

  $('#stageRetryBtn')?.addEventListener('click', () => retryVoiceFromError());
  $('#stageScrollBtn')?.addEventListener('click', () => switchToScrollFromError());
  $('#stageExitBtn')?.addEventListener('click', () => exitStage());

  $('#popoutEditBtn')?.addEventListener('click', () => openPopoutWindow());
  $('#popoutRunBtn')?.addEventListener('click', () => openPopoutWindow());
  $('#pipBtn')?.addEventListener('click', () => openFloatingPip());
  $('#fullscreenBtn')?.addEventListener('click', () => toggleFullscreen());

  $('#speedMinus')?.addEventListener('click', () => bumpSetting('speed', -0.1));
  $('#speedPlus')?.addEventListener('click', () => bumpSetting('speed', 0.1));
  $('#fontMinus')?.addEventListener('click', () => bumpSetting('fontSize', -2));
  $('#fontPlus')?.addEventListener('click', () => bumpSetting('fontSize', 2));

  $('#stageViewport')?.addEventListener('click', handleStageClick);
  $('#stageViewport')?.addEventListener('wheel', handleStageWheel, { passive: false });

  $('#libSearch')?.addEventListener('input', (event) => {
    app.libraryQuery = event.target.value || '';
    renderLibrary();
  });

  $('#helpBtn')?.addEventListener('click', () => openModal($('#helpDialog')));
  $('#footerAbout')?.addEventListener('click', () => openModal($('#aboutDialog')));
  $('#appAboutNav')?.addEventListener('click', () => openModal($('#aboutDialog')));
  $('#aboutBiliLink')?.addEventListener('click', handleAboutBiliClick);
  $('#footerHelp')?.addEventListener('click', () => openModal($('#helpDialog')));
  $('#enginePill')?.addEventListener('click', openEngineDialog);
  $('#footerEngine')?.addEventListener('click', openEngineDialog);
  $('#footerClear')?.addEventListener('click', clearAllLocalData);

  document.addEventListener('fullscreenchange', handleFullscreenChange);

  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => {
      if (app.ui.stage !== 'run' || !app.stage.built) return;
      measureStageNow();
      if (app.ui.mode === 'scroll' && !app.ui.paused && !IS_READER) updateCursorFromScroll();
      updateScrollTarget(app.ui.mode !== 'scroll' ? false : false);
      if (app.ui.mode === 'scroll') app.stage.targetY = app.stage.scrollY;
    });
    const viewport = $('#stageViewport');
    if (viewport) ro.observe(viewport);
  }
  window.addEventListener('resize', () => {
    if (app.ui.stage !== 'run' || !app.stage.built) return;
    measureStageNow();
    updateScrollTarget(false);
    if (app.ui.mode === 'scroll') app.stage.targetY = app.stage.scrollY;
  });
}

function bindKeyboardShortcuts() {
  document.addEventListener('keydown', (event) => {
    const dialogOpen = anyModalOpen();
    const target = event.target;
    const typing = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key === 'Enter') {
      if (dialogOpen) return;
      event.preventDefault();
      if (app.ui.stage === 'run') restartCurrent();
      else beginSession(app.ui.mode);
      return;
    }
    if (mod && event.key.toLowerCase() === 's') {
      if (dialogOpen) return;
      event.preventDefault();
      if (app.ui.stage === 'edit') saveCurrentToLibrary();
      else { flushDraft(); toast('当前草稿已保存在本机', 'ok', 1600); }
      return;
    }
    if (dialogOpen) return;

    if (event.key === 'Escape' && !document.getElementById('cuePopover')?.hidden) {
      event.preventDefault();
      closeCuePopover();
      return;
    }

    if (!IS_APP && event.key === 'Escape' && document.body.classList.contains('show-software-settings')) {
      event.preventDefault();
      closeSoftwareSettings();
      return;
    }

    if (IS_APP && event.key === 'Escape' && document.body.classList.contains('app-fullscreen')) {
      event.preventDefault();
      setNativeFullscreenFromUi(false);
      return;
    }

    if (event.code === 'Space' && !typing && !mod && !event.altKey) {
      const active = document.activeElement;
      if (active && active.tagName === 'BUTTON') return;
      if (app.ui.stage === 'run') {
        event.preventDefault();
        togglePause();
      }
      return;
    }
    if ((event.key === 'f' || event.key === 'F') && !typing && !mod && !event.altKey) {
      if (app.ui.stage === 'run') {
        event.preventDefault();
        toggleFullscreen();
      }
    }
  });
}

function sanitizeLibraryFromStorage(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const text = normalizePlainText(item.text || '');
    const html = sanitizeRichHtml(item.html || textToHtml(text));
    if (!text.trim() && !html.trim()) return;
    out.push({
      id: String(item.id || uid('doc')),
      title: String(item.title || '未命名文案').slice(0, 60),
      html,
      text,
      history: sanitizeVersionHistory(item.history),
      createdAt: Number(item.createdAt) || Date.now(),
      updatedAt: Number(item.updatedAt) || Date.now(),
      lastProgress: clamp(Number(item.lastProgress) || 0, 0, 1),
      lastChars: Number(item.lastChars) || countChars(text),
      lastSpeed: Number(item.lastSpeed) || 0,
      lastPracticedAt: Number(item.lastPracticedAt) || 0,
    });
  });
  return out;
}

function initMainPage() {
  migrateLegacyStorage();
  bindDialogBasics();
  loadSettings();
  app.library = sanitizeLibraryFromStorage(readJSON(LS.library, []));
  app.trash = sanitizeTrashFromStorage(readJSON(LS.trash, []));

  const storedDraft = readJSON(LS.draft, null);
  if (storedDraft && typeof storedDraft === 'object' && (storedDraft.text || storedDraft.html)) {
    const storedText = normalizePlainText(storedDraft.text || '');
    const storedHtml = sanitizeRichHtml(storedDraft.html || textToHtml(storedText));
    app.draft = {
      id: storedDraft.id && app.library.some((item) => item.id === storedDraft.id) ? storedDraft.id : null,
      title: String(storedDraft.title || '未命名文案').slice(0, 60) || '未命名文案',
      html: storedHtml,
      text: storedText || normalizePlainText((() => {
        const tmp = document.createElement('div');
        tmp.innerHTML = storedHtml;
        return tmp.innerText || '';
      })()),
    };
  } else {
    app.draft = { id: null, title: SAMPLE_TITLE, html: SAMPLE_HTML, text: SAMPLE_TEXT };
  }

  initHeroWave();
  bindEditor();
  loadDraftIntoEditor();
  bindSettings();
  bindStageControls();
  bindKeyboardShortcuts();
  bindMainChannel();
  initAppShell();
  applySettings({});
  updateModeUI();

  window.addEventListener('scroll', updateHeaderState, { passive: true });
  updateHeaderState();
  navigator.mediaDevices?.addEventListener?.('devicechange', loadMicrophones);

  window.addEventListener('beforeunload', () => {
    flushDraft();
    stopVoice();
  });

  checkEngineStatus({ silent: true });

  if (IS_APP) document.body.classList.add('app-ready');

  // 供调试与自动化测试使用
  window.__xingyuan = {
    app,
    DEFAULTS,
    SENSITIVITY,
    beginSession,
    exitStage,
    togglePause,
    restartCurrent,
    completeSession,
    finishManually,
    setCursor,
    runAlignment,
    alignQueryToUnits,
    normalizeForAlign,
    buildReadingModel,
    scriptParagraphsFromEditor,
    insertCueMark,
    renderCuePresetList,
    rebuildStage,
    measureStageNow,
    updateScrollTarget,
    applySettings,
    saveCurrentToLibrary,
    renderLibrary,
    openPopoutWindow,
    openFloatingPip,
    toggleFullscreen,
    setNativeFullscreenFromUi,
    applyNativeFullscreen,
    setAppView,
    openSoftwareSettings,
    closeSoftwareSettings,
    broadcastState,
    checkEngineStatus,
    getState() {
      return {
        cursor: app.stage.cursor,
        total: app.stage.units.length,
        scrollY: app.stage.scrollY,
        targetY: app.stage.targetY,
        minY: app.stage.minY,
        maxY: app.stage.maxY,
        guideY: app.stage.guideY,
        lineH: app.stage.lineH,
        stage: app.ui.stage,
        mode: app.ui.mode,
        paused: app.ui.paused,
        completed: app.ui.completed,
        engine: app.engine.state,
        align: app.align.debug,
      };
    },
  };
}

function initReaderPage() {
  migrateLegacyStorage();
  loadSettings();
  bindReaderControls();
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  initReaderMode();
}

(async function bootstrap() {
  if (IS_READER) {
    initReaderPage();
    return;
  }
  if (IS_APP) {
    // 桌面版：先从本机应用数据文件恢复稿件库 / 草稿 / 设置，避免端口或浏览器源变化导致“脚本消失”
    await hydrateDesktopUserData();
  }
  initMainPage();
})();
