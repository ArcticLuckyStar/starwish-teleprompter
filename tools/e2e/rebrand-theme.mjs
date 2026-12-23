import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const root = path.resolve(process.cwd(), '../..');
const outDir = path.resolve(root, 'tmp/e2e');
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) throw new Error('ASSERT FAILED: ' + m); log('  ok -', m); };

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));

await page.goto(base + '/?app=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 8000 });
await page.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 25000 });
await page.waitForTimeout(400);

log('[1] 更名与侧边栏');
assert((await page.locator('#appTitlebar .titlebar-name').textContent()) === '星愿提词', 'titlebar name 星愿提词');
assert((await page.locator('#appTitlebar .titlebar-sub').textContent()) === 'STARWISH TELEPROMPTER', 'titlebar subtitle is English name');
assert(await page.locator('#appSidebar .app-brand, #appSidebar .app-brand-en').count() === 0, 'sidebar duplicate brand removed');
assert(await page.locator('.app-sidebar-tip').count() === 0, 'old sidebar tip box removed');
assert((await page.locator('#appSidebar .app-version').textContent()).includes('V3.5 Release'), 'version label V3.5 Release');
const navLabels = await page.locator('#appSidebar .app-nav-item span:first-of-type').allTextContents();
log('  nav:', navLabels.join(' / '));
assert(navLabels.includes('关于'), 'About button in sidebar');
assert((await page.locator('#appEngineTitle').textContent()) === '本地引擎已就绪', 'engine status ready');
assert((await page.evaluate(() => document.documentElement.dataset.uiTheme)) === 'pure', 'default software theme pure');
const bgWarm = await page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, studio: getComputedStyle(document.querySelector('#studio')).backgroundColor }));
log('  warm bg:', JSON.stringify(bgWarm));
await page.screenshot({ path: path.join(outDir, 'xy-warm.png') });

log('[2] 软件主题切换');
await page.click('#appSettingsNav');
await page.waitForTimeout(350);
assert(await page.locator('#uiThemePick').isVisible(), 'software theme picker visible');
await page.click('#uiThemePick button[data-ui-theme="white"]');
await page.waitForTimeout(250);
assert((await page.evaluate(() => document.documentElement.dataset.uiTheme)) === 'white', 'theme switches to white');
const bgWhite = await page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, studio: getComputedStyle(document.querySelector('#studio')).backgroundColor }));
log('  white bg:', JSON.stringify(bgWhite));
assert(bgWhite.body !== bgWarm.body, 'colors actually change for white');
await page.screenshot({ path: path.join(outDir, 'xy-white-settings.png') });
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'xy-white.png') });

await page.click('#appSettingsNav');
await page.waitForTimeout(300);
await page.click('#uiThemePick button[data-ui-theme="dark"]');
await page.waitForTimeout(300);
assert((await page.evaluate(() => document.documentElement.dataset.uiTheme)) === 'dark', 'theme switches to dark');
const bgDark = await page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, studio: getComputedStyle(document.querySelector('#studio')).backgroundColor, ink: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(), panel: getComputedStyle(document.querySelector('#settingsPanel')).backgroundColor }));
log('  dark bg:', JSON.stringify(bgDark));
assert(bgDark.body === 'rgb(11, 13, 12)' && bgDark.studio === 'rgb(23, 26, 24)', 'dark theme surfaces applied');
await page.screenshot({ path: path.join(outDir, 'xy-dark-settings.png') });
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'xy-dark.png') });
// 浅灰
await page.click('#appSettingsNav');
await page.waitForTimeout(250);
await page.click('#uiThemePick button[data-ui-theme="gray"]');
await page.waitForTimeout(250);
assert((await page.evaluate(() => document.documentElement.dataset.uiTheme)) === 'gray', 'gray theme selectable');
// 切回黑色测试刷新后保留
await page.click('#uiThemePick button[data-ui-theme="dark"]');
await page.waitForTimeout(450);
await page.click('.app-nav-item[data-app-nav="studio"]');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.body.classList.contains('app-ready') && Boolean(window.__xingyuan), null, { timeout: 9000 });
await page.waitForTimeout(400);
assert((await page.evaluate(() => document.documentElement.dataset.uiTheme)) === 'dark', 'software theme persists across reload');

log('[3] 关于界面');
await page.click('#appAboutNav');
await page.waitForTimeout(350);
assert(await page.locator('#aboutDialog').evaluate((d) => d.open), 'About dialog opens');
const aboutText = (await page.locator('#aboutDialog').innerText()).replace(/\s+/g, ' ');
log('  about:', aboutText.slice(0, 260));
for (const needle of ['星愿提词', 'Starwish Teleprompter', 'DeepSeek V4.1 Flash 1017+1214', '北极幸运星', 'Arctic Lucky Star', 'https://space.bilibili.com/362493716', 'Python 3.14', 'JavaScript', 'V3.5 Release']) {
  assert(aboutText.includes(needle), 'About contains: ' + needle);
}
assert((await page.locator('#aboutBiliLink').getAttribute('href')) === 'https://space.bilibili.com/362493716', 'Bilibili link href correct');
const avatar = await page.evaluate(() => { const img = document.querySelector('#aboutDialog .author-avatar img'); return img ? { src: img.getAttribute('src'), complete: img.complete, w: img.naturalWidth, h: img.naturalHeight } : null; });
log('  avatar:', JSON.stringify(avatar));
assert(avatar && avatar.complete && avatar.w === 320 && avatar.h === 320, 'author avatar embedded and loaded');
await page.screenshot({ path: path.join(outDir, 'xy-about.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

log('[4] 网页模式仍正常');
const web = await context.newPage();
const webErrors = [];
web.on('console', (m) => { if (['error', 'warning'].includes(m.type())) webErrors.push(`[${m.type()}] ${m.text()}`); });
web.on('pageerror', (e) => webErrors.push(`[pageerror] ${e.message}`));
await web.goto(base + '/', { waitUntil: 'networkidle' });
await web.waitForFunction(() => window.__xingyuan?.app?.engine?.state === 'ready', null, { timeout: 25000 });
await web.waitForTimeout(500);
assert((await web.locator('.brand-text strong').textContent()) === '星愿提词', 'web brand renamed');
assert((await web.locator('.brand-text small').textContent()) === 'STARWISH TELEPROMPTER', 'web brand subtitle English');
assert(await web.locator('#appSidebar').isHidden(), 'sidebar hidden in web mode');
await web.click('#footerAbout');
await web.waitForTimeout(250);
assert(await web.locator('#aboutDialog').evaluate((d) => d.open), 'web footer About opens dialog');
await web.keyboard.press('Escape');
await web.click('#footerSettings');
await web.waitForTimeout(350);
await web.click('#uiThemePick button[data-ui-theme="dark"]');
await web.waitForTimeout(300);
assert((await web.evaluate(() => document.documentElement.dataset.uiTheme)) === 'dark', 'web mode theme switch works');
await web.keyboard.press('Escape');
await web.waitForTimeout(300);
await web.screenshot({ path: path.join(outDir, 'xy-web-dark.png') });
const webStatic = await web.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, header: getComputedStyle(document.querySelector('#siteHeader')).backgroundColor, studio: getComputedStyle(document.querySelector('#studio')).backgroundColor }));
log('  web dark surfaces:', JSON.stringify(webStatic));
await web.close();

log('\nconsole issues (app):', errors.length ? errors.join('\n') : 'none');
log('console issues (web):', webErrors.length ? webErrors.join('\n') : 'none');
await browser.close();
