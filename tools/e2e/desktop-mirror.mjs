import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => p.url().includes('app=1')) || ctx.pages()[0];
await page.waitForFunction(() => Boolean(window.__xingyuan) && document.body.classList.contains('app-ready'), null, { timeout: 15000 });
await page.evaluate(() => {
  const editor = document.querySelector('#editor');
  editor.innerHTML = '<p>这是一段用于验证桌面端数据镜像的稿件。</p>';
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#scriptTitle').value = '镜像测试稿';
  document.querySelector('#scriptTitle').dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(450);
await page.click('#saveBtn');
await page.waitForTimeout(900);
const userFile = path.join(os.homedir(), 'AppData', 'Roaming', 'Xingyuan', 'userdata.json');
const exists = fs.existsSync(userFile);
let data = null;
if (exists) data = JSON.parse(fs.readFileSync(userFile, 'utf8'));
console.log('userdata exists:', exists, '| library:', data?.library?.map((x) => x.title), '| draft:', data?.draft?.title, '| settings?', Boolean(data?.settings));
const ok = exists && data?.library?.some((x) => x.title === '镜像测试稿') && data?.draft?.title === '镜像测试稿';
console.log(ok ? 'MIRROR OK' : 'MIRROR FAILED');
try { await page.evaluate(() => window.pywebview.api.close()); } catch (e) {}
await browser.close().catch(() => {});
process.exit(ok ? 0 : 1);
