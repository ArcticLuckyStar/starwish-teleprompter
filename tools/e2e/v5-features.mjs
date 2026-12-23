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
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(base + '/?app=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 8000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 30000 });
await page.waitForTimeout(400);

log('[1] 纯白默认主题 / 侧边栏去重 / 主题数量');
const shell = await page.evaluate(() => {
  const side = document.querySelector('#appSidebar');
  return {
    uiTheme: document.documentElement.dataset.uiTheme,
    sidebarTheme: side.dataset.sidebarTheme,
    sidebarBrand: Boolean(side.querySelector('.app-brand, .app-brand-en')),
    themeCards: document.querySelectorAll('#uiThemePick .sw-theme-card').length,
    sidebarCards: document.querySelectorAll('#sidebarThemePick .sw-side-card').length,
    activeTheme: document.querySelector('#uiThemePick .sw-theme-card.is-active')?.dataset.uiTheme,
    titlebar: document.querySelector('#appTitlebar')?.innerText.replace(/\s+/g, ' ').trim(),
    version: document.querySelector('.app-version')?.textContent,
  };
});
log('  shell:', JSON.stringify(shell));
assert(shell.uiTheme === 'pure', 'default software theme is pure white');
assert(shell.sidebarTheme === 'ink', 'default sidebar theme is ink');
assert(!shell.sidebarBrand, 'duplicate sidebar brand removed');
assert(shell.themeCards === 5 && shell.sidebarCards === 6, '5 software themes and 6 sidebar colors available');
assert(shell.activeTheme === 'pure', 'pure theme card active');
assert(shell.titlebar.includes('星愿提词') && shell.version.includes('V3.5 Release'), 'titlebar/version text intact');

log('[2] 侧边栏独立配色');
await page.click('#appSettingsNav');
await page.waitForTimeout(350);
const sidebarColor = async () => page.evaluate(() => {
  const el = document.querySelector('#appSidebar');
  const cs = getComputedStyle(el);
  return { theme: el.dataset.sidebarTheme, color: cs.color, image: cs.backgroundImage };
});
const ink = await sidebarColor();
await page.click('#sidebarThemePick button[data-sidebar-theme="cream"]');
await page.waitForTimeout(300);
const cream = await sidebarColor();
await page.click('#sidebarThemePick button[data-sidebar-theme="pure"]');
await page.waitForTimeout(300);
const pureSide = await sidebarColor();
log('  ink:', JSON.stringify(ink));
log('  cream:', JSON.stringify(cream));
log('  pure:', JSON.stringify(pureSide));
assert(cream.theme === 'cream' && cream.color === 'rgb(32, 35, 31)', 'cream sidebar applies dark text on light background');
assert(pureSide.theme === 'pure' && pureSide.color === 'rgb(27, 31, 27)', 'pure sidebar applies');
const keepAwake = await page.evaluate(() => ({ checked: document.querySelector('#keepAwakeToggle').checked, setting: window.__xingyuan.app.settings.keepAwake }));
log('  keep awake:', JSON.stringify(keepAwake));
assert(keepAwake.checked && keepAwake.setting === true, 'prevent sleep is enabled by default');
await page.click('#keepAwakeToggle');
await page.waitForTimeout(200);
assert(await page.evaluate(() => window.__xingyuan.app.settings.keepAwake === false), 'prevent sleep toggle can be disabled');
await page.click('#keepAwakeToggle');
await page.waitForTimeout(200);
assert(await page.evaluate(() => window.__xingyuan.app.settings.keepAwake === true), 'prevent sleep toggle restored');
const closeAction = await page.evaluate(() => ({ setting: window.__xingyuan.app.settings.closeAction, active: document.querySelector('#closeActionSeg .is-active')?.dataset.value }));
log('  close action:', JSON.stringify(closeAction));
assert(closeAction.setting === 'tray' && closeAction.active === 'tray', 'close action defaults to tray');
await page.click('#closeActionSeg button[data-value="exit"]');
await page.waitForTimeout(200);
assert(await page.evaluate(() => window.__xingyuan.app.settings.closeAction === 'exit'), 'close action can be set to exit');
await page.click('#closeActionSeg button[data-value="tray"]');
await page.waitForTimeout(200);
assert(await page.evaluate(() => window.__xingyuan.app.settings.closeAction === 'tray'), 'close action restored to tray');
assert(cream.image !== ink.image || cream.color !== ink.color, 'sidebar color actually changes independently');
await page.click('#sidebarThemePick button[data-sidebar-theme="ink"]');
await page.waitForTimeout(250);

log('[3] 软件主题五档切换');
await page.click('#uiThemePick button[data-ui-theme="warm"]');
await page.waitForTimeout(200);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'warm'), 'warm theme selectable');
await page.click('#uiThemePick button[data-ui-theme="gray"]');
await page.waitForTimeout(200);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'gray'), 'gray theme selectable');
await page.click('#uiThemePick button[data-ui-theme="dark"]');
await page.waitForTimeout(200);
assert(await page.evaluate(() => document.documentElement.dataset.uiTheme === 'dark'), 'dark theme selectable');
await page.click('#uiThemePick button[data-ui-theme="pure"]');
await page.waitForTimeout(200);
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(300);

log('[4] 特殊标记：插入、统计、保存/重载');
await page.evaluate(() => {
  const e = document.querySelector('#editor');
  e.innerHTML = '<p>第一句测试文字。</p><p>第二段继续。</p>';
  e.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.click('#editor');
await page.keyboard.press('Control+End');
await page.click('#cueInsertBtn');
await page.waitForTimeout(250);
assert(await page.locator('#cuePopover').isVisible(), 'cue popover opens');
const presetNames = await page.locator('#cuePresetList .cue-preset-text').allTextContents();
log('  presets:', presetNames);
assert(presetNames.includes('幻灯片翻页'), 'default preset 幻灯片翻页 present');
await page.screenshot({ path: path.join(outDir, 'v5-cue-popover.png') });
await page.click('#cuePresetList .cue-preset-pick');
await page.waitForTimeout(300);
const cueInfo = await page.evaluate(() => {
  const e = document.querySelector('#editor');
  const clone = e.cloneNode(true);
  clone.querySelectorAll('.cue-mark').forEach((x) => x.remove());
  const spoken = (clone.innerText || '').replace(/\s+/g, '');
  return {
    count: e.querySelectorAll('.cue-mark').length,
    label: e.querySelector('.cue-mark')?.textContent,
    parentLast: e.lastElementChild?.lastElementChild?.className,
    stats: document.querySelector('#editorStats').textContent,
    spoken,
    marks: window.__xingyuan.scriptParagraphsFromEditor().map((p) => p.tokens.map((t) => `${t.type}:${t.text}`)),
  };
});
log('  cue:', JSON.stringify(cueInfo));
assert(cueInfo.count === 1 && cueInfo.label === '幻灯片翻页', 'marker inserted with preset label');
assert(cueInfo.parentLast?.includes('cue-mark'), 'marker inserted at the editor caret');
assert(cueInfo.stats.includes(`${cueInfo.spoken.length} 字`) && cueInfo.stats.includes('1 个标记'), 'editor stats exclude marker text and count markers');
assert(cueInfo.marks.some((tokens) => tokens.some((t) => t === 'cue:幻灯片翻页')), 'structured model exposes cue token');
await page.screenshot({ path: path.join(outDir, 'v5-editor-cue.png') });
await page.click('#saveBtn');
await page.waitForTimeout(500);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 9000 });
await page.waitForTimeout(600);
const reloadCue = await page.evaluate(() => ({ count: document.querySelectorAll('#editor .cue-mark').length, label: document.querySelector('#editor .cue-mark')?.textContent, html: document.querySelector('#editor').innerHTML, stats: document.querySelector('#editorStats').textContent }));
log('  reload cue:', JSON.stringify(reloadCue));
assert(reloadCue.count === 1 && reloadCue.label === '幻灯片翻页', 'marker survives save and reload');

log('[5] 预设增删与管理');
await page.click('#cueInsertBtn');
await page.waitForTimeout(200);
await page.fill('#cuePresetInput', '看镜头');
await page.click('#cuePresetAddBtn');
await page.waitForTimeout(250);
let presets = await page.evaluate(() => window.__xingyuan.app.settings.cuePresets);
assert(presets.includes('看镜头'), 'custom preset added');
await page.locator('#cuePresetList .cue-preset-row[data-cue="看镜头"] .cue-preset-del').click();
await page.waitForTimeout(250);
presets = await page.evaluate(() => window.__xingyuan.app.settings.cuePresets);
assert(!presets.includes('看镜头'), 'custom preset deleted');
await page.click('#cueRestoreDefaultBtn');
await page.waitForTimeout(200);
presets = await page.evaluate(() => window.__xingyuan.app.settings.cuePresets);
assert(presets.length === 1 && presets[0] === '幻灯片翻页', 'default presets restored');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert(await page.locator('#cuePopover').isHidden(), 'Escape closes cue popover');

log('[6] 舞台渲染特殊标记且不参与跟读');
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 5000 });
await page.waitForTimeout(600);
const stageInfo = await page.evaluate(() => {
  const cue = document.querySelector('#stageTrack .stage-cue');
  const clone = document.querySelector('#editor').cloneNode(true);
  clone.querySelectorAll('.cue-mark').forEach((x) => x.remove());
  const spoken = (clone.innerText || '').replace(/\s+/g, '');
  const spokenUnits = window.__xingyuan.normalizeForAlign(spoken).length;
  return {
    cues: document.querySelectorAll('#stageTrack .stage-cue').length,
    cueText: cue?.textContent,
    cueBg: cue ? getComputedStyle(cue).backgroundColor : '',
    total: window.__xingyuan.getState().total,
    spokenUnits,
    stageText: document.querySelector('#stageTrack').innerText,
  };
});
log('  stage:', JSON.stringify(stageInfo));
assert(stageInfo.cues === 1 && stageInfo.cueText === '幻灯片翻页', 'stage renders highlighted cue marker');
assert(stageInfo.cueBg !== 'rgba(0, 0, 0, 0)' && stageInfo.cueBg !== 'transparent', 'cue marker has highlight background');
assert(stageInfo.total === stageInfo.spokenUnits, 'cue text excluded from alignment units');
await page.screenshot({ path: path.join(outDir, 'v5-stage-cue.png') });
await page.click('#doneBtn');
await page.waitForTimeout(300);

log('[7] 关于 Build 18');
await page.click('#appAboutNav');
await page.waitForTimeout(350);
const about = (await page.locator('#aboutDialog').innerText()).replace(/\s+/g, ' ');
assert(about.includes('Build 18'), 'About contains Build 18');
assert(about.includes('V3.5 Release'), 'About still contains V3.5 Release');
assert(about.includes('本软件消耗的 token') && about.includes('5 亿'), 'About contains token cost 5 亿');
await page.screenshot({ path: path.join(outDir, 'v5-about-build.png') });
await page.keyboard.press('Escape');

log('console issues:', errors.length ? errors.join('\n') : 'none');
if (errors.length) throw new Error('console issues found');
await browser.close();
