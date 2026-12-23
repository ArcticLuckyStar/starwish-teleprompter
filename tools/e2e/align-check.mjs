import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.BASE_URL || 'http://127.0.0.1:8765';
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__xingyuan), null, { timeout: 15000 });

const results = await page.evaluate(() => {
  const api = window.__xingyuan;
  const unitsOf = (text) => api.buildReadingModel(text, { displayMode: 'original', fontSize: 44 }).units;
  const q = (text) => api.normalizeForAlign(text).slice(-52);
  const run = (script, query, cursor = 0, sens = 'standard') => {
    const units = unitsOf(script);
    const res = api.alignQueryToUnits(q(query), units, cursor, api.SENSITIVITY[sens]);
    return { total: units.length, end: res?.end ?? null, matches: res?.matches ?? 0, score: res ? Number(res.score.toFixed(2)) : 0 };
  };
  const cases = [];
  const add = (name, script, query, cursor, expect, sens = 'standard') => {
    const r = run(script, query, cursor, sens);
    cases.push({ name, ...r, expect, pass: expect(r) });
  };
  const S = '大家好，欢迎使用星愿提词。这是一款完全运行在本地的语音提词器，文字会随着你的声音向前推进。';
  add('exact prefix', S, '大家好欢迎使用星愿提词', 0, (r) => r.end === 11);
  add('homophones', S, '大家好欢迎使用生随题词', 0, (r) => r.end === 11);
  add('extra filler char', S, '大家好欢迎使用星愿提词这是一一款完全运行', 0, (r) => r.end === 19);
  add('incremental 2', S, '大家好欢迎使用星愿提词这是一款完全运行在本地的语音提词器', 11, (r) => r.end === 28);
  add('skip middle', S, '大家好欢迎使用星愿提词文字会随着你的声音向前推进', 0, (r) => r.end >= 33);
  add('stray noise short jump', '大家好欢迎使用提词器今天天气不错我们开始吧', '天气', 0, (r) => r.end === null || r.end <= 6);
  add('strong skip allowed', '第一句话我们开始第二句话继续推进现在进入第三部分请认真听讲', '第一句话我们开始现在进入第三部分请认真听讲', 0, (r) => r.end >= 24);
  add('backward recovery', '第一句话我们开始第二句话继续推进第三句话结束', '第一句话我们开始', 16, (r) => r.end === 8);
  add('backward needs evidence', '第一句话我们开始第二句话继续推进第三句话结束', '第一句', 16, (r) => r.end === null || r.end >= 14);
  add('repeated phrase', '今天我们来讲提词器今天我们来讲提词器', '今天我们来讲提词器今天我们来讲提词器', 0, (r) => r.end === 18);
  add('digits normalized', '2026年发布了第3代产品', '二零二六年发布了第三代产品', 0, (r) => r.end === 13);
  add('chinese numerals', '二零二六年发布了第三代产品', '2026年发布了第3代产品', 0, (r) => r.end === 13);
  add('english mixed', '我们支持 Wi-Fi 6 和 5G 网络', '我们支持wifi六和五g网络', 0, (r) => r.end === 14);
  add('robust rejects weak', '大家好欢迎使用提词器今天天气不错我们开始吧', '天气', 0, (r) => r.end === null || r.end <= 6, 'robust');
  return cases;
});
let failed = 0;
for (const c of results) {
  console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.name.padEnd(24)} total=${c.total} end=${c.end} matches=${c.matches} score=${c.score}`);
  if (!c.pass) failed += 1;
}
console.log(`\n${results.length - failed}/${results.length} alignment cases passed`);
await browser.close();
process.exit(failed ? 1 : 0);
