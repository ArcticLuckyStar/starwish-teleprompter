import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8890';
const root = path.resolve(process.cwd(), '../..');
const out = path.join(root, 'docs', 'images');
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
await page.goto(base + '/?app=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 8000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 30000 });
await page.waitForTimeout(500);

async function setScript(title, html) {
  await page.evaluate(({ title, html }) => {
    const editor = document.querySelector('#editor');
    editor.innerHTML = html;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    const input = document.querySelector('#scriptTitle');
    input.value = title;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, { title, html });
  await page.waitForTimeout(250);
}

async function saveCurrent() {
  await page.click('#saveBtn');
  await page.waitForTimeout(400);
}

// 01 · studio
await setScript('产品发布会 · 开场稿', `
  <p>大家好，欢迎来到今天的分享。</p>
  <p>这是一款完全运行在本地的语音跟随提词器。它会听你说话，按你的节奏，把文字稳稳地送到阅读线前。</p>
  <p><span class="cue-mark" data-cue="幻灯片翻页" data-color="#87c7f0" data-size="large" contenteditable="false" style="--cue-color:#87c7f0">幻灯片翻页</span></p>
  <p>不需要联网，也不会上传你的稿件。准备好了吗？现在就开始吧。</p>
`);
await saveCurrent();
await page.screenshot({ path: path.join(out, '01-studio.png') });

// 02 · software settings
await page.click('#appSettingsNav');
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(out, '02-software-settings.png') });

// 03 · prompter settings
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(250);
await page.click('#settingsToggle');
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(out, '03-prompter-settings.png') });
await page.click('#settingsClose');
await page.waitForTimeout(200);

// 04 · stage with live timer / pace / large marker
await page.click('#modeScroll');
await page.click('#startBtn');
await page.waitForFunction(() => window.__xingyuan.getState().stage === 'run', null, { timeout: 5000 });
await page.waitForTimeout(2300);
await page.screenshot({ path: path.join(out, '04-stage.png') });
await page.click('#doneBtn');
await page.waitForTimeout(300);

// 05 · library (two saved scripts)
await setScript('课程讲解 · 第三章', `
  <p>这一节，我们从一个简单的问题开始。</p>
  <p>把复杂的内容拆成几步，按照阅读线逐段推进，讲解就会更从容。</p>
  <p>需要时可以使用特殊标记提醒自己看镜头或切换幻灯片。</p>
`);
await saveCurrent();
await page.click('.app-nav-item[data-app-nav="library"]');
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(out, '05-library.png') });

// 06 · about
await page.click('#appAboutNav');
await page.waitForTimeout(350);
await page.screenshot({ path: path.join(out, '06-about.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

await browser.close();
console.log('screenshots written to', out);
