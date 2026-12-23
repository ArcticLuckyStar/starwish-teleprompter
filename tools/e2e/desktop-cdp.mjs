import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); log('  ok -', m); };

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
let page = context.pages().find((p) => p.url().includes('127.0.0.1') && p.url().includes('app=1'));
if (!page) {
  await new Promise((r) => setTimeout(r, 1000));
  page = context.pages().find((p) => p.url().includes('app=1')) || context.pages()[0];
}
log('page url:', page.url());
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 25000 });
await page.waitForFunction(() => Boolean(window.pywebview?.api?.app_info), null, { timeout: 8000 });

log('\n[1] 原生壳与页面');
assert(await page.evaluate(() => document.documentElement.classList.contains('app-mode')), 'app-mode active');
assert(await page.locator('#appSidebar').isVisible(), 'sidebar visible');
const info = await page.evaluate(async () => {
  const i = await window.pywebview.api.app_info();
  return { info: i, vw: innerWidth, vh: innerHeight, title: document.title, state: window.__xingyuan.getState() };
});
log('  info:', JSON.stringify(info));
assert(info.info.mode === 'desktop', 'pywebview api available');
await page.screenshot({ path: path.join(outDir, 'desktop-cdp-1.png') });

log('\n[2] WebView2 麦克风（虚拟设备）');
const gum = await page.evaluate(async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const track = stream.getAudioTracks()[0];
    const res = { ok: true, label: track?.label || '', readyState: track?.readyState || '' };
    stream.getTracks().forEach((t) => t.stop());
    return res;
  } catch (e) { return { ok: false, name: e.name, message: e.message }; }
});
log('  getUserMedia:', JSON.stringify(gum));
assert(gum.ok, 'getUserMedia succeeds in native WebView2');

log('\n[3] 原生全屏');
const vw0 = await page.evaluate(() => innerWidth);
await page.evaluate(async () => { await window.__xingyuan.setNativeFullscreenFromUi(true); });
await page.waitForTimeout(700);
const fs1 = await page.evaluate(async () => ({
  native: await window.pywebview.api.is_fullscreen(),
  cls: document.body.classList.contains('app-fullscreen'),
  sidebarHidden: getComputedStyle(document.querySelector('#appSidebar')).display === 'none',
  vw: innerWidth, vh: innerHeight,
}));
log('  fullscreen on:', JSON.stringify(fs1));
assert(fs1.native && fs1.cls && fs1.sidebarHidden, 'native fullscreen applied');
await page.screenshot({ path: path.join(outDir, 'desktop-cdp-fullscreen.png') });
await page.evaluate(async () => { await window.__xingyuan.setNativeFullscreenFromUi(false); });
await page.waitForTimeout(600);
const fs2 = await page.evaluate(async () => ({
  native: await window.pywebview.api.is_fullscreen(),
  cls: document.body.classList.contains('app-fullscreen'),
  sidebarVisible: getComputedStyle(document.querySelector('#appSidebar')).display !== 'none',
  vw: innerWidth,
}));
log('  fullscreen off:', JSON.stringify(fs2), 'vw0=', vw0);
assert(!fs2.native && !fs2.cls && fs2.sidebarVisible, 'native fullscreen exits');

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
await browser.close();
