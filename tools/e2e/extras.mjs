import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT FAILED: ' + msg); log('  ok -', msg); };

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
const attach = (p, name) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${name}:${m.type()}] ${m.text()}`); });
  p.on('pageerror', (e) => errors.push(`[${name}:pageerror] ${e.message}\n${e.stack}`));
};
attach(page, 'main');
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });

log('\n[1] 帮助与引擎弹窗');
await page.click('#helpBtn');
await page.waitForTimeout(200);
assert(await page.locator('#helpDialog').evaluate((d) => d.open), 'help dialog opens');
await page.screenshot({ path: path.join(outDir, 'help-dialog.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert(!(await page.locator('#helpDialog').evaluate((d) => d.open)), 'Escape closes help dialog');
await page.click('#enginePill');
await page.waitForTimeout(200);
assert(await page.locator('#engineDialog').evaluate((d) => d.open), 'engine dialog opens');
await page.screenshot({ path: path.join(outDir, 'engine-dialog.png') });
await page.keyboard.press('Escape');

log('\n[2] 独立窗口同步');
await page.evaluate(() => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = '<p>第一句话用于测试独立窗口同步。第二句话用来观察进度是否一起推进。第三句话检查控制按钮能否回传命令。</p>';
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#scriptTitle').value = '独立窗口同步测试';
  document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true }));
});
await page.click('#modeScroll');
const popupPromise = context.waitForEvent('page');
await page.click('#popoutEditBtn');
const popup = await popupPromise;
attach(popup, 'reader');
await popup.waitForLoadState('domcontentloaded');
await popup.waitForTimeout(900);
assert((await popup.evaluate(() => document.body.classList.contains('reader-mode'))), 'reader mode class applied');
assert(await popup.locator('#stageView').isVisible(), 'reader stage visible');
assert(await popup.locator('#siteHeader').isHidden(), 'reader hides main header');
const mainState1 = await page.evaluate(() => window.__xingyuan.getState());
const readerText1 = await popup.locator('#statusText').textContent();
log('  main state:', mainState1.cursor, mainState1.completed, 'reader status:', readerText1);
await popup.waitForTimeout(1800);
const mainState2 = await page.evaluate(() => window.__xingyuan.getState());
const readerCursorEl = await popup.evaluate(() => {
  const spans = Array.from(document.querySelectorAll('#stageTrack .tk.read'));
  return spans.length;
});
log('  main cursor after wait:', mainState2.cursor, 'reader read spans:', readerCursorEl);
assert(mainState2.cursor > 0, 'main progresses in popout session');
assert(readerCursorEl > 0, 'reader mirrors read marks');
await popup.screenshot({ path: path.join(outDir, 'reader-popup.png') });
// 在独立窗口点暂停，检查主窗口状态
await popup.click('#pauseBtn');
await popup.waitForTimeout(300);
assert((await page.evaluate(() => window.__xingyuan.getState().paused)) === true, 'reader pause command reaches main');
assert((await popup.locator('#pauseBtnLabel').textContent()) === '继续', 'reader pause label updates');
// 恢复
await popup.click('#pauseBtn');
await popup.waitForTimeout(300);
assert((await page.evaluate(() => window.__xingyuan.getState().paused)) === false, 'reader resume command reaches main');
// 独立窗口点关闭
await popup.click('#doneBtn');
await page.waitForTimeout(600);
let mainStage = await page.evaluate(() => window.__xingyuan.getState().stage);
assert(mainStage === 'edit', 'reader close exits main session');
log('  popup closed:', popup.isClosed());

log('\n[3] 全屏提词');
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 4000 });
await page.waitForTimeout(300);
const pipAvail = await page.evaluate(() => 'documentPictureInPicture' in window);
log('  documentPictureInPicture available:', pipAvail);
if (pipAvail) {
  await page.click('#pipBtn');
  await page.waitForTimeout(1200);
  const pipOpen = await page.evaluate(() => Boolean(window.__xingyuan.app.popout.pipWin));
  log('  PiP opened in headless:', pipOpen);
  if (pipOpen) {
    await page.evaluate(() => { try { window.__xingyuan.app.popout.pipWin.close(); } catch (e) {} });
  }
}
await page.click('#fullscreenBtn');
await page.waitForTimeout(700);
const isFullscreen = await page.evaluate(() => Boolean(document.fullscreenElement));
log('  fullscreen element active:', isFullscreen);
if (isFullscreen) {
  await page.screenshot({ path: path.join(outDir, 'fullscreen.png') });
  const rect = await page.locator('#workspace').evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; });
  log('  fullscreen rect:', JSON.stringify(rect));
  assert(Math.abs(rect.w - rect.vw) < 2 && Math.abs(rect.h - rect.vh) < 2, 'workspace fills viewport in fullscreen');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
}
await page.click('#doneBtn');
await page.waitForTimeout(300);

log('\n[4] 无服务降级界面（直接以 file:// 打开）');
const page2 = await context.newPage();
const fileErrors = [];
page2.on('pageerror', (e) => fileErrors.push(e.message));
await page2.goto('file:///' + path.join(root, 'web', 'index.html').replace(/\\/g, '/'), { waitUntil: 'domcontentloaded' });
await page2.waitForTimeout(3200);
const banner = await page2.evaluate(() => ({ hidden: document.querySelector('#serviceBanner').hidden, text: document.querySelector('#serviceBanner').innerText, pill: document.querySelector('#enginePillText').textContent, state: window.__xingyuan?.app.engine.state }));
log('  file:// state:', JSON.stringify(banner));
await page2.screenshot({ path: path.join(outDir, 'offline-file.png') });
await page2.close();

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
log('file errors:', fileErrors.length ? fileErrors.join('\n') : 'none');
await browser.close();
