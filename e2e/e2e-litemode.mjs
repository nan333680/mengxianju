// e2e-litemode.mjs —— 精简模式（T3 / R44 P1-4，2026-12-12）。
//
// 要测的是【每轮请求数】真的按开关变：
//   clockMode=true （新装默认，跟现实走）  liteMode 关 → 4 / 开 → 3
//   clockMode=false（走剧情时间，不锁时间）liteMode 关 → 5 / 开 → 3
//
// ⚠️ 「5 次」不是普遍事实：节奏判定那处 else-if 前面挂着 !isRealClock()，
//    默认（跟现实走）根本进不去。两种设置都要测，只测一种就是漏路径（脑 19:12 裁定四）。
//
// 做法：
//   · fetch 换掉，按 max_tokens 认这一路（正文 2048 / 判断 1100 / 内心 800 /
//     状态卡 260 / 节奏判定 24），每条回不同的 usage —— 让下面「按用途排序」有区分度。
//   · 每轮前清空 __calls，发一条，等 4 秒（节奏判定是 setTimeout(1200) 才发）再数。
//   · 干扰源：新角色 + memNeedTidy 置 false，避免 tidyNow / 反思 / 预写混进来。
import puppeteer from 'puppeteer-core';
import { seedChar, pinLang, tap } from './e2e-helper.mjs';
import http from 'http';
import fs from 'fs';
import path from 'path';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p==='/') p='/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
// CI 的 runner 是 en-US，界面语言默认「跟随系统」→ 钉成中文（R59）。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r=>setTimeout(r,ms));

// ── 假模型：按 max_tokens 认路，各给不同用量 ───────────────
await page.evaluateOnNewDocument(() => {
  const of = window.fetch;
  window.__calls = [];
  window.fetch = async (url, opt) => {
    const u = String(url);
    if (!u.includes('/chat/completions')) return of(url, opt);
    let body = {};
    try { body = JSON.parse((opt && opt.body) || '{}'); } catch (e) { body = {}; }
    const mt = Number(body.max_tokens) || 0;
    const isStream = !!body.stream;
    // 阈值认路：2048 正文 / 1100 判断 / 800 内心 / 260 状态卡 / 24 节奏判定
    const kind = mt >= 2000 ? 'main' : mt >= 1000 ? 'director' : mt >= 700 ? 'inner' : mt >= 200 ? 'pose' : mt >= 20 ? 'clock' : 'other';
    const usage = kind === 'main' ? { prompt_tokens: 6000, completion_tokens: 300, total_tokens: 6300, prompt_cache_hit_tokens: 4800 }
      : kind === 'director' ? { prompt_tokens: 1500, completion_tokens: 100, total_tokens: 1600 }
      : kind === 'inner' ? { prompt_tokens: 800, completion_tokens: 60, total_tokens: 860 }
      : kind === 'pose' ? { prompt_tokens: 300, completion_tokens: 40, total_tokens: 340 }
      : { prompt_tokens: 60, completion_tokens: 5, total_tokens: 65 };
    window.__calls.push({ t: Date.now(), stream: isStream, mt, kind });
    if (isStream) {
      const enc = new TextEncoder();
      const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: '好。' } }] }) + '\n\n'
        + 'data: ' + JSON.stringify({ choices: [{ delta: {} }], usage: usage }) + '\n\n'
        + 'data: [DONE]\n\n';
      return new Response(new Blob([enc.encode(sse)]).stream(), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    const content = kind === 'clock' ? '{"beat":"short"}' : kind === 'pose' ? '{"where":"桌边"}' : '[]';
    return new Response(JSON.stringify({ choices: [{ message: { content } }], usage }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
});

let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };

await page.goto('http://127.0.0.1:'+port+'/', { waitUntil:'networkidle0', timeout:40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil:'networkidle0' });
await sleep(400);
const cid = await seedChar(page, '精简测试', { greeting: '（她抬头看了你一眼）嗯。' });
await pinLang(page, 'zh');

// 设置：apiKey 必须有（没 key 时 send() 早退，一次请求都不发）；两个子开关显式写成 true，
// 下面断言 6 靠它验「精简模式有没有偷偷改用户存的值」。
const putSettings = async (patch) => {
  await page.evaluate(async (p) => {
    const open = indexedDB.open('ai-companion');
    const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
    const tx = db.transaction('kv','readwrite');
    const st = tx.objectStore('kv');
    const old = await new Promise(r => { const q = st.get('settings'); q.onsuccess = () => r(q.result); });
    const v = Object.assign({}, (old && old.v) || {}, p);
    st.put({ k: 'settings', v });
    await new Promise(r => { tx.oncomplete = r; });
    db.close();
  }, patch);
};
const readSettings = async () => page.evaluate(async () => {
  const open = indexedDB.open('ai-companion');
  const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  db.close();
  return (rec && rec.v) || {};
});

await putSettings({ apiKey: 'sk-test', model: 'mock-model', baseUrl: 'http://127.0.0.1:1',
  clockMode: true, liteMode: false, poseCard: true, clockFlow: true });
await page.evaluate(async (c) => {
  const open = indexedDB.open('ai-companion');
  const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
  const tx = db.transaction('kv','readwrite');
  tx.objectStore('kv').put({ k: 'memNeedTidy:' + c, v: false });
  await new Promise(r => { tx.oncomplete = r; });
  db.close();
}, cid);
await page.reload({ waitUntil:'networkidle0' });
await sleep(500);
await page.click('#btn-chars'); await sleep(700);
await page.evaluate(() => {
  const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.textContent.includes('精简测试'));
  if (c) c.click();
});
await sleep(1200);

// 进「我的设置」：⚙ 只开抽屉，抽屉里的「我的设置」才调 bindSettings + renderUsagePanel。
// ⚠️ 直接点 #s-litemode 不行 —— 那时 onchange 还没绑上，只有 checkbox 自己在翻转（实测踩到）。
const openMine = async () => {
  await tap(page, '#btn-settings'); await sleep(600);
  await tap(page, '[data-wb-drawer="mine"]'); await sleep(1200);
};

/** 发一条消息，等 4 秒，返回这一轮的全部请求 */
async function round(text) {
  await page.evaluate(() => { window.__calls = []; });
  const t0 = await page.evaluate(() => Date.now());
  await page.evaluate((txt) => {
    const i = document.getElementById('input');
    i.value = txt;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  await tap(page, '#btn-send');
  await sleep(4000);   // 节奏判定 setTimeout(1200) 才发，4 秒够所有路都落地
  return page.evaluate((t0) => (window.__calls || []).filter(c => c.t >= t0), t0);
}
const kindsOf = (calls) => calls.map(c => c.kind).sort().join(',');
const mtsOf = (calls) => calls.map(c => c.mt).sort((a,b)=>a-b).join('/');

console.log('=== 1. 跟现实走（clockMode=true）：4 → 3 ===');
const a1 = await round('第一句');
t('精简模式关：恰好 4 个请求', a1.length === 4, 'got=' + a1.length + ' kinds=' + kindsOf(a1) + ' mt=' + mtsOf(a1));
t('这 4 个是 正文/内心/判断/状态卡', kindsOf(a1) === 'director,inner,main,pose', kindsOf(a1) + ' mt=' + mtsOf(a1));
t('其中含状态卡那一趟（max_tokens=260）', a1.some(c => c.mt === 260), 'mt=' + mtsOf(a1));

// 打开精简模式（走设置页，顺便验子开关变灰）
await openMine();
const dis1 = await page.evaluate(() => ({
  box: !!document.getElementById('s-litemode'),
  pose: document.getElementById('s-posecard').disabled,
  clock: document.getElementById('s-clockflow').disabled,
}));
t('设置页里有「精简模式」开关', dis1.box);
t('（打开前）两个子开关可点', dis1.pose === false && dis1.clock === false);
await tap(page, '#s-litemode'); await sleep(700);
const dis2 = await page.evaluate(() => ({
  on: document.getElementById('s-litemode').checked,
  pose: document.getElementById('s-posecard').disabled,
  clock: document.getElementById('s-clockflow').disabled,
  tip: document.getElementById('s-posecard').title,
}));
t('点一下开关就打开', dis2.on === true);
t('开着时 s-posecard / s-clockflow 都变灰（disabled）', dis2.pose === true && dis2.clock === true,
  'pose=' + dis2.pose + ' clock=' + dis2.clock);
t('变灰的开关带说明（title 非空）', !!dis2.tip, 'title=' + JSON.stringify(dis2.tip));
await page.reload({ waitUntil:'networkidle0' }); await sleep(600);

const a2 = await round('第二句');
t('精简模式开：恰好 3 个请求', a2.length === 3, 'got=' + a2.length + ' kinds=' + kindsOf(a2) + ' mt=' + mtsOf(a2));
t('这 3 个是 正文/内心/判断（独白与判断没被关）', kindsOf(a2) === 'director,inner,main', kindsOf(a2) + ' mt=' + mtsOf(a2));
t('状态卡那一趟没了（无 max_tokens=260）', !a2.some(c => c.mt === 260), 'mt=' + mtsOf(a2));

console.log('');
console.log('=== 2. 走剧情时间（clockMode=false）：5 → 3 ===');
await putSettings({ clockMode: false, liteMode: false });
await page.reload({ waitUntil:'networkidle0' }); await sleep(600);
const b1 = await round('第三句');
t('精简模式关：恰好 5 个请求', b1.length === 5, 'got=' + b1.length + ' kinds=' + kindsOf(b1) + ' mt=' + mtsOf(b1));
t('这 5 个含节奏判定（max_tokens=24）与状态卡（260）', b1.some(c => c.mt === 24) && b1.some(c => c.mt === 260), 'mt=' + mtsOf(b1));

await openMine();
await tap(page, '#s-litemode'); await sleep(700);
await page.reload({ waitUntil:'networkidle0' }); await sleep(600);
const b2 = await round('第四句');
t('精简模式开：恰好 3 个请求', b2.length === 3, 'got=' + b2.length + ' kinds=' + kindsOf(b2) + ' mt=' + mtsOf(b2));
t('节奏判定（24）与状态卡（260）都没了', !b2.some(c => c.mt === 24) && !b2.some(c => c.mt === 260), 'mt=' + mtsOf(b2));

console.log('');
console.log('=== 3. 关回去之后子开关恢复 ===');
await openMine();
await tap(page, '#s-litemode'); await sleep(700);
const dis3 = await page.evaluate(() => ({
  on: document.getElementById('s-litemode').checked,
  pose: document.getElementById('s-posecard').disabled,
  clock: document.getElementById('s-clockflow').disabled,
}));
t('关回去之后两个都恢复可点', dis3.on === false && dis3.pose === false && dis3.clock === false,
  'on=' + dis3.on + ' pose=' + dis3.pose + ' clock=' + dis3.clock);

console.log('');
console.log('=== 4. 用户自己存的值一个字没动（防用 saveSettings 偷偷改设置）===');
const st = await readSettings();
t('settings.poseCard 仍是 true', st.poseCard === true, 'poseCard=' + JSON.stringify(st.poseCard));
t('settings.clockFlow 仍是 true', st.clockFlow === true, 'clockFlow=' + JSON.stringify(st.clockFlow));
t('settings.liteMode 已被落库（当前 false）', st.liteMode === false, 'liteMode=' + JSON.stringify(st.liteMode));

console.log('');
console.log('=== 5. 面板：按用途给 token / 正文排最前 / 命中率一行 ===');
await sleep(1200);   // 等记账落库（USAGE_FLUSH_MS=1000）
const usedKinds = await page.evaluate(async () => {
  const open = indexedDB.open('ai-companion');
  const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
  const keys = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => r(q.result); });
  const set = {};
  for (const k of keys) {
    const ks = String(k);
    if (!ks.startsWith('usage:') || ks === 'usage:index') continue;
    const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); });
    const rows = (rec && Array.isArray(rec.v)) ? rec.v : [];
    for (const row of rows) if (row && row.k) set[row.k] = (set[row.k] || 0) + 1;
  }
  db.close();
  return set;
});
// ⚠️ 选择器 0.5.9.25 换过（R47 项 2）：原来是 `#usage-body .field`。
//    旧断言的前提：用量面板每一类 / 每个角色都渲染成一个 .field（表单行，竖排两行 + 16px）。
//    从 0.5.9.25 起不成立了 —— 那正是用户报的「太长、占地方、丑」，面板改成了 .usage-row
//    （一行一项，名字左、数字右，等宽数字），前 5 名常显、其余折叠。
//    为什么新行为更对：.field 是给表单用的（竖排 + 16px 底距），拿它渲染数据，3 个角色 + 10 类
//    就是 13 行 × (两行字 + 16px)，一屏就满了。断言的内容（每行带 tokens / 行数 / 排序）一个字没改。
const body = await page.evaluate(() => {
  const els = [...document.querySelectorAll('#usage-body .usage-row')];
  return els.map(e => e.textContent);
});
const KIND_NAMES = ['正文','主动消息','内心','判断','状态卡','识图','时间推进','反思','记忆','大纲','小说层','测试连接','未标注'];
const kindRows = body.filter(txt => KIND_NAMES.some(n => txt.startsWith(n)));
t('按用途每行都带 tokens', kindRows.length > 0 && kindRows.every(txt => txt.includes('tokens')),
  'kindRows=' + JSON.stringify(kindRows));
t('按用途行数 = 出现过的 kind 数', kindRows.length === Object.keys(usedKinds).length,
  'rows=' + kindRows.length + ' kinds=' + JSON.stringify(usedKinds));
const iMain = kindRows.findIndex(x => x.startsWith('正文'));
const iInner = kindRows.findIndex(x => x.startsWith('内心'));
const iPose = kindRows.findIndex(x => x.startsWith('状态卡'));
t('正文排在内心/状态卡之前（按 token 降序，不按次数）',
  iMain >= 0 && (iInner < 0 || iMain < iInner) && (iPose < 0 || iMain < iPose),
  '正文=' + iMain + ' 内心=' + iInner + ' 状态卡=' + iPose + ' rows=' + JSON.stringify(kindRows));
const noteHtml = await page.evaluate(() => (document.getElementById('usage-body') || {}).textContent || '');
t('有缓存命中那一行', noteHtml.includes('缓存命中'), noteHtml.slice(-120));

console.log('');
console.log('=== 6. 源码：两处门都在 ===');
const src = fs.readFileSync(WWW + '/js/app.js', 'utf8');
// b 类（0.5.9.34 状态 v2）：旧断言写死 `const poseOn = …` —— v2 起 poseOn 提到函数顶层
// let（try#2 的 postPoseAfter 也要用，跨 try 边界不能块级 const），赋值表达式本身一字没变。
t('门一 poseOn 里有 S.liteMode !== true',
  /poseOn = S\.poseCard !== false && S\.liteMode !== true && !!S\.apiKey;/.test(src));
t('门二 clockFlow 分支里有 S.liteMode !== true',
  /\} else if \(S\.clockFlow !== false && S\.liteMode !== true && !isRealClock\(\)/.test(src));

console.log('');
console.log('=== 7. 无 JS 错误 ===');
t('全程无 JS 错误', errs.length === 0, errs.slice(0,2).join(' | '));

console.log('');
console.log('pass=' + pass + ' fail=' + fail);
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
