// e2e-r61.mjs —— 0.6.0.2（R61）：缓存前缀稳定化（窗口起点钉住 + 批式收窗）
//
// 验收（docs/R61-工单草案-缓存前缀稳定化.md v1 §4）：
//   1. 60→90 条之间连续约 15 次主请求，sysStable+history 逐字不变、只在尾部追加；
//      超过 HIGH（91 条那次）收窗一次 → 新 anchor = 旧窗口 0-based 31 → 取 31..90；此后又稳。
//   2. 负向：改回 slice(-n) 必红（手做，记 log md）。
//   3. 分支重来 / 删除 / 换角色 / 清空：不崩，旧锚作废，回旧规则窗口。
//   4. 预算挤压：调小 ctxBudget → 收到 ≤0.7×histBudget、≥2 条；此后到再 >0.9 不裁；不回补。
//   5. LOW 改变（轮数滑条 / epic 抬 30）：补/收一次；再稳。
//   6. <LOW 条对话：请求 messages 与改前逐字一致。
//   7. 超长重试：收窗后 ctxFit.dropped=0、服务端仍 overflow → trial.dropped>0 才重试，锚不动。
//
// 自己盖假 OpenAI 端点（拦截 /chat/completions）—— 不需要真 key。
import puppeteer from 'puppeteer-core';
import { seedChars, waitIdle } from './e2e-helper.mjs';
import { readCode } from './e2e-src.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const NL = String.fromCharCode(10);
let pass = 0, fail = 0;
const t = (n, ok, ex) => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex !== undefined ? '  -> ' + JSON.stringify(ex) : '')); } };

/** 从源码里抠出一个顶层 function（按大括号配平） */
function cut(src, mark) {
  const i = src.indexOf(mark);
  if (i < 0) throw new Error('源码里找不到 ' + mark);
  let depth = 0, started = false, end = -1;
  for (let k = src.indexOf('{', i); k < src.length; k++) {
    if (src[k] === '{') { depth++; started = true; }
    else if (src[k] === '}') { depth--; if (started && depth === 0) { end = k + 1; break; } }
  }
  if (end < 0) throw new Error('括号没配平：' + mark);
  return src.slice(i, end);
}

const appCode = readCode(WWW + '/js/app.js');
const api = await import(pathToFileURL(WWW + '/js/api.js').href);

console.log('=== 1. 纯函数：histWinBounds / decideHistWindow ===');
const histWinBounds = new Function(cut(appCode, 'function histWinBounds(') + '; return histWinBounds;')();
const decideHistWindow = new Function(cut(appCode, 'function decideHistWindow(') + '; return decideHistWindow;')();
const squeezeHistWindow = new Function('estimateMessagesTokens', 'estimateMsgTokens',
  cut(appCode, 'function squeezeHistWindow(') + '; return squeezeHistWindow;')(api.estimateMessagesTokens, api.estimateMsgTokens);

{
  const b = histWinBounds(30);
  t('LOW/HIGH：30 轮 → 60/90', b.LOW === 60 && b.HIGH === 90, b);
  const b2 = histWinBounds(20);
  t('20 轮 → 40/60（BATCH=⌊LOW/2⌋）', b2.LOW === 40 && b2.HIGH === 60, b2);
  const b3 = histWinBounds(0);
  t('0 → 按 20 兜底（同旧 (rounds||20)*2）', b3.LOW === 40 && b3.HIGH === 60, b3);
}
const mkPath = (n) => Array.from({ length: n }, (_, i) => ({ id: 'm' + i, role: i % 2 ? 'assistant' : 'user', content: 'c' + i }));
{
  const p = mkPath(61); const d = decideHistWindow(p, null, 60, 90);
  t('无锚：path61 → 窗口 60（旧 slice(-60) 的起点 index 1）', d.win.length === 60 && d.anchorId === 'm1' && d.dirty === true, { len: d.win.length, anchor: d.anchorId });
}
{
  const p = mkPath(61); const d = decideHistWindow(p, { id: 'm1', low: 60 }, 60, 90);
  t('有锚、LOW 没变：窗口 = 锚→尾 60 条，不写 kv', d.win.length === 60 && d.anchorId === 'm1' && d.dirty === false);
}
{
  const p = mkPath(63); const d = decideHistWindow(p, { id: 'm1', low: 60 }, 60, 90);
  t('锚定后窗口随新消息长（63−1=62，不再 slice）', d.win.length === 62 && d.anchorId === 'm1' && d.dirty === false, d.win.length);
}
{
  const p = mkPath(91); const d = decideHistWindow(p, { id: 'm0', low: 60 }, 60, 90);
  t('★ 91 条（>HIGH）→ 一次收到末尾 LOW：新锚=旧窗 0-based 31（91−60）', d.anchorId === 'm31' && d.win.length === 60 && d.win[0].id === 'm31', d.anchorId);
  t('收的是旧窗口 31..90', d.win[0].id === 'm31' && d.win[d.win.length - 1].id === 'm90');
  t('dirty=true（要让写 kv）', d.dirty === true);
}
{
  const p = mkPath(90); const d = decideHistWindow(p, { id: 'm0', low: 60 }, 60, 90);
  t('正好 HIGH=90 还不收窗', d.anchorId === 'm0' && d.win.length === 90 && d.dirty === false);
}
{
  const p = mkPath(80); const d = decideHistWindow(p, { id: 'm70', low: 20 }, 60, 90);
  t('LOW 变了（20→30 轮）：win<LOW 且够条 → 往前补到 LOW', d.anchorId === 'm20' && d.win.length === 60 && d.dirty, d.anchorId);
}
{
  const p = mkPath(100); const d = decideHistWindow(p, { id: 'm0', low: 20 }, 60, 90);
  t('LOW 变了（从小变大）：win>HIGH → 收到末尾 LOW', d.anchorId === 'm40' && d.win.length === 60, d.anchorId);
}
{
  const p = mkPath(80); const d = decideHistWindow(p, { id: 'm10', low: 20 }, 60, 90);
  t('LOW 变了但窗在 LOW..HIGH 里 → 只记 low（dirty），锚不动', d.anchorId === 'm10' && d.win.length === 70 && d.dirty);
}
{
  const p = mkPath(61); const d = decideHistWindow(p, { id: 'zzz', low: 60 }, 60, 90);
  t('锚不在 path → 当没锚：回旧规则 slice(-LOW)（不崩）', d.win.length === 60 && d.anchorId === 'm1' && d.dirty);
}
{
  const d = decideHistWindow([], null, 60, 90);
  t('空 path → 空窗不炸', d.win.length === 0 && d.anchorId === '');
}

console.log('');
console.log('=== 2. 纯函数：squeezeHistWindow（0.9 触发 / 收到 ≤0.7 / minKeep 2） ===');
const mkArr = (n) => Array.from({ length: n }, (_, i) => ({ role: 'user', content: '字'.repeat(100), id: 'q' + i }));
{
  const a = mkArr(10); const tok = api.estimateMessagesTokens(a);
  t('基准：10×100 字 = 1040 token', tok === 1040, tok);
  t('没超 0.9 → 不动', squeezeHistWindow(a, 1200) === 0);
  t('超 0.9 → 丢到 ≤0.7：k=3（1040→728 ≤770）', squeezeHistWindow(a, 1100) === 3, squeezeHistWindow(a, 1100));
  const left = api.estimateMessagesTokens(a.slice(3));
  t('收到的 ≤0.7×histBudget', left <= 0.7 * 1100, left);
  t('滞回：再算一次（728 ≤ 0.9×1100）不动', squeezeHistWindow(a.slice(3), 1100) === 0);
  t('预算极紧 → 至少留 2 条（minKeep）', squeezeHistWindow(a, 1) === 8);
}

console.log('');
console.log('=== 3. 源码接线：R61 真的接在 send 上 ===');
t('app.js import 了 estimateMessagesTokens', appCode.includes('estimateMessagesTokens'));
t('send 用 histWin:<charId> 存窗口起点', appCode.includes("'histWin:' + myCharId"));
t('send 调 decideHistWindow(histPath, histSt, histLow, histHigh)', appCode.includes('decideHistWindow(histPath, histSt, histLow, histHigh)'));
t('send 不再调旧 buildHistory(myCharId…)；outline 那处还留着', !appCode.includes('buildHistory(myCharId') && appCode.includes('buildHistory(curCharId, Math.min('));
t('预算挤压在 histBudget 之后调 squeezeHistWindow(past, histBudget)', appCode.includes('squeezeHistWindow(past, histBudget)'));
t('超长重试旧门已拆：trial.dropped 比较', appCode.includes('const trial = fitHistoryByBudget(histPast, reduced);') && appCode.includes('trial.dropped > ctxFit.dropped'));

console.log('');
console.log('=== 4. 浏览器：假 OpenAI 端点 + 播种 60 条 ===');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { const x = m.text(); if (x.includes('[ctx]')) console.log('    [page] ' + x); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let replyText = '好的。';
let forceOverflow = 0;
const mainReqs = [];
await page.setRequestInterception(true);
page.on('request', req => {
  if (req.method() === 'OPTIONS') {
    req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } }).catch(() => {}); return;
  }
  if (!req.url().includes('/chat/completions')) { req.continue().catch(() => {}); return; }
  let b = {}; try { b = JSON.parse(req.postData() || '{}'); } catch { b = {}; }
  if (b.stream) {
    mainReqs.push(b.messages || []);
    if (forceOverflow > 0) {
      forceOverflow--;
      req.respond({ status: 400, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: { message: "This model's maximum context length is 65536 tokens. Please reduce the length of the messages.", type: 'invalid_request_error' } }) }).catch(() => {});
      return;
    }
    const body = 'data: ' + JSON.stringify({ choices: [{ delta: { content: replyText } }] }) + NL + NL + 'data: [DONE]' + NL + NL;
    req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'text/event-stream', body }).catch(() => {}); return;
  }
  req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
    body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) }).catch(() => {});
});

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 60000 });
await sleep(1000);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(800);
await seedChars(page, [{ id: 'r61', name: 'R61主角', greeting: '', extra: { contextRounds: 30, verbosity: 'medium', kaomojiFreq: 0, emojiFreq: 0 } }]);
const seeded = await page.evaluate(async () => {
  const { kv, msgs } = await import('./js/db.js');
  const s = Object.assign({}, (await kv.get('settings', {})) || {}, {
    apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', provider: 'deepseek',
    model: 'deepseek-flash', visionModel: 'deepseek-flash',
    contextBudget: 200000, liveV2: false, longMemory: false, clockFlow: false,
    autoArchive: false, worldbookOn: false, searchOn: false, showUsage: false,
    liteMode: true, poseCard: false, lifeSelf: false
  });
  await kv.set('settings', s);
  const base = Date.now() - 1000000;
  const list = [];
  for (let i = 0; i < 60; i++) {
    list.push({ id: 'h' + i, charId: 'r61', role: i % 2 ? 'assistant' : 'user',
      content: (i % 2 ? '回应' : '历史') + i, parentId: i ? 'h' + (i - 1) : '', ts: base + i });
  }
  await msgs.addMany(list);
  await kv.set('branch:r61', 'h59');
  await kv.set('lastCharId', 'r61');
  return { n: list.length };
});
t('播种了 60 条（一条链，叶子 h59）', seeded.n === 60);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
await page.waitForFunction(() => { const e = document.getElementById('chat-name'); return e && e.textContent.includes('R61'); }, { timeout: 20000 }).catch(() => null);

const histOf = (m) => (Array.isArray(m) && m.length >= 4) ? m.slice(1, m.length - 2) : [];
const getWin = () => page.evaluate(async () => { const { kv } = await import('./js/db.js'); return await kv.get('histWin:r61', null); });
const getPath = () => page.evaluate(async () => {
  const { msgs } = await import('./js/db.js'); const b = await import('./js/branch.js');
  const p = await b.activePath('r61', await msgs.list('r61'));
  return p.map(m => ({ id: m.id, role: m.role, content: m.content }));
});
const sendCap = async (text) => {
  const from = mainReqs.length;
  await page.evaluate((x) => { const el = document.getElementById('input'); el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await sleep(80);
  await page.evaluate(() => document.getElementById('btn-send').click());
  await waitIdle(page, 8000, 60000);
  await sleep(250);
  return mainReqs.slice(from);
};

t('起始：还没有 histWin 锚', (await getWin()) === null);
let rs = await sendCap('起头');
t('第一次 send 只发 1 条主请求', rs.length === 1, rs.length);
let m0 = rs[0];
let h0 = histOf(m0);
t('请求结构 = [sysStable, …历史, turnNote, 用户]', m0[0].role === 'system' && m0[m0.length - 2].role === 'system' && m0[m0.length - 1].role === 'user', m0.slice(-2).map(x => x.role));
t('首轮窗口 60（历史段 60 条；buildHistory 时活动 path 还没含本轮 um）', h0.length === 60, h0.length);
t('历史从 h0 开始（旧 slice(-60) 的起点）', h0[0].content.includes('历史0'), h0[0].content.slice(0, 40));
let w0 = await getWin();
t('kv 写回锚：{ id: h0, low: 60 }', !!w0 && w0.id === 'h0' && w0.low === 60, w0);

let prevHist = h0; let grown = true; let counts = [h0.length]; const sysSeen = [m0[0].content];
for (let k = 2; k <= 16; k++) {
  const rr = await sendCap('轮' + k);
  if (rr.length !== 1) { grown = false; console.log('    第 ' + k + ' 次不是 1 条主请求：' + rr.length); break; }
  const mm = rr[0]; sysSeen.push(mm[0].content);
  const h = histOf(mm); counts.push(h.length);
  if (h.length !== prevHist.length + 2 || JSON.stringify(h.slice(0, prevHist.length)) !== JSON.stringify(prevHist)) grown = false;
  prevHist = h;
}
t('★ 60→90 的连续 15 次请求：sysStable+history 逐字不变、只在尾部追加', grown);
t('历史段逐次 +2：60 → 90（16 次请求）', counts.length === 16 && counts[0] === 60 && counts[15] === 90 && counts.every((x, i) => x === 60 + 2 * i), counts.slice(0, 4).concat(counts.slice(-3)));
t('sysStable 逐字没变', sysSeen.every(x => x === sysSeen[0]));

const pBefore = await getPath();
const cutRs = await sendCap('收窗轮');
t('第 17 次（窗口 90→92 条时，>HIGH）收一次窗：历史回 60 条', cutRs.length === 1 && histOf(cutRs[0]).length === 60, cutRs.length && histOf(cutRs[0]).length);
const cutWin = await getWin();
const pAfter = await getPath();
const cutIdx = pAfter.findIndex(x => x.id === cutWin.id);
t('★ 收窗后锚 = 旧窗口 0-based (len−60)=32 的位置（91 条那例 =31，见纯函数）', cutIdx === 32 && cutIdx === pBefore.length - 60 && cutWin.low === 60, { cutIdx, cutWin });
t('收窗把旧窗口前 32 条一次切掉、留末尾 60 条', pBefore.length - cutIdx === 60 && pAfter.length - cutIdx === 62, { idx: cutIdx, after: pAfter.length, before: pBefore.length });
let cutHist = histOf(cutRs[0]);
let stableAfter = true;
for (let k = 0; k < 2; k++) {
  const rr = await sendCap('稳' + k); if (rr.length !== 1) { stableAfter = false; break; }
  const h = histOf(rr[0]);
  if (h.length !== cutHist.length + 2 || JSON.stringify(h.slice(0, cutHist.length)) !== JSON.stringify(cutHist)) stableAfter = false;
  cutHist = h;
}
t('收窗后恢复稳定：接下来 2 次又是只追加（60 → 64 条）', stableAfter && cutHist.length === 64, cutHist.length);

console.log('');
console.log('=== 5. 预算挤压（0.9 触发 → 收到 ≤0.7；滞回） ===');
const lastReq = mainReqs[mainReqs.length - 1];
const fixedOf = (mm) => api.estimateTokens(String(mm[0].content || '')) + api.estimateTokens(String(mm[mm.length - 2].content || '')) + api.estimateMsgTokens({ content: String(mm[mm.length - 1].content || '') }) + 16;
const tokSeq = histOf(lastReq).map(x => x.content);
const tokNow = api.estimateMessagesTokens(histOf(lastReq));
const fixedNow = fixedOf(lastReq);
const budgetTry = fixedNow + Math.floor(tokNow * 0.95); // < tok/0.9 → 必然触发挤压
await page.evaluate(async (cb) => { const { kv } = await import('./js/db.js'); const s = await kv.get('settings', {}); s.contextBudget = cb; await kv.set('settings', s); }, budgetTry);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let sqRs = await sendCap('挤一挤');
t('调小 ctxBudget 后还是一次主请求', sqRs.length === 1, sqRs.length);
let sqHist = histOf(sqRs[0]);
const hbNow = budgetTry - fixedOf(sqRs[0]);
t('★ 预算触发：历史变短了（预算挤压是 LOW 的例外）', sqHist.length < tokSeq.length, { from: tokSeq.length, to: sqHist.length, hbNow });
t('★ 收到 ≤0.7×histBudget', api.estimateMessagesTokens(sqHist) <= 0.7 * hbNow + 1, { tok: api.estimateMessagesTokens(sqHist), lim: 0.7 * hbNow });
t('★ 至少留 2 条（minKeep=2）', sqHist.length >= 2, sqHist.length);
const sqWin = await getWin();
const sqPath = await getPath();
const sqIdx = sqPath.findIndex(x => x.id === sqWin.id);
t('锚挪到了留下第一条（与请求里历史第一条同位置）', sqIdx > 0 && sqWin.low === 60, { sqIdx, id: sqWin.id });
t('挤压留下的是从新锚到尾巴的一段（请求历史第一条就是锚那条）', String(sqHist[0].content).includes(String(sqPath[sqIdx].content).slice(0, 20)), { a: String(sqHist[0].content).slice(0, 40), b: String(sqPath[sqIdx].content).slice(0, 40) });
let afterSq = await sendCap('挤后一');
let afterSqH = histOf(afterSq[0]);
t('挤压后下一轮 +2 条、不再连续裁（滞回）', afterSqH.length === sqHist.length + 2 && JSON.stringify(afterSqH.slice(0, sqHist.length)) === JSON.stringify(sqHist), { from: sqHist.length, to: afterSqH.length });

console.log('');
console.log('=== 6. LOW 改变（轮数滑条 / epic）：补或收一次，然后稳 ===');
await page.evaluate(async () => { const { kv } = await import('./js/db.js'); const s = await kv.get('settings', {}); s.contextBudget = 200000; await kv.set('settings', s); });
const pathNow = await getPath();
const nNow = pathNow.length;
// 造一个「Low 20 → 30」的旧状态：锚在末尾第 20 条上、low 记 20 → 应往前补到 LOW=60
await page.evaluate(async (id) => { const { kv } = await import('./js/db.js'); await kv.set('histWin:r61', { id: id, low: 20 }); }, pathNow[Math.max(0, nNow - 20)].id);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let lowRs = await sendCap('补到LOW');
const lowWin = await getWin(); const lowPath = await getPath();
const lowIdx = lowPath.findIndex(x => x.id === lowWin.id);
t('LOW 变大（20→30 轮）：win<LOW → 往前补到 LOW=60；anchor=path[n−LOW]', lowWin.low === 60 && lowIdx === lowPath.length - 62, { lowIdx, n: lowPath.length, lowWin });
t('补完后这一轮历史 = 60 条（窗口 60）', histOf(lowRs[0]).length === 60, histOf(lowRs[0]).length);
const lowRs2 = await sendCap('补后稳一');
const lowH2 = histOf(lowRs2[0]);
t('补完后再稳：下一轮 +2 条、前缀照旧逐字相同', lowH2.length === 62 && JSON.stringify(lowH2.slice(0, 60)) === JSON.stringify(histOf(lowRs[0])), lowH2.length);
// 收：把 low 记成 60，win 在 n−70 → 把轮数改成 20（LOW 40 / HIGH 60）使 70 > HIGH 60 → 收到 40
const pathNow2 = await getPath();
await page.evaluate(async (id) => { const { kv } = await import('./js/db.js'); await kv.set('histWin:r61', { id: id, low: 60 }); }, pathNow2[Math.max(0, pathNow2.length - 70)].id);
await page.evaluate(async () => {
  const req = indexedDB.open('ai-companion'); const db = await new Promise(r => { req.onsuccess = () => r(req.result); });
  const c = await new Promise(r => { const q = db.transaction('characters').objectStore('characters').get('r61'); q.onsuccess = () => r(q.result); });
  c.contextRounds = 20; // LOW 40 / HIGH 60；当前窗 70 > HIGH → 收到 40
  await new Promise(r => { const tx = db.transaction('characters', 'readwrite'); tx.objectStore('characters').put(c); tx.oncomplete = r; }); db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let shrinkRs = await sendCap('收到LOW');
const shWin = await getWin(); const shPath = await getPath();
const shIdx = shPath.findIndex(x => x.id === shWin.id);
t('LOW 变小（30→20 轮）：win 70 > HIGH 60 → 收到 LOW 40', shWin.low === 40 && shIdx === shPath.length - 42, { shIdx, n: shPath.length, shWin });
t('收到 LOW 后的历史 = 40 条', histOf(shrinkRs[0]).length === 40, histOf(shrinkRs[0]).length);
await page.evaluate(async () => {
  const req = indexedDB.open('ai-companion'); const db = await new Promise(r => { req.onsuccess = () => r(req.result); });
  const c = await new Promise(r => { const q = db.transaction('characters').objectStore('characters').get('r61'); q.onsuccess = () => r(q.result); });
  c.contextRounds = 30; await new Promise(r => { const tx = db.transaction('characters', 'readwrite'); tx.objectStore('characters').put(c); tx.oncomplete = r; }); db.close();
});

console.log('');
console.log('=== 7. 超长重试：ctxFit.dropped=0 时 trial.dropped>0 才重发、锚不动 ===');
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let preOv = await sendCap('测超长前');
t('超长测试前正常一轮', preOv.length === 1, preOv.length);
const ovTok = api.estimateMessagesTokens(histOf(preOv[0])); const ovFixed = fixedOf(preOv[0]);
const ovBudget = ovFixed + Math.ceil(ovTok / 0.8);
console.log('    ovTok=' + ovTok + ' ovFixed=' + ovFixed + ' ovBudget=' + ovBudget + ' histLen=' + histOf(preOv[0]).length);
await page.evaluate(async (cb) => { const { kv } = await import('./js/db.js'); const s = await kv.get('settings', {}); s.contextBudget = cb; await kv.set('settings', s); }, ovBudget);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
const ovWinBefore = await getWin();
forceOverflow = 1;
let ovRs = await sendCap('超长测试');
console.log('    超长测试：主请求数=' + ovRs.length + ' 历史条数=' + ovRs.map(x => histOf(x).length).join(','));
t('★ 服务端 400 超长后自己重发了一次', ovRs.length === 2, ovRs.length);
if (ovRs.length === 2) {
  const hA = histOf(ovRs[0]), hB = histOf(ovRs[1]);
  t('★ 第二次的历史比第一次短（trial fit 多丢了）', hB.length < hA.length, { a: hA.length, b: hB.length });
  t('★ 重试没有挪锚', JSON.stringify(await getWin()) === JSON.stringify(ovWinBefore));
  t('第二次还在带同一轮用户消息', String(ovRs[1][ovRs[1].length - 1].content || '').includes('超长测试'));
}

console.log('');
console.log('=== 8. 锚失效 / 分支重来 / 清空 ===');
await page.evaluate(async () => { const { kv } = await import('./js/db.js'); const s = await kv.get('settings', {}); s.contextBudget = 200000; await kv.set('settings', s); await kv.set('histWin:r61', { id: 'gone-forever', low: 60 }); });
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let invRs = await sendCap('锚失效');
const invWin = await getWin();
t('锚不在 path → 不崩、变成旧规则窗口（重新写回锚）', invRs.length === 1 && invWin && invWin.id !== 'gone-forever' && invWin.low === 60, invWin);
const pInv = await getPath(); const invIdx = pInv.findIndex(x => x.id === invWin.id);
t('失效后窗口 = 末尾 LOW 条（index = n−60）', invIdx === pInv.length - 62, { invIdx, n: pInv.length });

const pNow3 = await getPath();
// 把叶子挪到【锚之前】的旧消息：新分支 path 里不含旧锚 → 必须自动重置（不是仍能看见旧锚的普通切支）
const branchLeaf = pNow3[Math.max(0, invIdx - 3)].id;
await page.evaluate(async (id) => { const { kv } = await import('./js/db.js'); await kv.set('branch:r61', id); }, branchLeaf);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let brRs = await sendCap('分支重来');
t('分支重来（叶子挪回旧消息）→ 不崩、出一句', brRs.length >= 1, brRs.length);
const brWin = await getWin(); const brPath = await getPath();
t('旧锚在新 path 里不存在 → 自动重置（新锚在 path 中）', !!brWin && brPath.some(x => x.id === brWin.id), brWin);

console.log('');
console.log('=== 9. <LOW 短对话：请求 messages 与旧规则逐字一致 ===');
await page.evaluate(async () => { const { kv, msgs } = await import('./js/db.js'); await kv.set('histWin:r61', null); await msgs.clear('r61'); await kv.set('branch:r61', ''); });
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let tiny = await page.evaluate(async () => {
  const { kv, msgs } = await import('./js/db.js');
  const base = Date.now() - 50000; const out = [];
  for (let i = 0; i < 8; i++) out.push({ id: 't' + i, charId: 'r61', role: i % 2 ? 'assistant' : 'user', content: '小' + i, parentId: i ? 't' + (i - 1) : '', ts: base + i });
  await msgs.addMany(out); await kv.set('branch:r61', 't7');
  return out.length;
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1100);
let tinyRs = await sendCap('短对话');
const th = histOf(tinyRs[0]);
t('8 条旧历史 + 本轮 → 历史段恰好 8 条、从头 t0 起（同旧 slice(-60)）', th.length === 8 && th[0].content.includes('小0') && th[7].content.includes('小7'), th.map(x => x.content));

console.log('');
t('没有 pageerror', errs.length === 0, errs.slice(0, 3));
console.log('');
console.log('通过 ' + pass + ' / 失败 ' + fail);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
