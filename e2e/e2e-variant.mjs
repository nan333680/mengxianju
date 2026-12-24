// e2e-variant.mjs — 「换一个版本」= DSH 分支式（v0.6.0.3 / R62）
//
// 要验的事：
//   ① 「换一个版本」= 同父消息下多一条兄弟 assistant message（新 id，同 parentId）；旧版还在旧线
//   ② 新版本不再写 message.variants（旧 variants 只读兼容 + swiper 还能切）
//   ③ 两条线各自进自己的上下文（切回旧线后发的请求里只有旧版）
import puppeteer from 'puppeteer-core';
import { seedChar } from './e2e-helper.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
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
let replyNo = 0, lastReq = null;
let lastTurnSig = '';
await page.setRequestInterception(true);
page.on('request', req => {
  if (req.url().includes('/chat/completions')) {
    if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'*', 'Access-Control-Allow-Methods':'*' } }); return; }
    let _b = null; try { _b = JSON.parse(req.postData() || '{}'); } catch { _b = null; }
    if (_b && _b.stream === false) {
      return req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) });
    }
    lastReq = _b;
    {
      const _umsg = ((_b && _b.messages) || []).filter(m => m && m.role === 'user').pop();
      const _sig = String((_umsg && _umsg.content) || '');
      if (_sig !== lastTurnSig) { replyNo = 1; lastTurnSig = _sig; }
      else { replyNo++; }
    }
    const NL = String.fromCharCode(10);
    const text = '第' + replyNo + '版回复。';
    req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + NL + NL + 'data: [DONE]' + NL + NL }); return;
  }
  req.continue();
});
await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1000);
await seedChar(page, '甲', { greeting: '（开场）', id: 'vv1' });
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', longMemory: false, splitMessages: false, liveV2: false }) });
  await put('kv', { k: 'lastCharId', v: 'vv1' });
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
const allMsgs = () => page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const all = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  return all.filter(m => m.charId === 'vv1').sort((a, b) => (a.ts || 0) - (b.ts || 0));
});
const kvGet = (k) => page.evaluate(async (kk) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const v = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get(kk); q.onsuccess = () => r(q.result && q.result.v); });
  db.close(); return v;
}, k);
const menuOpen = async (id) => {
  await page.evaluate(mid => {
    const el = [...document.querySelectorAll('#messages .msg')].find(e => e.dataset.id === mid);
    if (el) el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }, id);
  for (let i = 0; i < 60; i++) { if (await page.evaluate(() => !!document.querySelector('.msg-menu'))) return; await sleep(100); }
};
const menuItems = () => page.evaluate(() => [...document.querySelectorAll('.msg-menu button')].map(b => b.textContent.trim()));
const clickMenu = async (label, ms = 8000) => {
  for (let i = 0; i < Math.ceil(ms / 120); i++) {
    const ok = await page.evaluate((lb) => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.trim() === lb); if (b) { b.click(); return true; } return false; }, label);
    if (ok) return true; await sleep(120);
  }
  throw new Error('菜单里一直没出现「' + label + '」');
};

console.log('=== 1. 先发一条，拿到第 1 版 ===');
await send('在吗');
let rows = await allMsgs();
let a1 = rows.filter(r => r.role === 'assistant').pop();
let u1 = rows.find(r => r.id === a1.parentId);
t('有了一条回复（第1版）', !!a1 && a1.content === '第1版回复。', a1 && a1.content);
t('第 1 版没有 variants（新语义不写）', !a1.variants, a1 && a1.variants);

console.log('=== 2. 长按 →「换一个版本」→ 同父兄弟 message，不是 variants ===');
await menuOpen(a1.id);
const menu = await menuItems();
console.log('   ' + JSON.stringify(menu));
t('菜单里有「换一个版本」', menu.includes('换一个版本'), menu);
await clickMenu('换一个版本');
await waitDone();
await sleep(1500);
rows = await allMsgs();
const a2 = rows.find(r => r.role === 'assistant' && r.id !== a1.id && r.parentId === u1.id);
t('多了一条兄弟 assistant message（新 id）', !!a2, rows.map(r => [r.id, r.role, r.parentId, r.content]));
t('旧第 1 版还在（没被删）', rows.some(r => r.id === a1.id && r.content === '第1版回复。'), a1.id);
t('新的是第 2 版', !!a2 && a2.content === '第2版回复。', a2 && a2.content);
t('新回复与旧版同父（同一条用户消息）', !!a2 && a2.parentId === u1.id, a2 && a2.parentId);
t('★ 不是 variants：新消息没有 variants 字段', !!a2 && !a2.variants, a2 && a2.variants);
t('★ 旧版也没被塞成 variants', !a1.variants, a1.variants);
t('活动叶子推到了新的兄弟', (await kvGet('branch:vv1')) === (a2 && a2.id), String(await kvGet('branch:vv1')));
const shown2 = await page.evaluate(() => [...document.querySelectorAll('#messages .msg')].map(e => e.dataset.id));
t('屏幕上只有新线（旧第 2 条不在）', shown2.includes(a2.id) && !shown2.includes(a1.id), shown2);

console.log('=== 3. 切回另一个走向（旧线） ===');
await menuOpen(a2.id);
const items2 = await menuItems();
const brItem = items2.find(x => x.includes('切到另一个走向'));
t('有兄弟的消息菜单里出现「切到另一个走向」', !!brItem, JSON.stringify(items2));
await clickMenu(brItem);
await sleep(800);
t('切回去后活动叶子回到旧版', (await kvGet('branch:vv1')) === a1.id, String(await kvGet('branch:vv1')));
const shown3 = await page.evaluate(() => [...document.querySelectorAll('#messages .msg')].map(e => e.dataset.id));
t('屏幕回到旧线', shown3.includes(a1.id) && !shown3.includes(a2.id), shown3);

console.log('=== 4. 旧线接着聊 → 上下文里只有旧版 ===');
await send('接着聊');
const sysAll = (lastReq && lastReq.messages ? lastReq.messages : []).map(m => String(m.content || '')).join('\n');
t('旧线发出去的上下文里有第 1 版', sysAll.includes('第1版回复。'), sysAll.slice(-300));
t('旧线上下文里没有第 2 版（两条线互不串）', !sysAll.includes('第2版回复。'), '');

console.log('=== 5. 旧 variants 仍只读兼容（甩动控件还在） ===');
rows = await allMsgs();
const leafNow = await kvGet('branch:vv1');
const legacyOk = await page.evaluate(async (parent) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const tx = db.transaction(['messages','kv'], 'readwrite');
  tx.objectStore('messages').put({ id: 'legacy-var', charId: 'vv1', role: 'assistant', content: '选项A',
    variants: [{ text: '选项A' }, { text: '选项B' }], vIdx: 0, parentId: parent, ts: Date.now() + 1000 });
  tx.objectStore('kv').put({ k: 'branch:vv1', v: 'legacy-var' });
  await new Promise(r => { tx.oncomplete = r; });
  db.close();
  return true;
}, leafNow);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1000);
const sw = await page.evaluate(() => {
  const el = document.querySelector('#messages .msg[data-id="legacy-var"]');
  const box = el && el.querySelector('.swipe');
  return box ? { text: box.textContent.trim(), btns: box.querySelectorAll('button').length } : null;
});
console.log('   ' + JSON.stringify(sw));
t('旧 variants 的切换控件还能出来', !!sw && sw.btns === 2, sw);
t('显示 1 / 2', !!sw && sw.text.includes('1 / 2'), sw);
await page.evaluate(() => { document.querySelector('#messages .msg[data-id="legacy-var"] .swipe [data-sw="1"]').click(); });
await sleep(1200);
const afterSw = await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const m = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').get('legacy-var'); q.onsuccess = () => r(q.result); });
  db.close(); return { content: m && m.content, vIdx: m && m.vIdx };
});
t('旧 variants 还能切到第 2 版（只读兼容）', afterSw.content === '选项B', afterSw);

console.log('');
console.log('JS 错误: ' + (errs.length ? errs.join(' | ') : '无'));
t('无 JS 报错', errs.length === 0, errs.join(' | '));
console.log('');
console.log('通过 ' + pass + ' / 失败 ' + fail);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);