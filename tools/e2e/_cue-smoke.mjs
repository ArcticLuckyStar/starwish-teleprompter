import { chromium } from 'playwright-core';
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base='http://127.0.0.1:8765';
const browser=await chromium.launch({executablePath:EDGE,headless:true});
const context=await browser.newContext({viewport:{width:1440,height:900}});
const page=await context.newPage();
const errors=[]; page.on('console',m=>{if(['error','warning'].includes(m.type()))errors.push(`[${m.type()}] ${m.text()}`)}); page.on('pageerror',e=>errors.push(`[pageerror] ${e.message}`));
await page.goto(base+'/?app=1',{waitUntil:'networkidle'});
await page.waitForFunction(()=>window.__xingyuan?.app?.engine?.state==='ready',null,{timeout:30000});
await page.waitForTimeout(500);
console.log('theme',await page.evaluate(()=>({ui:document.documentElement.dataset.uiTheme,sidebar:document.querySelector('#appSidebar').dataset.sidebarTheme,sidebarBrand:!!document.querySelector('#appSidebar .app-brand'),themeCards:document.querySelectorAll('#uiThemePick .sw-theme-card').length,sideCards:document.querySelectorAll('#sidebarThemePick .sw-side-card').length,version:document.querySelector('.app-version').textContent})));
// set script and insert marker at end
await page.evaluate(()=>{const e=document.querySelector('#editor'); e.innerHTML='<p>第一句测试文字。</p><p>第二段继续。</p>'; e.dispatchEvent(new Event('input',{bubbles:true}));});
await page.click('#cueInsertBtn'); await page.waitForTimeout(200);
console.log('popover',await page.evaluate(()=>({hidden:document.querySelector('#cuePopover').hidden,presets:[...document.querySelectorAll('#cuePresetList .cue-preset-text')].map(e=>e.textContent)})));
await page.click('.cue-preset-pick'); await page.waitForTimeout(300);
console.log('inserted',await page.evaluate(()=>({marks:[...document.querySelectorAll('#editor .cue-mark')].map(e=>e.textContent),stats:document.querySelector('#editorStats').textContent,html:document.querySelector('#editor').innerHTML})));
// add preset
await page.click('#cueInsertBtn'); await page.fill('#cuePresetInput','看镜头'); await page.click('#cuePresetAddBtn'); await page.waitForTimeout(200);
console.log('after add',await page.evaluate(()=>window.__xingyuan.app.settings.cuePresets));
// delete preset
await page.locator('.cue-preset-row[data-cue="看镜头"] .cue-preset-del').click(); await page.waitForTimeout(200);
console.log('after del',await page.evaluate(()=>window.__xingyuan.app.settings.cuePresets));
await page.keyboard.press('Escape');
// start scroll stage and inspect cue
await page.click('#modeScroll'); await page.click('#startBtn');
await page.waitForFunction(()=>window.__xingyuan.getState().stage==='run',null,{timeout:4000});
await page.waitForTimeout(500);
console.log('stage',await page.evaluate(()=>({units:window.__xingyuan.getState().total,cues:[...document.querySelectorAll('#stageTrack .stage-cue')].map(e=>e.textContent),text:document.querySelector('#stageTrack').innerText.slice(0,120)})));
await page.click('#doneBtn');
console.log('errors',errors);
await browser.close();
