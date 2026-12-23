import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); log('  ok -', m); };

const winState = () => {
  const py = `import ctypes; u=ctypes.windll.user32; h=u.FindWindowW(None,"星愿提词"); print(int(bool(h and u.IsIconic(h))))`;
  return execFileSync('python', ['-c', py], { encoding: 'utf8' }).trim() === '1';
};

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages().find((p) => p.url().includes('app=1')) || context.pages()[0];
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 15000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 30000 });
await page.waitForFunction(() => Boolean(window.pywebview?.api?.app_info), null, { timeout: 8000 });
await page.waitForTimeout(500);

log('[1] 原生壳 / 自绘标题栏 / 图标 / 文案');
const shell = await page.evaluate(() => {
  const tb = document.querySelector('#appTitlebar').getBoundingClientRect();
  const side = document.querySelector('#appSidebar').getBoundingClientRect();
  const main = document.querySelector('main').getBoundingClientRect();
  return {
    tb: { h: tb.height, top: tb.top, display: getComputedStyle(document.querySelector('#appTitlebar')).display },
    sideTop: side.top, mainTop: main.top,
    libUse: document.querySelector('#appSidebar [data-app-nav="library"] use')?.getAttribute('href'),
    docSymbol: Boolean(document.querySelector('symbol#i-doc')),
    engineSub: document.querySelector('#appEngineSub').textContent,
    version: document.querySelector('.app-version').textContent,
    brand: document.querySelector('#appTitlebar .titlebar-name').textContent,
    en: document.querySelector('#appTitlebar .titlebar-sub').textContent,
    sidebarBrand: Boolean(document.querySelector('#appSidebar .app-brand, #appSidebar .app-brand-en')),
    buttons: ['winMinBtn', 'winMaxBtn', 'winCloseBtn'].map((id) => Boolean(document.getElementById(id))),
    resizeZones: document.querySelectorAll('.win-resize').length,
  };
});
log('  shell:', JSON.stringify(shell));
assert(shell.tb.display === 'flex' && shell.tb.h === 40, 'custom titlebar visible and 40px high');
assert(shell.sideTop === 40 && shell.mainTop === 40, 'sidebar and main offset below titlebar');
assert(shell.libUse === '#i-doc' && shell.docSymbol, 'script library icon exists and is referenced');
assert(shell.engineSub === '双引擎 · 本地化处理', 'engine card wording is 本地化处理');
assert(shell.version.includes('V3.5 Release') && shell.brand === '星愿提词' && shell.en === 'STARWISH TELEPROMPTER' && !shell.sidebarBrand, 'titlebar brand / version text; sidebar duplicate removed');
assert(shell.buttons.every(Boolean) && shell.resizeZones === 8, 'three window buttons and eight resize handles present');
await page.screenshot({ path: path.join(outDir, 'final-native-studio.png') });

log('[2] 窗口按钮：最大化 / 还原 / 最小化');
const tbBg = async () => page.evaluate(() => getComputedStyle(document.querySelector('#appTitlebar')).backgroundColor);
const bgWarm = await tbBg();
await page.click('#winMaxBtn');
await page.waitForTimeout(650);
let max = await page.evaluate(async () => ({
  native: await window.pywebview.api.is_maximized(),
  cls: document.body.classList.contains('window-maximized'),
  use: document.querySelector('#winMaxBtn use')?.getAttribute('href'),
  resizeHidden: getComputedStyle(document.querySelector('.win-resize-se')).display === 'none',
  vw: innerWidth,
}));
log('  maximized:', JSON.stringify(max));
assert(max.native && max.cls && max.use === '#i-restore' && max.resizeHidden, 'maximize button maximizes window and updates state');
await page.screenshot({ path: path.join(outDir, 'final-native-maximized.png') });
await page.click('#winMaxBtn');
await page.waitForTimeout(650);
let restored = await page.evaluate(async () => ({
  native: await window.pywebview.api.is_maximized(),
  cls: document.body.classList.contains('window-maximized'),
  use: document.querySelector('#winMaxBtn use')?.getAttribute('href'),
  resizeShown: getComputedStyle(document.querySelector('.win-resize-se')).display !== 'none',
}));
log('  restored:', JSON.stringify(restored));
assert(!restored.native && !restored.cls && restored.use === '#i-maximize' && restored.resizeShown, 'second click restores window');
await page.click('#winMinBtn');
await page.waitForTimeout(650);
const icon1 = winState();
assert(icon1, 'minimize button minimizes native window');
execFileSync('python', ['-c', `import ctypes; u=ctypes.windll.user32; h=u.FindWindowW(None,"星愿提词"); u.ShowWindow(h, 9)`]);
await page.waitForTimeout(650);
const icon0 = winState();
assert(!icon0, 'window restored after minimize');

log('[3] 左侧「软件设置」独立页面');
await page.click('#appSettingsNav');
await page.waitForTimeout(450);
const view = await page.evaluate(() => ({
  view: document.body.dataset.appView,
  sheet: getComputedStyle(document.querySelector('#softwareSheet')).display,
  studio: getComputedStyle(document.querySelector('#studio')).display,
  panelHidden: document.querySelector('#settingsPanel').hidden,
  active: document.querySelector('#appSettingsNav').classList.contains('is-active'),
  themeCards: document.querySelectorAll('#uiThemePick .sw-theme-card').length,
  sidebarCards: document.querySelectorAll('#sidebarThemePick .sw-side-card').length,
  engineOptions: document.querySelectorAll('#engineModeSeg .sw-engine-option').length,
  swEngine: document.querySelector('#swEngineTitle').textContent,
  swMeta: document.querySelector('#swEngineMeta').textContent,
}));
log('  view:', JSON.stringify(view));
assert(view.view === 'settings' && view.sheet !== 'none' && view.studio === 'none' && view.panelHidden && view.active, 'software settings is a full page like script library');
assert(view.themeCards === 5 && view.sidebarCards === 6 && view.engineOptions === 2 && view.swEngine === '本地引擎已就绪' && view.swMeta.includes('Zipformer + SenseVoice'), 'software page content complete');
await page.screenshot({ path: path.join(outDir, 'final-native-sw-warm.png') });
await page.click('#uiThemePick button[data-ui-theme="white"]');
await page.waitForTimeout(350);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'white'), 'white software theme applied');
const bgWhite = await tbBg();
assert(bgWhite !== bgWarm, 'titlebar color follows software theme');
await page.screenshot({ path: path.join(outDir, 'final-native-sw-white.png') });
await page.click('#uiThemePick button[data-ui-theme="dark"]');
await page.waitForTimeout(350);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'dark'), 'dark software theme applied');
await page.screenshot({ path: path.join(outDir, 'final-native-sw-dark.png') });
await page.click('#uiThemePick button[data-ui-theme="warm"]');
await page.waitForTimeout(350);
await page.click('#engineModeSeg button[data-value="fast"]');
await page.waitForTimeout(250);
assert(await page.evaluate(() => window.__xingyuan.app.settings.engineMode === 'fast'), 'engine mode selectable from software page');
assert((await page.locator('#engineModeNote').textContent()).includes('仅使用流式引擎'), 'engine mode note updates');
await page.click('#engineModeSeg button[data-value="accurate"]');
await page.waitForTimeout(250);
assert(await page.evaluate(() => window.__xingyuan.app.settings.engineMode === 'accurate'), 'engine mode restored to accurate');
const rw = await page.evaluate(() => ({ setting: window.__xingyuan.app.settings.rememberWindow, checked: document.querySelector('#rememberWindowToggle').getAttribute('aria-checked') || document.querySelector('#rememberWindowToggle').checked }));
log('  remember window:', JSON.stringify(rw));
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(350);
assert(await page.evaluate(() => document.body.dataset.appView === 'studio'), 'return to studio view');

log('[4] 右上角「设置」= 提词器设置');
await page.click('#settingsToggle');
await page.waitForTimeout(400);
const panel = await page.evaluate(() => ({
  open: !document.querySelector('#settingsPanel').hidden,
  hasStageTheme: Boolean(document.querySelector('#settingsPanel #themePick')),
  hasLineHeight: Boolean(document.querySelector('#settingsPanel #lineHeightRange')),
  hasFontWeight: Boolean(document.querySelector('#settingsPanel #fontWeightSeg')),
  hasMic: Boolean(document.querySelector('#settingsPanel #micSelect')),
  hasUiTheme: Boolean(document.querySelector('#settingsPanel #uiThemePick')),
  hasEngineMode: Boolean(document.querySelector('#settingsPanel #engineModeSeg')),
  hasClearData: Boolean(document.querySelector('#settingsPanel #clearDataBtn')),
  studioActive: document.querySelector('.app-nav-item[data-app-nav="studio"]').classList.contains('is-active'),
}));
log('  panel:', JSON.stringify(panel));
assert(panel.open && panel.hasStageTheme && panel.hasLineHeight && panel.hasFontWeight && panel.hasMic, 'prompter panel has stage/prompt controls');
assert(!panel.hasUiTheme && !panel.hasEngineMode && !panel.hasClearData, 'prompter panel contains no software-level controls');
assert(panel.studioActive, 'studio stays active while prompter panel open');
await page.locator('#lineHeightRange').evaluate((el) => { el.value = '1.8'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(200);
await page.click('#fontWeightSeg button[data-value="700"]');
await page.waitForTimeout(200);
const applied = await page.evaluate(() => ({
  lh: window.__xingyuan.app.settings.lineHeight,
  fw: window.__xingyuan.app.settings.fontWeight,
  cssLh: getComputedStyle(document.querySelector('#workspace')).getPropertyValue('--stage-line-height').trim(),
  cssFw: getComputedStyle(document.querySelector('#workspace')).getPropertyValue('--stage-font-weight').trim(),
}));
log('  applied:', JSON.stringify(applied));
assert(applied.lh === 1.8 && applied.fw === 700 && applied.cssLh === '1.8' && applied.cssFw === '700', 'line height and font weight apply to stage');
await page.screenshot({ path: path.join(outDir, 'final-native-prompter-settings.png') });
await page.click('#resetDisplayBtn');
await page.waitForTimeout(350);
const reset = await page.evaluate(() => ({ lh: window.__xingyuan.app.settings.lineHeight, fw: window.__xingyuan.app.settings.fontWeight }));
log('  reset display:', JSON.stringify(reset));
assert(reset.lh === 1.52 && reset.fw === 500, 'reset display restores line height / weight defaults');
await page.click('#settingsClose');
await page.waitForTimeout(300);
assert(await page.locator('#settingsPanel').isHidden(), 'prompter panel closes');

log('[5] 关于界面（版本 / 头像 / 作者）');
await page.click('#appAboutNav');
await page.waitForTimeout(350);
assert(await page.locator('#aboutDialog').evaluate((d) => d.open), 'About opens');
const aboutText = (await page.locator('#aboutDialog').innerText()).replace(/\s+/g, ' ');
for (const needle of ['星愿提词', 'Starwish Teleprompter', 'V3.5 Release', 'DeepSeek V4.1 Flash 1017+1214', '北极幸运星', 'Arctic Lucky Star', 'https://space.bilibili.com/362493716']) {
  assert(aboutText.includes(needle), 'About contains: ' + needle);
}
const avatar = await page.evaluate(() => { const img = document.querySelector('#aboutDialog .author-avatar img'); return img ? { complete: img.complete, w: img.naturalWidth, h: img.naturalHeight } : null; });
log('  avatar:', JSON.stringify(avatar));
assert(avatar && avatar.complete && avatar.w === 320 && avatar.h === 320, 'author avatar loaded');
await page.screenshot({ path: path.join(outDir, 'final-native-about.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
if (errors.length) throw new Error('console issues: ' + errors.join('\n'));
await browser.close();
