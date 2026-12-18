// e2e-posev2var.mjs — 状态 v2 × 换一个版本（0.5.9.34 / R55 §八2）
//
// 换版本会把旧消息删掉重发，再把新消息并进 variants（message id 换了、vIdx 0→1）。
// 老版 poseAfterFrom 里的旧消息 id 要改到合并后的新 id，否则切回旧版时源指纹永远对不上（假 stale）。
// 新版的 post-state 还要按正文 hash 找版本槽（不认 vIdx）—— 写错地方 = 新版本没 pose。
import puppeteer from 'puppeteer-core';
import { seedChar } from './e2e-helper.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8' };
let pass = 0, fail = 0;
const t = (n, ok, ex) => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex !== undefined ? '  -> ' + JSON.stringify(ex) : '')); } };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000,
  args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const NL = String.fromCharCode(10);
const POSE_MARK = '只记一样东西';
const POSE_REPLY = '在哪：地下室这间屋，床沿｜姿势：坐着，腿搭在床边｜手里：空着' + NL + '｜身上：一件皱了的纯白睡裙，袜子剩一只｜身边：门口台阶上搁着咲夜送来的两叠换洗衣裳';
const pHash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
let replyNo = 0, lastTurnSig = '';
let poseReqs = 0, lastMainSys = '';
const mainStack = [];
let poseSeq = 0;
let turnNo = 0;
await page.setRequestInterception(true);
page.on('request', req => {
  if (req.url().includes('/chat/completions')) {
    if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'*', 'Access-Control-Allow-Methods':'*' } }); return; }
    let b = null; try { b = JSON.parse(req.postData() || '{}'); } catch {}
    const joined = ((b && b.messages) || []).map(m => m.content || '').join(NL);
    if (joined.includes(POSE_MARK)) {
      poseReqs++;
      poseSeq++;
      const _pr = '在哪：房间' + poseSeq + '｜姿势：坐着｜手里：空着｜身上：衣服' + poseSeq + '｜身边：空着';
      req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: _pr } }] }) }); return;
    }
    if (!b || b.stream === false) {
      req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) }); return;
    }
    lastMainSys = joined;
    mainStack.push(joined);
    const _umsg = ((b.messages) || []).filter(m => m && m.role === 'user').pop();
    const _sig = String((_umsg && _umsg.content) || '');
    if (_sig !== lastTurnSig) { replyNo = 1; lastTurnSig = _sig; } else replyNo++;
    turnNo++;
    const text = '第' + turnNo + '句回复。';
    req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + NL + NL + 'data: [DONE]' + NL + NL }); return;
  }
  req.continue();
});
await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1000);
await seedChar(page, '甲', { greeting: '（开场）', id: 'vv3' });
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', longMemory: false, splitMessages: false, liveV2: false, poseCard: true }) });
  await put('kv', { k: 'lastCharId', v: 'vv3' });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);

const waitDone = async () => { for (let i = 0; i < 80; i++) { await sleep(300); const b = await page.$eval('#btn-stop', e => !e.classList.contains('hidden')).catch(() => false); if (!b) break; } await sleep(700); };
const send = async (s) => {
  await page.evaluate(x => { const el = document.getElementById('input'); el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, s);
  await sleep(150);
  await page.evaluate(() => document.getElementById('btn-send').click());
  await waitDone();
};
const getMsg = async (id) => page.evaluate(async (mid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const m = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').get(mid); q.onsuccess = () => r(q.result); });
  db.close(); return m || null;
}, id);
const lastAi = async () => page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const all = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  const ai = all.filter(m => m.charId === 'vv3' && m.role === 'assistant').sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return ai[ai.length - 1] || null;
});
const waitAi = async (pred, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = await lastAi(); if (m && pred(m)) return m; await sleep(200); } return null; };
const openInjById = async (id, keep = false) => {
  await page.evaluate((mid) => {
    const el = document.querySelector('#messages .msg[data-id="' + CSS.escape(mid) + '"]');
    if (!el) throw new Error('没找到气泡 ' + mid);
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  }, id);
  await page.waitForFunction(() => !!document.querySelector('.msg-menu'), { timeout: 8000 }).catch(() => null);
  const more = await page.evaluate(() => { const b = document.querySelector('.msg-menu [data-more]'); if (!b) return false; b.click(); return true; });
  if (!more) throw new Error('菜单里没有更多');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-menu button')].some(x => x.textContent.includes('这一轮用了什么')), { timeout: 8000 }).catch(() => null);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes('这一轮用了什么')); if (b) b.click(); });
  await page.waitForFunction(() => { const m = document.getElementById('modal'); return m && !m.classList.contains('hidden'); }, { timeout: 8000 }).catch(() => null);
  await sleep(250);
  const txt = await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || '');
  if (!keep) { await page.evaluate(() => document.getElementById('modal-ok').click()); await sleep(200); }
  return txt;
};

console.log('=== 1. 两轮：a1 pose room1，a2 pose room2 ===');
await send('第一问');
let a1 = await waitAi(m => m.poseAfter);
const P1 = a1 && a1.poseAfter;
t('a1 有 poseAfter（room1）', !!(P1 && P1.includes('房间1')), P1);
await send('第二问');
let a2 = await waitAi(m => m.id !== a1.id && m.poseAfter);
const P2 = a2 && a2.poseAfter;
t('a2 有 poseAfter（room2）', !!(P2 && P2.includes('房间2')), P2);
t('第二轮 prompt 用了 a1 的 pose', (mainStack[mainStack.length-1] || '').includes('房间1'));

console.log('=== 2. 删除 a2 → 活动路径倒退到 a1 → 下一轮注入 a1 的 pose ===');
await page.evaluate((id) => { const el = document.querySelector('#messages .msg[data-id="' + CSS.escape(id) + '"]'); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); }, a2.id);
await sleep(400);
await page.evaluate(() => { const b = document.querySelector('.msg-menu [data-more]'); if (b) b.click(); });
await sleep(400);
const delClick = await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.trim() === '删除这条'); if (!b) return false; b.click(); return true; });
t('菜单里有「删除这条」并点了', delClick);
const t0 = Date.now(); let gone = false;
while (Date.now() - t0 < 15000) { if (!(await getMsg(a2.id))) { gone = true; break; } await sleep(200); }
t('★ a2 删掉了', gone);
t('删完活动叶子退回 a1', (await lastAi()).id === a1.id);
mainStack.length = 0;
await send('第三问');
let a3 = await waitAi(m => m.id !== a1.id && m.id !== a2.id && m.poseAfter);
t('★ 删 a2 后，下一轮注入回到 a1 的 pose（不是 a2 的）',
  (mainStack[mainStack.length-1] || '').includes('房间1') && !(mainStack[mainStack.length-1] || '').includes('房间2'),
  (mainStack[mainStack.length-1] || '').slice(-200));
t('a3.posePrev = pHash(a1 的 poseAfter)', !!(a3 && a3.posePrev === pHash(P1)), a3 && a3.posePrev);

console.log('=== 3. 重新生成 a3 → 重新算 → 上一份有效还是 a1 ===');
await page.evaluate((id) => { const el = document.querySelector('#messages .msg[data-id="' + CSS.escape(id) + '"]'); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); }, a3.id);
await sleep(400);
const regenClick = await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.trim() === '重新生成'); if (!b) return false; b.click(); return true; });
t('菜单里有「重新生成」并点了', regenClick);
mainStack.length = 0;
const t1 = Date.now(); let a4 = null;
while (Date.now() - t1 < 30000) { const m = await lastAi(); if (m && m.id !== a3.id && m.id !== a1.id && m.poseAfter) { a4 = m; break; } await sleep(250); }
t('★ 重新生成后新消息拿到了新 poseAfter', !!(a4 && a4.poseAfter), a4 && a4.poseAfter);
t('★ 重新生成后 posePrev 仍指 a1 的 poseAfter', !!(a4 && a4.posePrev === pHash(P1)), a4 && a4.posePrev);
t('重新生成的 prompt 没有把已删除的 room2 带回', !(mainStack[mainStack.length-1] || '').includes('房间2'), '');

console.log('');
t('无 JS 报错', errs.length === 0, errs.join(' | '));
console.log('汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass + fail) + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
