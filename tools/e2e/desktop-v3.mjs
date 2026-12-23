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
const page = context.pages().find((p) => p.url().includes('app=1')) || context.pages()[0];
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 15000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 30000 });
await page.waitForFunction(() => Boolean(window.pywebview?.api?.app_info), null, { timeout: 8000 });

log('[1] 原生壳身份与侧边栏');
assert(await page.title() !== '', 'page loaded');
assert((await page.locator('#appTitlebar .titlebar-name').textContent()) === '星愿提词', 'titlebar title 星愿提词');
assert((await page.locator('#appTitlebar .titlebar-sub').textContent()) === 'STARWISH TELEPROMPTER', 'English name in titlebar');
assert(await page.locator('#appSidebar .app-brand, #appSidebar .app-brand-en').count() === 0, 'sidebar duplicate brand removed');
assert(await page.locator('.app-sidebar-tip').count() === 0, 'tip box removed');
assert((await page.locator('#appAboutNav').textContent()).trim() === '关于', 'About nav exists');
const info = await page.evaluate(async () => await window.pywebview.api.app_info());
log('  app_info:', JSON.stringify(info));
assert(info.name === '星愿提词' && info.version === 'V3.5 Release' && info.model === 'DeepSeek V4.1 Flash 1017+1214', 'native app info updated');
const extCheck = await page.evaluate(async () => ({
  blocked: await window.pywebview.api.open_external('https://example.com/'),
  bad: await window.pywebview.api.open_external('javascript:alert(1)'),
}));
log('  external URL guard:', JSON.stringify(extCheck));
assert(extCheck.blocked === false && extCheck.bad === false, 'external link API restricted to allowed domains');

log('[2] 原生窗口软件主题');
const getTheme = () => page.evaluate(() => ({
  theme: document.documentElement.dataset.uiTheme,
  body: getComputedStyle(document.body).backgroundColor,
  studio: getComputedStyle(document.querySelector('#studio')).backgroundColor,
}));
let t0 = await getTheme();
log('  initial:', JSON.stringify(t0));
await page.screenshot({ path: path.join(outDir, 'v3-warm.png') });
await page.click('#appSettingsNav');
await page.waitForTimeout(350);
await page.click('#uiThemePick button[data-ui-theme="white"]');
await page.waitForTimeout(350);
const t1 = await getTheme();
log('  white:', JSON.stringify(t1));
assert(t1.theme === 'white' && t1.studio === 'rgb(255, 255, 255)', 'white software theme applied');
await page.screenshot({ path: path.join(outDir, 'v3-white-settings.png') });
await page.click('#uiThemePick button[data-ui-theme="dark"]');
await page.waitForTimeout(350);
const t2 = await getTheme();
log('  dark:', JSON.stringify(t2));
assert(t2.theme === 'dark' && t2.studio === 'rgb(23, 26, 24)', 'dark software theme applied');
await page.screenshot({ path: path.join(outDir, 'v3-dark-settings.png') });
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'v3-dark.png') });

log('[3] 关于界面');
await page.click('#appAboutNav');
await page.waitForTimeout(400);
assert(await page.locator('#aboutDialog').evaluate((d) => d.open), 'About opens in native app');
const aboutText = (await page.locator('#aboutDialog').innerText()).replace(/\s+/g, ' ');
for (const needle of ['星愿提词', 'Starwish Teleprompter', 'DeepSeek V4.1 Flash 1017+1214', '北极幸运星', 'Arctic Lucky Star', 'https://space.bilibili.com/362493716', 'Python 3.14']) {
  assert(aboutText.includes(needle), 'About contains ' + needle);
}
assert((await page.locator('#appSidebar .app-version').textContent()).includes('V3.5 Release'), 'sidebar version V3.5 Release');
assert((await page.locator('#aboutDialog .about-version').textContent()).trim() === 'V3.5 Release', 'About version V3.5 Release');
assert(aboutText.includes('V3.5 Release'), 'About text contains V3.5 Release');
const av = await page.evaluate(() => { const img = document.querySelector('#aboutDialog .author-avatar img'); return img ? { complete: img.complete, w: img.naturalWidth, h: img.naturalHeight } : null; });
log('  avatar:', JSON.stringify(av));
assert(av && av.complete && av.w === 320 && av.h === 320, 'author avatar loaded in native About');
await page.screenshot({ path: path.join(outDir, 'v3-about-dark.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
// 切回米黄并关闭设置，为后续语音/全屏测试留下干净状态
await page.click('#appSettingsNav');
await page.waitForTimeout(250);
await page.click('#uiThemePick button[data-ui-theme="warm"]');
await page.waitForTimeout(350);
await page.click('#uiThemePick button[data-ui-theme="white"]');
await page.waitForTimeout(350);
await page.click('#uiThemePick button[data-ui-theme="warm"]');
await page.waitForTimeout(300);
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(250);

log('\nconsole issues:', errors.length ? errors.join('\n') : 'none');
await browser.close();
