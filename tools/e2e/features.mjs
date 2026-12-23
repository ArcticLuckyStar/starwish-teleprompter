import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));
const log = (...a) => console.log(...a);
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT FAILED: ' + msg); log('  ok -', msg); };

await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 15000 });

// ---------- 1. 初始界面 ----------
log('\n[1] 初始界面');
assert(await page.locator('#heroTitle').isVisible(), 'hero visible');
const initialTitle = await page.inputValue('#scriptTitle');
log('  title:', initialTitle);
const statsText = await page.textContent('#editorStats');
log('  editor stats:', statsText);
assert(/字/.test(statsText) && !/^0 字/.test(statsText), 'sample script loaded and stats computed');

// ---------- 2. 设置面板 ----------
log('\n[2] 设置面板');
await page.click('#settingsToggle');
await page.waitForTimeout(300);
assert(await page.locator('#settingsPanel').isVisible(), 'settings panel opens');
await page.screenshot({ path: path.join(outDir, 'settings-open.png') });
await page.click('#themePick button[data-theme="paper"]');
await page.waitForTimeout(150);
assert(await page.getAttribute('#workspace', 'data-theme') === 'paper', 'theme switches to paper');
await page.click('#markModeSeg button[data-value="highlight"]');
assert(await page.getAttribute('#workspace', 'data-mark') === 'highlight', 'mark mode switches to highlight');
await page.click('#mirrorToggle');
assert(await page.locator('#workspace').evaluate((el) => el.classList.contains('is-mirror')), 'mirror toggles on');
await page.locator('#fontSizeRange').evaluate((el) => { el.value = '52'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(200);
assert(await page.locator('#workspace').evaluate((el) => el.style.getPropertyValue('--stage-font-size') === '52px'), 'font size updates');
assert(await page.locator('#fontSizeOut').textContent() === '52 px', 'font size output updates');
await page.screenshot({ path: path.join(outDir, 'settings-paper.png') });
await page.click('#resetDisplayBtn');
await page.waitForTimeout(150);
assert(await page.getAttribute('#workspace', 'data-theme') === 'ink', 'reset display restores theme');
assert(await page.getAttribute('#workspace', 'data-mark') === 'dim', 'reset display restores mark');
await page.click('#settingsClose');
await page.waitForTimeout(200);
assert(await page.locator('#settingsPanel').isHidden(), 'settings panel closes');

// ---------- 3. 编辑器格式 ----------
log('\n[3] 编辑器格式');
await page.click('#editor');
await page.evaluate(() => {
  const editor = document.querySelector('#editor');
  const p = editor.querySelector('p');
  const range = document.createRange();
  range.setStart(p.firstChild, 0);
  range.setEnd(p.firstChild, 3);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
});
await page.click('.tb-btn[data-cmd="bold"]');
await page.waitForTimeout(100);
const htmlAfterBold = await page.evaluate(() => document.querySelector('#editor').innerHTML);
assert(/<b>|font-weight/.test(htmlAfterBold), 'bold command applies formatting');
// 颜色
await page.evaluate(() => {
  const editor = document.querySelector('#editor');
  const p = editor.querySelector('p');
  const textNode = p.firstChild && p.firstChild.nodeType === 3 ? p.firstChild : p.querySelector('b')?.firstChild || p.firstChild;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, Math.min(2, textNode.nodeValue?.length || 1));
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
});
await page.click('#editorView .tb-colors .swatch[data-color="#FF7A52"]');
await page.waitForTimeout(100);
const htmlAfterColor = await page.evaluate(() => document.querySelector('#editor').innerHTML);
log('  html snippet:', htmlAfterColor.slice(0, 180));
assert(/color/i.test(htmlAfterColor), 'color command applies color');
await page.screenshot({ path: path.join(outDir, 'editor-format.png') });

// ---------- 4. 脚本库 ----------
log('\n[4] 脚本库');
await page.click('#saveBtn');
await page.waitForTimeout(250);
assert(await page.locator('#libGrid .lib-card').count() === 1, 'save creates first library card');
assert((await page.textContent('#libCount')).includes('1 篇'), 'library count shows 1');
await page.click('#newBtn');
await page.waitForTimeout(200);
assert((await page.inputValue('#scriptTitle')) === '未命名文案', 'new script resets title');
assert((await page.locator('#editor').innerText()).trim() === '', 'new script clears editor');
await page.fill('#scriptTitle', '第二篇 · 匀速测试');
await page.evaluate(() => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = '<p>第一句话用于测试匀速滚动。第二句话用来观察文字是否推进。第三句话检查完成面板。</p>';
  editor.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(150);
await page.click('#libSaveBtn');
await page.waitForTimeout(250);
assert(await page.locator('#libGrid .lib-card').count() === 2, 'second script saved');
// 搜索
await page.fill('#libSearch', '匀速');
await page.waitForTimeout(120);
assert(await page.locator('#libGrid .lib-card').count() === 1, 'search filters library');
assert((await page.textContent('#libCount')).includes('1 / 2'), 'search count shows filtered ratio');
await page.fill('#libSearch', '');
await page.waitForTimeout(120);
assert(await page.locator('#libGrid .lib-card').count() === 2, 'clearing search shows all');
// 复制
await page.locator('#libGrid .lib-card').first().locator('[data-action="duplicate"]').click();
await page.waitForTimeout(150);
assert(await page.locator('#libGrid .lib-card').count() === 3, 'duplicate adds a card');
// 删除副本
await page.locator('#libGrid .lib-card').first().locator('[data-action="delete"]').click();
await page.waitForTimeout(150);
assert(await page.locator('#confirmDialog').evaluate((d) => d.open), 'delete opens confirm dialog');
await page.screenshot({ path: path.join(outDir, 'confirm-delete.png') });
await page.click('#confirmOk');
await page.waitForTimeout(200);
assert(await page.locator('#libGrid .lib-card').count() === 2, 'confirm delete removes card');
// 打开第二篇
const targetCard = page.locator('#libGrid .lib-card', { hasText: '第二篇' });
await targetCard.locator('.lib-open').click();
await page.waitForTimeout(250);
assert((await page.inputValue('#scriptTitle')) === '第二篇 · 匀速测试', 'opening card loads title');
await page.screenshot({ path: path.join(outDir, 'library-filled.png'), fullPage: true });

// ---------- 5. 匀速滚动 ----------
log('\n[5] 匀速滚动');
await page.click('#modeScroll');
assert(await page.getAttribute('#modeScroll', 'aria-selected') === 'true', 'scroll mode selected');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 5000 });
await page.waitForTimeout(500);
let s1 = await page.evaluate(() => window.__xingyuan.getState());
log('  after start:', JSON.stringify(s1));
assert(s1.cursor >= 0 && s1.total > 20, 'stage built with units');
await page.waitForTimeout(2600);
let s2 = await page.evaluate(() => window.__xingyuan.getState());
log('  after 2.6s:', JSON.stringify(s2));
assert(s2.scrollY < s1.scrollY, 'uniform scroll advances upward');
assert(s2.cursor >= s1.cursor, 'cursor advances while scrolling');
await page.screenshot({ path: path.join(outDir, 'scroll-stage.png') });
// 暂停
await page.keyboard.press('Space');
await page.waitForTimeout(200);
let sp1 = await page.evaluate(() => window.__xingyuan.getState());
assert(sp1.paused === true, 'space pauses');
await page.waitForTimeout(900);
let sp2 = await page.evaluate(() => window.__xingyuan.getState());
assert(Math.abs(sp2.scrollY - sp1.scrollY) < 1, 'scroll stops while paused');
// 继续
await page.keyboard.press('Space');
await page.waitForTimeout(500);
let sp3 = await page.evaluate(() => window.__xingyuan.getState());
assert(sp3.paused === false, 'space resumes');
// 重新开始
await page.click('#restartBtn');
await page.waitForTimeout(250);
let sr = await page.evaluate(() => window.__xingyuan.getState());
log('  after restart:', JSON.stringify(sr));
assert(sr.cursor <= 1 && sr.paused === false, 'restart resets cursor');
// 加速到 4x 并等自然完成
await page.locator('#workspace').evaluate(() => {});
for (let i = 0; i < 30; i++) await page.click('#speedPlus');
let speed = await page.evaluate(() => window.__xingyuan.app.settings.speed);
assert(Math.abs(speed - 4) < 0.01, 'speed quick control reaches 4.0');
await page.waitForFunction(() => window.__xingyuan.getState().completed === true, null, { timeout: 12000 });
let sc = await page.evaluate(() => window.__xingyuan.getState());
log('  completed:', JSON.stringify(sc));
assert(sc.completed === true, 'uniform scroll completes at end');
await page.screenshot({ path: path.join(outDir, 'scroll-complete.png') });
assert(await page.locator('#completeCard').isVisible(), 'complete card shows');
const statText = await page.textContent('#completeCard');
log('  complete card:', statText.replace(/\s+/g, ' ').slice(0, 120));
// 再练一次
await page.click('#completeAgainBtn');
await page.waitForTimeout(350);
let sr2 = await page.evaluate(() => window.__xingyuan.getState());
assert(sr2.completed === false && sr2.cursor <= 2, 'again resets session');
// 完成并回编辑
await page.click('#doneBtn');
await page.waitForTimeout(300);
assert(await page.locator('#editorView').isVisible(), 'done returns to editor');
assert(await page.getAttribute('#workspace', 'data-state') === 'edit', 'workspace back to edit');
// 库中应记录上次进度
const progressText = await page.locator('#libGrid .lib-card.is-active .lib-meta').innerText().catch(() => '');
log('  active card meta:', progressText.replace(/\s+/g, ' '));

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
await browser.close();
