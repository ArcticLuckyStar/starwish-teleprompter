import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const out = process.env.OUT || 'shot-desktop.png';

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
console.log('engine state:', await page.evaluate(() => window.__xingyuan?.getState?.().engine));
console.log('state:', JSON.stringify(await page.evaluate(() => window.__xingyuan?.getState?.())));
await page.screenshot({ path: out, fullPage: process.env.FULL === '1' });
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
