import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const demoText = fs.readFileSync(path.resolve(root, 'tests/audio/demo.txt'), 'utf8').trim();
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); log('  ok -', m); };

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
let page = context.pages().find((p) => p.url().includes('app=1')) || context.pages()[0];
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));

await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 25000 });
await page.waitForFunction(() => Boolean(window.pywebview?.api?.set_fullscreen), null, { timeout: 8000 });
await page.waitForTimeout(400);

log('[1] 准备演示文稿并开始语音跟随');
await page.evaluate((text) => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = `<p>${text}</p>`;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#scriptTitle').value = '桌面版语音跟随测试';
  document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true }));
}, demoText);
await page.click('#modeVoice');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 5000 });
await page.waitForFunction(() => window.__xingyuan.getState().cursor >= 2, null, { timeout: 9000 });
let st = await page.evaluate(() => ({ ...window.__xingyuan.getState(), errHidden: document.querySelector('#stageError').hidden, errTitle: document.querySelector('#stageErrorTitle').textContent, errText: document.querySelector('#stageErrorText').textContent, status: document.querySelector('#statusText').textContent }));
log('  started:', JSON.stringify({ cursor: st.cursor, total: st.total, status: st.status, errHidden: st.errHidden }));
assert(st.errHidden, 'no stage error during voice start');
assert(st.cursor >= 2, 'cursor follows speech in native app');
await page.screenshot({ path: path.join(outDir, 'desktop-voice-1.png') });

log('[2] 全屏提词（F）');
await page.keyboard.press('f');
await page.waitForTimeout(800);
const fsInfo = await page.evaluate(async () => ({ full: await window.pywebview.api.is_fullscreen(), cls: document.body.classList.contains('app-fullscreen'), sidebar: getComputedStyle(document.querySelector('#appSidebar')).display, stage: document.querySelector('#stageView').getBoundingClientRect().height, vh: innerHeight }));
log('  fullscreen:', JSON.stringify(fsInfo));
assert(fsInfo.full && fsInfo.cls && fsInfo.sidebar === 'none', 'F enters native fullscreen');
assert(fsInfo.stage > 800, 'stage fills fullscreen viewport');
await page.screenshot({ path: path.join(outDir, 'desktop-voice-fullscreen.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(800);
const fs2 = await page.evaluate(async () => ({ full: await window.pywebview.api.is_fullscreen(), cls: document.body.classList.contains('app-fullscreen') }));
log('  after Esc:', JSON.stringify(fs2));
assert(!fs2.full && !fs2.cls, 'Esc leaves native fullscreen');

log('[3] 等待语音跟随完成');
const started = Date.now();
let lastCursor = -1;
let finalState = null;
while (Date.now() - started < 42000) {
  await page.waitForTimeout(800);
  const s = await page.evaluate(() => ({ ...window.__xingyuan.getState(), errHidden: document.querySelector('#stageError').hidden, completeVisible: !document.querySelector('#completeCard').hidden }));
  if (s.cursor !== lastCursor) {
    log(`  t=${((Date.now()-started)/1000).toFixed(1)}s cursor=${s.cursor}/${s.total} complete=${s.completed}`);
    lastCursor = s.cursor;
  }
  if (!s.errHidden) { throw new Error('stage error appeared: ' + await page.textContent('#stageErrorText')); }
  if (s.completed) { finalState = s; break; }
}
assert(finalState && finalState.completed, 'voice follow completes in native app');
assert(finalState.cursor === finalState.total, 'all characters followed');
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, 'desktop-voice-complete.png') });
const statText = (await page.textContent('#completeCard')).replace(/\s+/g, ' ');
log('  stats:', statText);

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
await browser.close();
