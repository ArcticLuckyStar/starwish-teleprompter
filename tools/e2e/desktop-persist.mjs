import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages().find((p) => p.url().includes('app=1')) || context.pages()[0];
await page.waitForFunction(() => Boolean(window.__xingyuan), null, { timeout: 10000 });

// 如果还在完成面板，先回编辑
await page.evaluate(() => {
  const edit = document.querySelector('#completeEditBtn');
  if (edit && !document.querySelector('#completeCard').hidden) edit.click();
});
await page.waitForTimeout(300);
await page.evaluate(() => { document.querySelector('#scriptTitle').value = '桌面持久化测试'; document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForTimeout(300);
await page.click('#saveBtn');
await page.waitForTimeout(400);
const before = await page.evaluate(() => ({ cards: document.querySelectorAll('#libGrid .lib-card').length, badge: document.querySelector('#appLibBadge').textContent, ls: Object.keys(localStorage).length }));
console.log('before reload:', JSON.stringify(before));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__xingyuan), null, { timeout: 10000 });
await page.waitForTimeout(700);
const after = await page.evaluate(() => ({ cards: document.querySelectorAll('#libGrid .lib-card').length, badge: document.querySelector('#appLibBadge').textContent, title: document.querySelector('#scriptTitle').value, texts: Array.from(document.querySelectorAll('#libGrid .lib-title')).map((e) => e.textContent), ls: Object.keys(localStorage).length }));
console.log('after reload:', JSON.stringify(after));
if (after.cards < 1 || !after.texts.includes('桌面持久化测试')) { console.error('PERSIST FAILED'); process.exitCode = 1; } else { console.log('PERSIST OK'); }
// 通过原生 API 正常关闭窗口（验证保存窗口几何与后台退出）
try { await page.evaluate(() => window.pywebview.api.close()); } catch (e) { console.log('close call returned:', e.message.split('\n')[0]); }
await browser.close().catch(() => {});
