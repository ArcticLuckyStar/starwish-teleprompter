import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8877';
const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); log('  ok -', m); };
const confirmIfOpen = async (page) => {
  if (await page.locator('#confirmDialog').evaluate((d) => d.open).catch(() => false)) {
    await page.click('#confirmOk');
    await page.waitForTimeout(250);
  }
};

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(base + '/?app=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 8000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 30000 });
await page.waitForTimeout(400);

log('[1] 稿件导入 / 导出');
await page.setInputFiles('#importFileInput', path.join(root, 'tmp/import-test.txt'));
await page.waitForTimeout(350);
await confirmIfOpen(page);
await page.waitForTimeout(300);
let imported = await page.evaluate(() => ({ title: document.querySelector('#scriptTitle').value, text: document.querySelector('#editor').innerText }));
log('  imported txt:', JSON.stringify(imported));
assert(imported.title === 'import-test' && imported.text.includes('第一段测试文字'), 'txt import fills editor and title');
await page.setInputFiles('#importFileInput', path.join(root, 'tmp/import-test.docx'));
await page.waitForTimeout(350);
await confirmIfOpen(page);
await page.waitForTimeout(350);
imported = await page.evaluate(() => ({ title: document.querySelector('#scriptTitle').value, text: document.querySelector('#editor').innerText }));
log('  imported docx:', JSON.stringify(imported));
assert(imported.text.includes('Word 导入测试') && imported.text.includes('第二段文字'), 'docx import extracts paragraphs');
const downloadPromise = page.waitForEvent('download');
await page.click('#exportBtn');
const download = await downloadPromise;
const exportPath = path.join(root, 'tmp/e2e', 'export-test.txt');
await download.saveAs(exportPath);
const exported = fs.readFileSync(exportPath, 'utf8');
log('  exported:', JSON.stringify({ name: download.suggestedFilename(), text: exported.slice(0, 50) }));
assert(download.suggestedFilename().endsWith('.txt') && exported.includes('Word 导入测试'), 'export downloads current script as txt');

log('[2] 版本历史 / 回收站');
// Save the imported draft to library. Then modify it and save again to create a history entry.
await page.click('#saveBtn');
await page.waitForTimeout(400);
await page.evaluate(() => {
  const e = document.querySelector('#editor');
  e.innerHTML = '<p>修改后的正文用于生成版本历史。</p>';
  e.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(200);
await page.click('#saveBtn');
await page.waitForTimeout(450);
await page.click('.app-nav-item[data-app-nav="library"]');
await page.waitForTimeout(300);
let cards = await page.locator('#libGrid .lib-card').count();
assert(cards >= 1, 'library contains imported script');
await page.locator('#libGrid .lib-card').first().locator('[data-action="history"]').click();
await page.waitForTimeout(300);
assert(await page.locator('#historyDialog').evaluate((d) => d.open), 'history dialog opens');
const historyRows = await page.locator('#historyBody .history-item').count();
log('  history rows:', historyRows);
assert(historyRows >= 1, 'history has a previous version');
await page.locator('#historyBody .history-item .btn').first().click();
await page.waitForTimeout(250);
assert(await page.locator('#confirmDialog').evaluate((d) => d.open), 'restore version asks confirmation');
await page.click('#confirmOk');
await page.waitForTimeout(300);
const restoredText = await page.evaluate(() => document.querySelector('#editor').innerText);
log('  restored:', JSON.stringify(restoredText.slice(0, 50)));
assert(restoredText.includes('Word 导入测试'), 'restore version reloads old content');
await page.click('#historyDialog .modal-foot .btn');
await page.waitForTimeout(200);
// Move the current script to trash and restore it.
const beforeTrash = await page.locator('#libGrid .lib-card').count();
await page.locator('#libGrid .lib-card').first().locator('[data-action="delete"]').click();
await page.waitForTimeout(200);
await page.click('#confirmOk');
await page.waitForTimeout(350);
const afterDelete = await page.locator('#libGrid .lib-card').count();
const trashCount = await page.locator('#libTrashBadge').textContent();
log('  trash:', { beforeTrash, afterDelete, trashCount });
assert(afterDelete === beforeTrash - 1 && Number(trashCount) >= 1, 'delete moves script to trash');
await page.click('#libTrashBtn');
await page.waitForTimeout(300);
assert(await page.locator('#trashDialog').evaluate((d) => d.open), 'trash dialog opens');
assert(await page.locator('#trashList .history-item').count() >= 1, 'trash lists deleted script');
await page.locator('#trashList .history-item .btn').first().click();
await page.waitForTimeout(300);
assert(await page.locator('#libGrid .lib-card').count() === beforeTrash, 'restore from trash returns script');
await page.locator('#trashDialog .modal-foot .btn[data-close-dialog]').click();

log('[3] 本地备份');
await page.click('.app-nav-item[data-app-nav="settings"]');
await page.waitForTimeout(300);
const backupPromise = page.waitForEvent('download');
await page.click('#backupBtn');
const backup = await backupPromise;
const backupPath = path.join(root, 'tmp/e2e', 'backup-test.json');
await backup.saveAs(backupPath);
const backupData = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
log('  backup:', { name: backup.suggestedFilename(), library: backupData.library.length, trash: backupData.trash.length });
assert(backup.suggestedFilename().endsWith('.json') && Array.isArray(backupData.library) && Array.isArray(backupData.trash), 'backup downloads valid JSON');
await page.setInputFiles('#backupFileInput', backupPath);
await page.waitForTimeout(300);
assert(await page.locator('#confirmDialog').evaluate((d) => d.open), 'backup restore asks confirmation');
await page.click('#confirmOk');
await page.waitForTimeout(500);
assert(await page.locator('#libTrashBadge').textContent() !== '', 'backup restore completes');

log('[4] 标记颜色 / 大标记 / 实时节奏');
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(250);
await page.evaluate(() => {
  const e = document.querySelector('#editor');
  e.innerHTML = '<p>第一句用于节奏测试。第二句用于观察剩余时间。第三句继续向前。</p>';
  e.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.click('#editor');
await page.keyboard.press('Control+End');
await page.click('#cueInsertBtn');
await page.waitForTimeout(200);
await page.click('#cueColorPick button[data-cue-color="#87C7F0"]');
await page.click('#cueSizeSeg button[data-size="large"]');
await page.click('#cuePresetList .cue-preset-pick');
await page.waitForTimeout(250);
const cue = await page.evaluate(() => {
  const el = document.querySelector('#editor .cue-mark');
  return { color: el?.dataset.color, size: el?.dataset.size, display: el ? getComputedStyle(el).display : '', width: el?.getBoundingClientRect().width || 0, parentWidth: el?.parentElement?.getBoundingClientRect().width || 0 };
});
log('  cue:', JSON.stringify(cue));
assert(cue.color.toLowerCase() === '#87c7f0' && cue.size === 'large' && cue.display === 'flex' && cue.width > cue.parentWidth * 0.9, 'large colored cue occupies a full line');
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 5000 });
await page.waitForTimeout(2400);
const chips = await page.evaluate(() => ({
  timer: document.querySelector('#sessionTimerChip').textContent,
  timerHidden: document.querySelector('#sessionTimerChip').hidden,
  pace: document.querySelector('#paceChip').textContent,
  paceHidden: document.querySelector('#paceChip').hidden,
  remaining: document.querySelector('#remainingChip').textContent,
  remainingHidden: document.querySelector('#remainingChip').hidden,
  stageCueSize: document.querySelector('#stageTrack .stage-cue')?.dataset.size,
  stageCueColor: document.querySelector('#stageTrack .stage-cue')?.dataset.color,
}));
log('  chips:', JSON.stringify(chips));
assert(!chips.timerHidden && chips.timer !== '00:00', 'session timer updates');
assert(!chips.paceHidden && chips.pace.includes('字/分') && !chips.pace.includes('--'), 'pace chip updates');
assert(chips.stageCueSize === 'large' && chips.stageCueColor.toLowerCase() === '#87c7f0', 'stage keeps cue size/color');
await page.screenshot({ path: path.join(outDir, 'v6-import-history-cue.png') });
await page.click('#doneBtn');

log('console issues:', errors.length ? errors.join('\n') : 'none');
if (errors.length) throw new Error('console issues found');
await browser.close();
