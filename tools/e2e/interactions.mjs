import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const wav = path.resolve(root, 'tests/audio/demo.wav');
const demoText = fs.readFileSync(path.resolve(root, 'tests/audio/demo.txt'), 'utf8').trim();
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT FAILED: ' + msg); log('  ok -', msg); };

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] });
const errors = [];
const attach = (p, name) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${name}:${m.type()}] ${m.text()}`); });
  p.on('pageerror', (e) => errors.push(`[${name}:pageerror] ${e.message}`));
};
const page = await context.newPage(); attach(page, 'main');
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });
await page.evaluate((text) => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = `<p>${text}</p>`;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#scriptTitle').value = '交互测试稿';
  document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true }));
}, demoText);

log('\n[1] Ctrl+Enter 开始、空格暂停、点按定位');
await page.click('#editor');
await page.keyboard.press('Control+Enter');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 4000 });
await page.waitForFunction(() => window.__xingyuan.getState().cursor >= 3, null, { timeout: 8000 });
log('  voice started, cursor:', await page.evaluate(() => window.__xingyuan.getState().cursor));
await page.keyboard.press('Space');
await page.waitForTimeout(250);
let st = await page.evaluate(() => window.__xingyuan.getState());
assert(st.paused === true, 'Space pauses voice session');
// 点按第 45 个单位附近的字符
const clickInfo = await page.evaluate(() => {
  const spans = window.__xingyuan.app.stage.spans.filter((s) => s.u1 > s.u0 && s.u0 >= 42);
  const span = spans[0];
  span.el.scrollIntoView({ block: 'center' });
  return { u0: span.u0, text: span.el.textContent };
});
await page.waitForTimeout(300);
// 通过真实鼠标点击目标字符
const box = await page.evaluate(() => {
  const spans = window.__xingyuan.app.stage.spans.filter((s) => s.u1 > s.u0 && s.u0 >= 42);
  return null;
});
const targetHandle = await page.evaluateHandle(() => {
  const spans = window.__xingyuan.app.stage.spans.filter((s) => s.u1 > s.u0 && s.u0 >= 42);
  return spans[0].el;
});
await targetHandle.asElement().click({ force: true });
await page.waitForTimeout(350);
st = await page.evaluate(() => window.__xingyuan.getState());
log('  clicked:', JSON.stringify(clickInfo), '-> cursor', st.cursor, 'targetY', st.targetY.toFixed(0));
assert(Math.abs(st.cursor - clickInfo.u0) <= 1, 'click repositions cursor to tapped text');
assert(st.paused === true, 'clicking keeps paused state');
await page.screenshot({ path: path.join(outDir, 'interaction-reposition.png') });
// 继续
await page.keyboard.press('Space');
await page.waitForTimeout(1600);
st = await page.evaluate(() => window.__xingyuan.getState());
log('  after resume cursor:', st.cursor, 'status:', await page.textContent('#statusText'));
assert(st.paused === false, 'Space resumes after reposition');
assert(st.cursor >= 1, 'alignment remains active after reposition');
await page.click('#doneBtn');
await page.waitForTimeout(300);

log('\n[2] 第二个语音会话接管与匀速回退');
await page.click('#modeVoice');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().cursor >= 2, null, { timeout: 8000 });
const pageB = await context.newPage(); attach(pageB, 'second');
await pageB.goto(base + '/', { waitUntil: 'networkidle' });
await pageB.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });
await pageB.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().cursor >= 1, null, { timeout: 8000 });
await page.waitForFunction(() => document.querySelector('#stageError') && !document.querySelector('#stageError').hidden, null, { timeout: 6000 });
const errInfo = await page.evaluate(() => ({ title: document.querySelector('#stageErrorTitle').textContent, text: document.querySelector('#stageErrorText').textContent, paused: window.__xingyuan.getState().paused }));
log('  page A error:', JSON.stringify(errInfo));
assert(/接管|窗口|会话/.test(errInfo.title), 'old voice session is replaced gracefully');
await page.screenshot({ path: path.join(outDir, 'interaction-replaced.png') });
await page.click('#stageScrollBtn');
await page.waitForTimeout(500);
const fallback = await page.evaluate(() => ({ ...window.__xingyuan.getState(), errorHidden: document.querySelector('#stageError').hidden, status: document.querySelector('#statusText').textContent }));
log('  fallback:', JSON.stringify(fallback));
assert(fallback.mode === 'scroll' && fallback.errorHidden && fallback.paused === false, 'fallback to uniform scroll works');
assert(fallback.status.includes('匀速'), 'status reflects uniform scroll');
await page.waitForTimeout(1200);
const after = await page.evaluate(() => window.__xingyuan.getState());
assert(after.cursor > fallback.cursor || after.scrollY < fallback.scrollY, 'fallback scroll advances');
await page.click('#doneBtn');
await pageB.close();
await page.waitForTimeout(200);

log('\n[3] Ctrl+S 保存');
await page.keyboard.press('Control+s');
await page.waitForTimeout(300);
const saved = await page.evaluate(() => ({ cards: document.querySelectorAll('#libGrid .lib-card').length, toast: document.querySelector('#toastStack')?.innerText || '' }));
log('  saved:', JSON.stringify(saved));
assert(saved.cards >= 1, 'Ctrl+S saves script to library');

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
await browser.close();
