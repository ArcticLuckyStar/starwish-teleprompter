import { chromium } from 'playwright-core';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });
await page.evaluate(() => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = '<p>第一句话用于测试悬浮小窗。第二句话用来观察进度是否一起推进。第三句话检查画面是否完整。</p>';
  editor.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 4000 });
await page.waitForTimeout(300);
const available = await page.evaluate(() => 'documentPictureInPicture' in window);
console.log('PiP API:', available);
if (available) {
  await page.click('#pipBtn');
  await page.waitForTimeout(1800);
  const info1 = await page.evaluate(() => {
    const pip = window.__xingyuan.app.popout.pipWin;
    const iframe = window.__xingyuan.app.popout.pipIframe;
    if (!pip || !iframe) return { pip: Boolean(pip), iframe: Boolean(iframe) };
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    return {
      pip: true,
      bodyClass: doc?.body?.className,
      title: doc?.title,
      status: doc?.querySelector('#statusText')?.textContent,
      readSpans: doc?.querySelectorAll('#stageTrack .tk.read').length,
      totalSpans: doc?.querySelectorAll('#stageTrack .tk').length,
      readerCursor: win?.__xingyuan?.app?.stage?.cursor,
      readerBuilt: win?.__xingyuan?.app?.stage?.built,
      iframeBox: { w: iframe.clientWidth, h: iframe.clientHeight },
      pipBox: { w: pip.innerWidth, h: pip.innerHeight },
      dockHidden: doc?.querySelector('#dock')?.hidden,
    };
  });
  console.log('PiP iframe info:', JSON.stringify(info1));
  await page.waitForTimeout(1200);
  const info2 = await page.evaluate(() => {
    const iframe = window.__xingyuan.app.popout.pipIframe;
    const win = iframe?.contentWindow;
    return {
      readerCursor: win?.__xingyuan?.app?.stage?.cursor,
      mainCursor: window.__xingyuan.app.stage.cursor,
      readSpans: iframe?.contentDocument?.querySelectorAll('#stageTrack .tk.read').length,
    };
  });
  console.log('PiP progress:', JSON.stringify(info2));
  await page.click('#pauseBtn');
  await page.waitForTimeout(400);
  const info3 = await page.evaluate(() => {
    const iframe = window.__xingyuan.app.popout.pipIframe;
    return { status: iframe?.contentDocument?.querySelector('#statusText')?.textContent, mainPaused: window.__xingyuan.app.ui.paused };
  });
  console.log('PiP after pause:', JSON.stringify(info3));
  await page.evaluate(() => { try { window.__xingyuan.app.popout.pipWin.close(); } catch (e) {} });
  await page.waitForTimeout(400);
}
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
