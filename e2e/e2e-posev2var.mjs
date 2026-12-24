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
await page.setRequestInterception(true);
page.on('request', req => {
  if (req.url().includes('/chat/completions')) {
    if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'*', 'Access-Control-Allow-Methods':'*' } }); return; }
    let b = null; try { b = JSON.parse(req.postData() || '{}'); } catch {}
    const joined = ((b && b.messages) || []).map(m => m.content || '').join(NL);
    if (joined.includes(POSE_MARK)) {
      poseReqs++;
      req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: POSE_REPLY } }] }) }); return;
    }
    if (!b || b.stream === false) {
      req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) }); return;
    }
    lastMainSys = joined;
    const _umsg = ((b.messages) || []).filter(m => m && m.role === 'user').pop();
    const _sig = String((_umsg && _umsg.content) || '');
    if (_sig !== lastTurnSig) { replyNo = 1; lastTurnSig = _sig; } else replyNo++;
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
await seedChar(page, '甲', { greeting: '（开场）', id: 'vv2' });
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', longMemory: false, splitMessages: false, liveV2: false, poseCard: true }) });
  await put('kv', { k: 'lastCharId', v: 'vv2' });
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
  const ai = all.filter(m => m.charId === 'vv2' && m.role === 'assistant').sort((a, b) => (a.ts || 0) - (b.ts || 0));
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

console.log('=== 1. 第 1 版：post-state 写 poseAfter ===');
await send('在吗');
let m1 = await waitAi(m => m.poseAfter);
const id1 = m1 && m1.id;
const P1 = m1 && m1.poseAfter;
t('第 1 版有 poseAfter', !!P1, P1);
t('第 1 版 poseAfterHash 对', !!(m1 && m1.poseAfterHash === pHash(m1.content)), m1 && m1.poseAfterHash);

console.log('=== 2. 长按 → 换一个版本 → 同父兄弟支（第 2 版） ===');
await page.evaluate(() => { const el = [...document.querySelectorAll('#messages .msg.ai')].pop(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
await sleep(500);
const menu = await page.evaluate(() => [...document.querySelectorAll('.msg-menu button')].map(b => b.textContent.trim()));
t('菜单里有「换一个版本」', menu.includes('换一个版本'), menu);
await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.trim() === '换一个版本'); b.click(); });
await waitDone();
let m2 = await waitAi(m => m.id !== id1 && m.parentId === m1.parentId);
t('★ 新回复是另一条 message（同父兄弟）', !!m2 && m2.id !== id1, m2 && m2.id);
t('★ 新回复与旧版同父（同一父消息）', !!m2 && m2.parentId === m1.parentId, m2 && m2.parentId);
t('旧版 text 还在（旧线没删）', (await getMsg(id1)).content === '第1版回复。', (await getMsg(id1)).content);
t('新版 text 是第 2 版', !!m2 && m2.content === '第2版回复。', m2 && m2.content);
t('★ 不写 variants', !(m2 && Array.isArray(m2.variants) && m2.variants.length), m2 && m2.variants);
let m3 = await waitAi(m => m.id === m2.id && m.poseAfter);
t('★ 新版 post-state：自己的 poseAfter 非空', !!(m3 && m3.poseAfter), m3 && m3.poseAfter);
t('新版 poseAfterHash = 新版正文的 hash', !!(m3 && m3.poseAfterHash === pHash('第2版回复。')), m3 && m3.poseAfterHash);
t('★ 旧版 poseAfter 保持原值，没被新版覆盖', (await getMsg(id1)).poseAfter === P1, (await getMsg(id1)).poseAfter);
t('旧版 poseAfterHash 仍是旧正文的 hash', (await getMsg(id1)).poseAfterHash === pHash('第1版回复。'));
t('新版 poseAfterFrom 是它自己（[id]）', JSON.stringify(m3.poseAfterFrom) === JSON.stringify([m3.id]), m3 && m3.poseAfterFrom);
t('旧版 poseAfterFrom 仍是它自己（[id1]）', JSON.stringify((await getMsg(id1)).poseAfterFrom) === JSON.stringify([id1]), (await getMsg(id1)).poseAfterFrom);

const leaf = async () => page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const v = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('branch:vv2'); q.onsuccess = () => r(q.result && q.result.v); });
  db.close(); return v;
});
const switchViaMenu = async (label) => {
  await page.evaluate(() => { const el = [...document.querySelectorAll('#messages .msg.ai')].pop(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
  await sleep(500);
  const ok = await page.evaluate((lb) => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes(lb)); if (b) { b.click(); return true; } return false; }, label);
  await sleep(1200);
  return ok;
};

console.log('=== 3. 切回第 1 版：用它自己的 poseAfter（不是 stale） ===');
t('现在活动叶子是第 2 版的兄弟', (await leaf()) === m2.id, await leaf());
await switchViaMenu('切到另一个走向');
t('切回第 1 版', (await leaf()) === id1, await leaf());
let m4 = await getMsg(id1);
t('第 1 版 content 对', m4 && m4.content === '第1版回复。', m4 && m4.content);
const pv0 = await openInjById(m4.id);
t('★ 旧版面板显示它的 poseAfter，不显示「已过期」', pv0.includes(P1) && !pv0.includes('已过期'), pv0.slice(0,240));

console.log('=== 4. 切到第 2 版：用它这版的 poseAfter ===');
await switchViaMenu('切到另一个走向');
t('切到第 2 版', (await leaf()) === m2.id, await leaf());
let m5 = await getMsg(m2.id);
t('第 2 版 content 对', m5 && m5.content === '第2版回复。', m5 && m5.content);
const pv1 = await openInjById(m5.id);
t('★ 第 2 版面板显示它的 poseAfter，不显示「已过期」', pv1.includes(m3.poseAfter) && !pv1.includes('已过期'), pv1.slice(0,240));

console.log('');
t('无 JS 报错', errs.length === 0, errs.join(' | '));
console.log('汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass + fail) + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
