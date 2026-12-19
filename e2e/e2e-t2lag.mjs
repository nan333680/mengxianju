// e2e-t2lag.mjs —— T2 卡顿三件（R44 §三，2026-12-12）。
//
// 要测的三件事都发生在「一个最长 90 秒的模型调用挡在关键路径上」那几秒里：
//   P0-1  tidyNow 不再被 await（否则重新生成要排队等它）
//   P0-2  等整理那段时间里，用户改了输入框 / 发了新消息，旧操作回来不许抢焦点、不许盖现场
//   P1-1  重绘改走 renderMessagesIfIdle（生成中不销毁正在上屏的气泡）
//
// 做法：把 fetch 换掉，让【非流式】请求（记忆整理那一趟）挂 5 秒，
// 流式请求（正文）立刻回。真模型几百毫秒，挂住才看得见那个窗口。
//
// ⚠️ 断言 1 用「重新生成」而不是「编辑重发」：编辑重发不会自动重新生成，
//    它只是把原文回填到输入框、等你改完点发送 —— 拿它测「重新生成的请求已发出」是测不到的。
import puppeteer from 'puppeteer-core';
import { seedChar, pinLang } from './e2e-helper.mjs';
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

// ── 假模型：非流式挂 5 秒 ─────────────────────────────
const SLOW_MS = 5000;
await page.evaluateOnNewDocument((slow) => {
  const of = window.fetch;
  window.__calls = [];
  window.fetch = async (url, opt) => {
    const u = String(url);
    if (!u.includes('/chat/completions')) return of(url, opt);
    let body = {};
    try { body = JSON.parse((opt && opt.body) || '{}'); } catch (e) { body = {}; }
    const isStream = !!body.stream;
    window.__calls.push({ t: Date.now(), stream: isStream });
    // ⚠️ 只挂【记忆整理】那一趟。其它非流式（内心 / 判断 / 状态卡）也会出现在这一轮里，
    //    把它们一起挂住等于把正文拖到 5 秒后，测的就不是 tidyNow 了（实测踩到）。
    const _sys = ((body.messages || []).find(m => m.role === 'system') || {}).content || '';
    const isTidy = String(_sys).includes('现在要整理的记忆') || String(_sys).includes('【现在要整理');
    if (isStream) {
      const enc = new TextEncoder();
      const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: '好' } }] }) + '\n\n' + 'data: [DONE]\n\n';
      return new Response(new Blob([enc.encode(sse)]).stream(), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (isTidy) { window.__calls[window.__calls.length - 1].tidy = true; await new Promise(r => setTimeout(r, slow)); }
    return new Response(JSON.stringify({
      choices: [{ message: { content: '[]' } }],
      usage: { prompt_tokens: 12, completion_tokens: 2 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}, SLOW_MS);

let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };

await page.goto('http://127.0.0.1:'+port+'/', { waitUntil:'networkidle0', timeout:40000 });
await sleep(1500);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil:'networkidle0' });
await sleep(400);
await seedChar(page, '卡顿测试', { greeting: '（她看了你一眼）你来了。', extra: { longMemory: true } });
await pinLang(page, 'zh');
// 必须给一个 key：没有 key 时 send() 会提前 return，「重新生成」根本不会发请求，
// 断言 1 就测不到东西（实测：真发了 0 次）。
await page.evaluate(async () => {
  const open = indexedDB.open('ai-companion');
  const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
  const tx = db.transaction('kv','readwrite');
  const st = tx.objectStore('kv');
  const old = await new Promise(r => { const q = st.get('settings'); q.onsuccess = () => r(q.result); });
  const v = Object.assign({}, (old && old.v) || {}, { apiKey: 'sk-test', model: 'mock-model', baseUrl: 'http://127.0.0.1:1' });
  st.put({ k: 'settings', v });
  await new Promise(r => { tx.oncomplete = r; });
  db.close();
});
await page.reload({ waitUntil:'networkidle0' }); await sleep(400);
await page.click('#btn-chars'); await sleep(700);
await page.evaluate(() => {
  const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.textContent.includes('卡顿测试'));
  if (c) c.click();
});
await sleep(1200);
await page.evaluate(async () => {
  const open = indexedDB.open('ai-companion');
  const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
  const cs = await new Promise(r => { const q = db.transaction('characters').objectStore('characters').getAll(); q.onsuccess=()=>r(q.result); });
  const cid = (cs.find(c => c.name === '卡顿测试') || cs[0]).id;
  const tx = db.transaction('messages','readwrite');
  const st = tx.objectStore('messages');
  const base = Date.now() + 1000;
  st.put({ id:'t2-u', charId:cid, role:'user', content:'第一句', images:[], ts: base });
  st.put({ id:'t2-a', charId:cid, role:'assistant', content:'第二句', images:[], ts: base + 1000 });
  await new Promise(r => { tx.oncomplete = r; });
  db.close();
});
await page.reload({ waitUntil:'networkidle0' });
await page.waitForFunction(() => document.querySelectorAll('#messages .msg').length >= 2, { timeout: 20000 }).catch(()=>{});

const msgCenter = async (i) => {
  await page.waitForFunction((i) => !!document.querySelectorAll('.msg')[i], { timeout: 10000 }, i).catch(()=>{});
  return page.evaluate((i) => {
    const el = document.querySelectorAll('.msg')[i];
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
  }, i);
};
const longPress = async (i) => {
  const { x, y } = await msgCenter(i);
  await page.touchscreen.touchStart(x, y);
  await sleep(620);
  await page.evaluate((i) => {
    const el = document.querySelectorAll('.msg')[i];
    if (el) el.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true }));
  }, i);
  await sleep(350);
  await page.touchscreen.touchEnd();
  await sleep(250);
};
const clearMenus = () => page.evaluate(() => document.querySelectorAll('.msg-menu').forEach(m=>m.remove()));
// 按内容找 .msg 索引：开场白也在里面，写死下标一定错位
const idxOf = (txt) => page.evaluate((t) => {
  const els = [...document.querySelectorAll('#messages .msg')];
  return els.findIndex(e => e.textContent.includes(t));
}, txt);
const clickAct = async (k) => {
  const has = await page.$$eval('.msg-menu [data-k="' + k + '"]', els => els.length);
  if (!has) { await page.click('.msg-menu [data-more]'); await sleep(220); }
  await page.click('.msg-menu [data-k="' + k + '"]');
};

console.log('=== 1. 重新生成不再等记忆整理（P0-1）===');
await clearMenus();
await longPress(await idxOf('第二句'));
await clickAct('regen');
const tRegen = Date.now();
// 1 秒内：页面可交互（输入框在、没被 busy 冻住）
await sleep(1000);
const aliveIn1s = await page.evaluate(() => {
  const i = document.getElementById('input');
  return !!i && !i.disabled;
});
t('点「重新生成」后 1 秒内页面可交互', aliveIn1s);
// 判据取 3 秒：整理那趟挂的是 5 秒，只要在这之前发出去就说明没等它。
// 不能卡 1 秒 —— send() 自己要先读库、拼提示词，实测这段就要一秒多。
await sleep(2000);
const streamBy3s = await page.evaluate((t0) => (window.__calls || []).filter(c => c.stream && c.t >= t0).length, tRegen);
const slowCalls = await page.evaluate((t0) => (window.__calls || []).filter(c => c.tidy && c.t >= t0).length, tRegen);
t('3 秒内重新生成的请求已发出（整理那趟还挂着 5 秒）', streamBy3s >= 1,
  'stream=' + streamBy3s + ' / 整理请求=' + slowCalls);
t('（前提）这一轮确实有记忆整理在挂着', slowCalls >= 1, '整理请求=' + slowCalls);

console.log('');
console.log('=== 2. 窗口内用户改字，光标不被抢（P0-2）===');
await sleep(SLOW_MS);   // 等这一轮的整理回来，别再污染下一段
await clearMenus();
await longPress(await idxOf('第一句'));
await clickAct('edit');
await sleep(600);        // 此刻 tidyNow 还挂在那 5 秒里
const mid = await page.evaluate(() => {
  const i = document.getElementById('input');
  i.value = '我自己改的字';
  i.focus();
  i.setSelectionRange(2, 2);
  return { sel: i.selectionStart, len: i.value.length };
});
t('改字后光标停在中间（准备条件）', mid.sel === 2, 'sel=' + mid.sel);
// ① 收尾那句 toast：不 await 才会在 2 秒内出现；改回 await 会被拖到 5 秒后（脑 15:00 指的判据）
const toastBy2s = await page.waitForFunction(
  () => document.body.textContent.includes('改完点发送'), { timeout: 1400 }
).then(() => true).catch(() => false);
t('点「编辑重发」后 2 秒内出现收尾提示（不 await 才对）', toastBy2s);
await sleep(SLOW_MS + 1500);   // 等编辑重发那一路全部回来
const after = await page.evaluate(() => {
  const i = document.getElementById('input');
  return { sel: i.selectionStart, val: i.value };
});
t('整理回来后光标没被丢到末尾', after.sel === 2, 'sel=' + after.sel + ' / 值=' + after.val);

console.log('');
console.log('=== 3. 窗口内发新消息，现场不被旧操作盖掉（P0-2 + P1-1）===');
// ⚠️ 上一段「编辑重发」已经把两条种子全删了（它删的是这条及之后的所有消息）。
//    这里必须重新铺一份数据，否则 idxOf 返回 -1，后面崩在 getBoundingClientRect。
await page.evaluate(async () => {
  const open = indexedDB.open('ai-companion');
  const db = await new Promise(r => { open.onsuccess = () => r(open.result); });
  const cs = await new Promise(r => { const q = db.transaction('characters').objectStore('characters').getAll(); q.onsuccess=()=>r(q.result); });
  const cid = (cs.find(c => c.name === '卡顿测试') || cs[0]).id;
  const tx = db.transaction('messages','readwrite');
  const st = tx.objectStore('messages');
  const base = Date.now() + 20000;
  st.put({ id:'t2-u2', charId:cid, role:'user', content:'窗口种子甲', images:[], ts: base });
  st.put({ id:'t2-a2', charId:cid, role:'assistant', content:'窗口种子乙', images:[], ts: base + 1000 });
  await new Promise(r => { tx.oncomplete = r; });
  db.close();
});
await page.reload({ waitUntil:'networkidle0' });
await page.waitForFunction(() => document.querySelectorAll('#messages .msg').length >= 2, { timeout: 20000 }).catch(()=>{});
await page.evaluate(() => { const i = document.getElementById('input'); i.value = ''; });
await clearMenus();
await longPress(await idxOf('窗口种子甲'));
await clickAct('edit');
await sleep(500);        // 整理还挂着
await page.evaluate(() => {
  const i = document.getElementById('input');
  i.value = '窗口里发的新消息';
  i.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('btn-send').click();
});
// ② 令牌守卫【行为上测不出来】，改源码断言。
//    原因：P0-1 修好之后收尾不再被 tidyNow 拖住 —— 点下去几毫秒 toast 就出来了，
//    用户再发消息时它早就完成，所以「窗口里发消息 → 旧操作不许出 toast」这个场景
//    在当前代码里根本不成立（删掉 guard 也不会红）。令牌现在是「备而不用」的保险。
//    真正锁住它的方式：断言那次 return 真的在（且两个条件都在）。
await sleep(SLOW_MS + 1500);
const st3 = await page.evaluate(() => ({
  n: document.querySelectorAll('#messages .msg').length,
  ph: document.querySelectorAll('#messages .gen-text').length,
  hasNew: document.body.textContent.includes('窗口里发的新消息'),
}));
// ⚠️ 「只留一个占位气泡」这条【撤掉了】：把 renderMessagesIfIdle 改回 renderMessages
//    试过，无论如何都不红（占位气泡后面会被别的路径补回来，DOM 上看不出差别）。
//    按 AGENTS.md §三，测不出来的不留 —— P1-1 改用下面的源码断言锁。
t('窗口里发的新消息还在（冒烟：整条链路没崩）', st3.hasNew, 'msg=' + st3.n + ' 占位=' + st3.ph);

console.log('');
console.log('=== 4. P1-1 的调用点（源码，行为测不出来）===');
const src = fs.readFileSync(WWW + '/js/app.js', 'utf8');
t('edit 分支那次重绘走的是 renderMessagesIfIdle',
  /await renderMessagesIfIdle\(\);\s*\n\s*inp\.focus\(\)/.test(src));
// regen 那处：IfIdle 后面紧跟的是 tidyNow（不 await）。用它当锚，改回真重绘就会红。
t('regen 分支那次重绘也走 IfIdle',
  /await renderMessagesIfIdle\(\);\s*\n\s*\/\/ 不 await（T2 P0-1）/.test(src));
t('renderMessages() 内部那句 box.innerHTML 没被改（22 个调用点要它）', /box\.innerHTML = ''/.test(src));
t('令牌守卫两个条件都在（序号 + 角色）',
  /if \(myOp !== _opSeq \|\| curCharId !== opChar\) return;/.test(src));

console.log('');
console.log('=== 5. 无 JS 错误 ===');
t('全程无 JS 错误', errs.length === 0, errs.slice(0,2).join(' | '));

console.log('');
console.log('pass=' + pass + ' fail=' + fail);
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
