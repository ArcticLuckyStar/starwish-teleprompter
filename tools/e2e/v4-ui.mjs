import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); log('  ok -', m); };

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));

await page.goto(base + '/?app=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 8000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 25000 });
await page.waitForTimeout(400);

log('[1] 应用外壳 / 标题栏 / 图标 / 文案');
const shell = await page.evaluate(() => {
  const tb = document.querySelector('#appTitlebar').getBoundingClientRect();
  const side = document.querySelector('#appSidebar').getBoundingClientRect();
  const main = document.querySelector('main').getBoundingClientRect();
  const libUse = document.querySelector('#appSidebar [data-app-nav="library"] use')?.getAttribute('href');
  const docSymbol = Boolean(document.querySelector('symbol#i-doc'));
  return { tb: { h: tb.height, top: tb.top, display: getComputedStyle(document.querySelector('#appTitlebar')).display }, side: { top: side.top, x: side.x }, main: { top: main.top, x: main.x, h: main.height }, libUse, docSymbol, engineSub: document.querySelector('#appEngineSub').textContent, version: document.querySelector('.app-version').textContent, sw: document.documentElement.scrollWidth, vw: innerWidth };
});
log('  shell:', JSON.stringify(shell));
assert(shell.tb.display === 'flex' && shell.tb.h === 40, 'custom titlebar visible, 40px');
assert(shell.side.top === 40 && shell.main.top === 40, 'content offset below titlebar');
assert(shell.libUse === '#i-doc' && shell.docSymbol, 'library icon symbol exists and is referenced');
assert(shell.engineSub === '双引擎 · 本地化处理', 'engine card wording updated to 本地化处理');
assert(shell.version.includes('V3.5 Release'), 'version label V3.5 Release');
assert(shell.sw <= shell.vw, 'no horizontal overflow');
const navLabels = await page.locator('#appSidebar .app-nav-item span:first-of-type').allTextContents();
log('  nav:', navLabels.join(' / '));
assert(navLabels.includes('软件设置'), 'sidebar label 软件设置');
const navSettingsUse = await page.locator('#appSettingsNav use').getAttribute('href');
assert(navSettingsUse === '#i-sliders', 'settings nav has icon');
await page.screenshot({ path: path.join(outDir, 'v4-app-studio.png') });

log('[2] 侧边栏「软件设置」独立页面');
await page.click('#appSettingsNav');
await page.waitForTimeout(400);
let view = await page.evaluate(() => ({ view: document.body.dataset.appView, studio: getComputedStyle(document.querySelector('#studio')).display, sheet: getComputedStyle(document.querySelector('#softwareSheet')).display, panelHidden: document.querySelector('#settingsPanel').hidden, active: document.querySelector('#appSettingsNav').classList.contains('is-active') }));
log('  view:', JSON.stringify(view));
assert(view.view === 'settings' && view.studio === 'none' && view.sheet !== 'none' && view.panelHidden && view.active, 'software settings opens as full page');
assert(await page.locator('#uiThemePick').isVisible(), 'software theme cards visible');
assert(await page.locator('#engineModeSeg').isVisible(), 'engine mode options in software page');
assert(await page.locator('#swEngineTitle').textContent() === '本地引擎已就绪', 'software page engine status ready');
const swMeta = await page.locator('#swEngineMeta').textContent();
log('  swEngineMeta:', swMeta);
assert(swMeta.includes('sherpa-onnx') && swMeta.includes('Zipformer + SenseVoice'), 'engine meta shows model info');
await page.screenshot({ path: path.join(outDir, 'v4-sw-settings-warm.png') });
// 主题切换
await page.click('#uiThemePick button[data-ui-theme="dark"]');
await page.waitForTimeout(350);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'dark'), 'software theme dark applied');
await page.screenshot({ path: path.join(outDir, 'v4-sw-settings-dark.png') });
await page.click('#uiThemePick button[data-ui-theme="white"]');
await page.waitForTimeout(300);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'white'), 'software theme white applied');
await page.screenshot({ path: path.join(outDir, 'v4-sw-settings-white.png') });
await page.click('#uiThemePick button[data-ui-theme="warm"]');
await page.waitForTimeout(300);
// 引擎模式
await page.click('#engineModeSeg button[data-value="fast"]');
await page.waitForTimeout(250);
assert(await page.evaluate(() => window.__xingyuan.app.settings.engineMode === 'fast'), 'engine mode fast selected in software page');
assert((await page.locator('#engineModeNote').textContent()).includes('仅使用流式引擎'), 'engine note updates');
await page.click('#engineModeSeg button[data-value="accurate"]');
await page.waitForTimeout(200);
// 记住窗口
await page.click('#rememberWindowToggle');
await page.waitForTimeout(200);
assert(await page.evaluate(() => window.__xingyuan.app.settings.rememberWindow === false), 'remember window toggle updates setting');
await page.click('#rememberWindowToggle');
await page.waitForTimeout(200);
// 打开关于
await page.click('#swOpenAboutBtn');
await page.waitForTimeout(300);
assert(await page.locator('#aboutDialog').evaluate((d) => d.open), 'About opens from software settings');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
// 回到提词台
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(350);
assert(await page.evaluate(() => document.body.dataset.appView === 'studio'), 'back to studio view');

log('[3] 右上角「设置」= 提词器设置');
await page.click('#settingsToggle');
await page.waitForTimeout(400);
const panel = await page.evaluate(() => ({
  open: !document.querySelector('#settingsPanel').hidden,
  hasStageTheme: Boolean(document.querySelector('#settingsPanel #themePick')),
  hasLineHeight: Boolean(document.querySelector('#settingsPanel #lineHeightRange')),
  hasFontWeight: Boolean(document.querySelector('#settingsPanel #fontWeightSeg')),
  hasUiTheme: Boolean(document.querySelector('#settingsPanel #uiThemePick')),
  hasEngineMode: Boolean(document.querySelector('#settingsPanel #engineModeSeg')),
  hasClearData: Boolean(document.querySelector('#settingsPanel #clearDataBtn')),
  hasMic: Boolean(document.querySelector('#settingsPanel #micSelect')),
  studioActive: document.querySelector('.app-nav-item[data-app-nav="studio"]').classList.contains('is-active'),
  settingsNavActive: document.querySelector('#appSettingsNav').classList.contains('is-active'),
}));
log('  panel:', JSON.stringify(panel));
assert(panel.open && panel.hasStageTheme && panel.hasLineHeight && panel.hasFontWeight && panel.hasMic, 'prompter panel contains stage/prompt settings');
assert(!panel.hasUiTheme && !panel.hasEngineMode && !panel.hasClearData, 'prompter panel no longer contains software-level items');
assert(panel.studioActive && !panel.settingsNavActive, 'studio stays active while prompter panel open');
await page.screenshot({ path: path.join(outDir, 'v4-prompter-settings.png') });
// 新设置项
await page.locator('#lineHeightRange').evaluate((el) => { el.value = '1.8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(250);
assert(await page.evaluate(() => window.__xingyuan.app.settings.lineHeight === 1.8 && getComputedStyle(document.querySelector('#workspace')).getPropertyValue('--stage-line-height').trim() === '1.8'), 'line height setting applies');
await page.click('#fontWeightSeg button[data-value="700"]');
await page.waitForTimeout(200);
assert(await page.evaluate(() => window.__xingyuan.app.settings.fontWeight === 700 && getComputedStyle(document.querySelector('#workspace')).getPropertyValue('--stage-font-weight').trim() === '700'), 'font weight setting applies');
// 从面板跳到软件设置
await page.click('#openSoftwareSettingsLink');
await page.waitForTimeout(400);
assert(await page.evaluate(() => document.body.dataset.appView === 'settings'), 'link in prompter panel opens software settings page');
assert(await page.locator('#settingsPanel').isHidden(), 'prompter panel closes when leaving studio');

log('[4] 应用内提词舞台（含标题栏偏移）');
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(300);
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 4000 });
await page.waitForTimeout(800);
const run = await page.evaluate(() => {
  const st = document.querySelector('#stageView').getBoundingClientRect();
  const d = document.querySelector('#dockRun').getBoundingClientRect();
  const tb = document.querySelector('#appTitlebar').getBoundingClientRect();
  return { stage: { y: st.y, h: st.height }, dockBottom: d.bottom, tbBottom: tb.bottom, vh: innerHeight, cursor: window.__xingyuan.getState().cursor };
});
log('  run:', JSON.stringify(run));
assert(run.stage.y >= run.tbBottom && run.dockBottom <= run.vh, 'stage/dock fit below titlebar');
assert(run.stage.h > 560, 'stage still large');
await page.screenshot({ path: path.join(outDir, 'v4-app-stage.png') });
await page.click('#doneBtn');
await page.waitForTimeout(300);

log('[5] 网页模式软件设置浮层');
const web = await context.newPage();
const webErrors = [];
web.on('console', (m) => { if (['error', 'warning'].includes(m.type())) webErrors.push(`[${m.type()}] ${m.text()}`); });
web.on('pageerror', (e) => webErrors.push(`[pageerror] ${e.message}`));
await web.goto(base + '/', { waitUntil: 'networkidle' });
await web.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 25000 });
await web.waitForTimeout(400);
assert(await web.locator('#appTitlebar').isHidden(), 'titlebar hidden in web mode');
assert(await web.locator('#footerSettings').isVisible(), 'footer software settings button exists');
await web.click('#footerSettings');
await web.waitForTimeout(350);
assert(await web.locator('#softwareSheet').isVisible(), 'software sheet opens in web mode');
assert(await web.locator('#softwareCloseBtn').isVisible(), 'sheet close button visible');
await web.screenshot({ path: path.join(outDir, 'v4-web-settings-sheet.png') });
await web.keyboard.press('Escape');
await web.waitForTimeout(300);
assert(await web.locator('#softwareSheet').isHidden(), 'Esc closes software sheet');
await web.close();

log('\nconsole issues (app):', errors.length ? errors.join('\n') : 'none');
log('console issues (web):', webErrors.length ? webErrors.join('\n') : 'none');
await browser.close();
