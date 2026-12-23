import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
for (const [w, h] of [[1440, 1000], [1024, 900], [768, 1000], [390, 844]]) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });
  await page.waitForTimeout(400);
  const overflow1 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, bodySw: document.body.scrollWidth }));
  await page.screenshot({ path: path.join(outDir, `resp-${w}-full.png`), fullPage: true });

  // 设置面板
  await page.click('#settingsToggle');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(outDir, `resp-${w}-settings.png`) });
  const settingsBox = await page.locator('#settingsPanel').boundingBox();
  await page.click('#settingsClose');
  await page.waitForTimeout(200);

  // 舞台
  const text = '大家好，欢迎使用星愿提词。这是一款完全运行在本地的语音提词器。';
  await page.evaluate((t) => {
    const editor = document.querySelector('#editor');
    editor.innerHTML = `<p>${t}</p>`;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#scriptTitle').value = '响应式检查';
    document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  await page.click('#modeScroll');
  await page.click('#startBtn');
  await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 4000 });
  await page.waitForTimeout(700);
  const overflow2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  const stageBox = await page.locator('#stageView').boundingBox();
  const dockBox = await page.locator('#dockRun').boundingBox();
  const stageInfo = await page.evaluate(() => window.__xingyuan.getState());
  await page.screenshot({ path: path.join(outDir, `resp-${w}-stage.png`) });
  log(`\n[${w}x${h}] overflow initial=${JSON.stringify(overflow1)} stage=${JSON.stringify(overflow2)}`);
  log(`  settingsBox=${JSON.stringify(settingsBox)}`);
  log(`  stageBox=${JSON.stringify(stageBox)} dockBox=${JSON.stringify(dockBox)} cursor=${stageInfo.cursor}/${stageInfo.total}`);
  log(`  errors=${errors.length ? errors.join(' | ') : 'none'}`);
  await context.close();
}
await browser.close();
