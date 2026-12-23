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

const browser = await chromium.launch({
  executablePath: EDGE,
  headless: true,
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] });
const page = await context.newPage();
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));

await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });

// 用测试稿替换当前稿台
await page.evaluate((text) => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = text.split(/\n+/).filter(Boolean).map((line) => `<p>${line}</p>`).join('');
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#scriptTitle').value = '语音跟随端到端测试';
  document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true }));
}, demoText);

await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 5000 });

const started = Date.now();
let last;
let shotAt = [6000, 12000, 18000];
let shotIdx = 0;
while (Date.now() - started < 38000) {
  await page.waitForTimeout(1000);
  const state = await page.evaluate(() => {
    const s = window.__xingyuan.getState();
    const v = window.__xingyuan.app.voice;
    return {
      ...s,
      voiceActive: v.active,
      wsState: v.ws?.readyState,
      wsReady: v.wsReady,
      status: document.querySelector('#statusText')?.textContent,
      errHidden: document.querySelector('#stageError')?.hidden,
      errorTitle: document.querySelector('#stageErrorTitle')?.textContent,
      errorText: document.querySelector('#stageErrorText')?.textContent,
      ticker: document.querySelector('#transcriptText')?.textContent,
      completeHidden: document.querySelector('#completeCard')?.hidden,
    };
  });
  const t = ((Date.now() - started) / 1000).toFixed(0);
  if (!last || state.cursor !== last.cursor || state.status !== last.status || state.paused !== last.paused) {
    console.log(`t=${t}s cursor=${state.cursor}/${state.total} scrollY=${state.scrollY.toFixed(0)} targetY=${state.targetY.toFixed(0)} paused=${state.paused} completed=${state.completed} status=${state.status} ws=${state.wsState} align=${JSON.stringify(state.align)}`);
  }
  if (state.align && !state.align.accepted && state.cursor === 0 && Number(t) > 4 && Number(t) < 18 && state.ticker) {
    // 对齐被拒绝时打印一次查询
    console.log('   align rejected:', JSON.stringify(state.align));
  }
  if (!state.errHidden) {
    console.log('STAGE ERROR:', state.errorTitle, '|', state.errorText);
    await page.screenshot({ path: path.join(outDir, 'voice-error.png') });
    break;
  }
  last = state;
  if (shotIdx < shotAt.length && Date.now() - started >= shotAt[shotIdx]) {
    await page.screenshot({ path: path.join(outDir, `voice-${shotIdx + 1}.png`) });
    shotIdx += 1;
  }
  if (state.completed) {
    console.log('COMPLETED at t=' + t + 's', JSON.stringify(state));
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(outDir, 'voice-complete.png') });
    break;
  }
}
console.log('final state:', JSON.stringify(last));
console.log('console issues:', logs.length ? logs.join('\n') : 'none');
await browser.close();
