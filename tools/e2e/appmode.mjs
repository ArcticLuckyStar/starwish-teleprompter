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
await page.waitForTimeout(500);

log('[1] 应用外壳初始状态');
assert(await page.evaluate(() => document.documentElement.classList.contains('app-mode')), 'app-mode class set before render');
assert(await page.locator('#appSidebar').isVisible(), 'sidebar visible');
assert(await page.locator('#siteHeader').isHidden(), 'web header hidden');
assert(await page.locator('.hero').isHidden(), 'marketing hero hidden');
assert(await page.locator('#appEngineTitle').textContent() === '本地引擎已就绪', 'sidebar engine status ready');
const layout1 = await page.evaluate(() => {
  const s = document.querySelector('#studio').getBoundingClientRect();
  const v = document.querySelector('#editorView').getBoundingClientRect();
  const d = document.querySelector('#dockEdit').getBoundingClientRect();
  return { studio: { x: s.x, y: s.y, w: s.width, h: s.height }, editor: { h: v.height }, dockBottom: d.bottom, vh: innerHeight, vw: innerWidth, sw: document.documentElement.scrollWidth };
});
log('  layout:', JSON.stringify(layout1));
assert(layout1.studio.h > 700 && layout1.studio.x >= 240, 'studio fills app area');
assert(layout1.dockBottom <= layout1.vh, 'dock inside viewport');
assert(layout1.sw <= layout1.vw, 'no horizontal overflow');
await page.screenshot({ path: path.join(outDir, 'app-studio.png') });

log('[2] 侧边栏「软件设置」独立页面');
await page.click('#appSettingsNav');
await page.waitForTimeout(450);
assert(await page.evaluate(() => document.body.dataset.appView === 'settings'), 'settings opens as full page');
assert(await page.locator('#softwareSheet').isVisible(), 'software settings page visible');
assert(await page.locator('#studio').isHidden(), 'studio hidden on settings page');
assert(await page.locator('#settingsPanel').isHidden(), 'prompter panel stays closed');
assert(await page.locator('#appSettingsNav').evaluate((el) => el.classList.contains('is-active')), 'settings nav highlighted');
const layout2 = await page.evaluate(() => {
  const p = document.querySelector('#softwareSettings').getBoundingClientRect();
  const s = document.querySelector('#softwareSheet').getBoundingClientRect();
  const side = document.querySelector('#appSidebar').getBoundingClientRect();
  return { page: { x: s.x, y: s.y, w: s.width, h: s.height, bottom: s.bottom }, card: { w: p.width, h: p.height }, sidebarRight: side.right, vh: innerHeight, vw: innerWidth, sw: document.documentElement.scrollWidth };
});
log('  layout settings:', JSON.stringify(layout2));
assert(layout2.page.x >= layout2.sidebarRight - 1 && layout2.page.bottom <= layout2.vh + 1, 'settings page fits main area');
assert(layout2.card.w > 700 && layout2.sw <= layout2.vw, 'settings card laid out, no horizontal overflow');
await page.screenshot({ path: path.join(outDir, 'app-settings.png') });
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(350);
assert(await page.locator('#softwareSheet').isHidden(), 'settings page closes on nav');
assert(await page.locator('#studio').isVisible(), 'studio visible after leaving settings');
assert(!(await page.locator('#appSettingsNav').evaluate((el) => el.classList.contains('is-active'))), 'settings nav no longer active');

log('[3] 脚本库视图');
await page.click('#saveBtn');
await page.waitForTimeout(250);
assert(await page.locator('#appLibBadge').textContent() === '1', 'library badge updates');
await page.click('.app-nav-item[data-app-nav="library"]');
await page.waitForTimeout(350);
assert(await page.locator('#studio').isHidden(), 'studio hidden in library view');
assert(await page.locator('#library').isVisible(), 'library visible');
assert(await page.locator('.app-nav-item[data-app-nav="library"]').evaluate((el) => el.classList.contains('is-active')), 'library nav active');
await page.screenshot({ path: path.join(outDir, 'app-library.png') });
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(300);
assert(await page.locator('#studio').isVisible(), 'studio visible again');

log('[4] 应用内提词舞台');
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 4000 });
await page.waitForTimeout(900);
const runInfo = await page.evaluate(() => {
  const s = window.__xingyuan.getState();
  const st = document.querySelector('#stageView').getBoundingClientRect();
  const d = document.querySelector('#dockRun').getBoundingClientRect();
  const side = document.querySelector('#appSidebar').getBoundingClientRect();
  return { cursor: s.cursor, total: s.total, stage: { x: st.x, y: st.y, w: st.width, h: st.height }, dockBottom: d.bottom, sidebarRight: side.right, vw: innerWidth, vh: innerHeight };
});
log('  run:', JSON.stringify(runInfo));
assert(runInfo.stage.h > 600, 'stage fills app height');
assert(runInfo.dockBottom <= runInfo.vh, 'run dock visible');
await page.screenshot({ path: path.join(outDir, 'app-stage.png') });
await page.keyboard.press('Space');
await page.waitForTimeout(250);
assert(await page.evaluate(() => window.__xingyuan.getState().paused), 'space pauses');
await page.keyboard.press('Space');
await page.waitForTimeout(250);
await page.click('#doneBtn');
await page.waitForTimeout(350);
assert(await page.locator('#editorView').isVisible(), 'done returns to editor');

log('[5] 帮助 / 引擎弹窗');
await page.click('#appHelpNav');
await page.waitForTimeout(250);
assert(await page.locator('#helpDialog').evaluate((d) => d.open), 'help opens');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await page.click('#appEngineBtn');
await page.waitForTimeout(250);
assert(await page.locator('#engineDialog').evaluate((d) => d.open), 'engine dialog opens');
await page.keyboard.press('Escape');

log('console issues:', errors.length ? errors.join('\n') : 'none');
await browser.close();
