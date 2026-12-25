// e2e-r63.mjs — 0.6.0.4（R63）：分支 regen 两条 + 换版本回 variants + 折叠记忆 + 设置折叠 + 跟线状态独立
//
// 要验的事：
//   §1.2 分叉后切到旧支，末条「重新生成」不再被拦（守卫用活动路径 curMsgs）
//   §1.3 重新生成只删活动路径的 followers、不删 lastUser —— 另一支还在、岔路口还在
//   §1.1 「换一个版本」回到 variants（同 id、‹1/2›），不新增岔路；切版本只换文字
//   §2.2 「已启用 / 非启用」折叠态记在 localStorage；非启用 summary 带三类条数
//   §3   设置 10 块默认全折，summary 带状态，开合记在 localStorage
//   §1.5 fork → 一支改 clock + 加记忆 → 另一支不变 → 切回来各是各的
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
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let replyNo = 0, lastReq = null, lastTurnSig = '';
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
await page.evaluate(() => { localStorage.clear(); indexedDB.deleteDatabase('ai-companion'); });
await page.reload({ waitUntil: 'networkidle0' }); await sleep(800);
const CID = 'r63';
await seedChar(page, '甲', { greeting: '（开场）', id: CID });
await page.evaluate(async (cid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', longMemory: false, splitMessages: false, liveV2: false, clockFlow: false }) });
  await put('kv', { k: 'lastCharId', v: cid });
  db.close();
}, CID);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);

const waitDone = async () => { for (let i = 0; i < 100; i++) { await sleep(300); const b = await page.$eval('#btn-stop', e => !e.classList.contains('hidden')).catch(() => false); if (!b) break; } await sleep(700); };
const send = async (s) => {
  await page.evaluate(x => { const el = document.getElementById('input'); el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, s);
  await sleep(150);
  await page.evaluate(() => document.getElementById('btn-send').click());
  await waitDone();
};
const allMsgs = () => page.evaluate(async (cid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const all = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  return all.filter(m => m.charId === cid).sort((a, b) => (a.ts || 0) - (b.ts || 0));
}, CID);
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
const openMore = async () => {
  await page.evaluate(() => { const m = document.querySelector('.msg-menu [data-more]'); if (m) m.click(); });
  await sleep(220);
};
const clickMenu = async (label, ms = 8000) => {
  for (let i = 0; i < Math.ceil(ms / 120); i++) {
    const ok = await page.evaluate((lb) => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.trim() === lb); if (b) { b.click(); return true; } return false; }, label);
    if (ok) return true; await sleep(120);
  }
  throw new Error('菜单里一直没出现「' + label + '」');
};
const shownIds = () => page.evaluate(() => [...document.querySelectorAll('#messages .msg')].map(e => e.dataset.id));
const branchChip = () => page.evaluate(() => { const b = document.getElementById('chat-branch'); return b ? { hidden: b.classList.contains('hidden'), text: (b.textContent || '').trim() } : null; });
const branchOpts = async () => { await page.evaluate(() => document.getElementById('chat-branch').click()); await sleep(500); return await page.evaluate(() => [...document.querySelectorAll('#branch-list .br-opt')].map(b => ({ goto: b.dataset.goto, on: b.classList.contains('on') }))); };
const pickBranch = async (goto) => { await page.evaluate((g) => { const b = document.querySelector('#branch-list .br-opt[data-goto="' + g + '"]'); if (b) b.click(); }, goto); await sleep(900); };
const switchOtherBranch = async () => { const os = await branchOpts(); const o = os.find(x => !x.on); if (!o) throw new Error('没有另一个走向'); await pickBranch(o.goto); return o.goto; };

console.log('=== 1. 先发两句，长按 a1 → 从这里重聊 → 造一个岔路 ===');
await send('在吗');
let rows = await allMsgs();
let a1 = rows.filter(r => r.role === 'assistant').pop();
const u1 = rows.find(r => r.id === a1.parentId);
await send('第二句');
rows = await allMsgs();
let a2 = rows.filter(r => r.role === 'assistant').pop();
t('先有两轮：a1 / a2', !!a1 && !!a2 && a2.id !== a1.id, [a1 && a1.content, a2 && a2.content]);
await menuOpen(a1.id); await openMore();
t('a1 的「更多…」里有「从这里重聊」', (await menuItems()).includes('从这里重聊'), await menuItems());
await clickMenu('从这里重聊');
await waitDone(); await sleep(1200);
rows = await allMsgs();
const a3 = rows.filter(r => r.role === 'assistant' && r.parentId === a1.parentId && r.id !== a1.id).pop();
t('分叉出来了：a1 多了一个同父兄弟', !!a3, rows.map(r => [r.id, r.role, r.content]));
let chip = await branchChip();
t('岔路入口出现，写着「岔路 1」', !!chip && !chip.hidden && chip.text === '岔路 1', chip);

console.log('=== 2. §1.2 切到旧支，末条「重新生成」不再被拦 ===');
await page.evaluate(() => document.getElementById('chat-branch').click()); await sleep(500);
await pickBranch(a1.id); await sleep(600);
let shown = await shownIds();
t('切到旧支：屏幕上是 a2 那条线', shown.includes(a2.id) && !shown.includes(a3.id), shown);
await menuOpen(a2.id);
t('旧支末条菜单里有「重新生成」', (await menuItems()).includes('重新生成'), await menuItems());
const a3Text0 = a3.content;
const beforeLeaf = await kvGet('branch:' + CID);
await clickMenu('重新生成');
await waitDone(); await sleep(1200);
rows = await allMsgs();
const leafAfterA = await kvGet('branch:' + CID);
t('★ 旧支的重新生成真的跑了（叶子换了，不是只弹一句 toast）', !!leafAfterA && leafAfterA !== beforeLeaf, { before: beforeLeaf, after: leafAfterA });
t('★ 旧支那条旧回复被换掉（旧版不留）', !rows.some(r => r.id === a2.id), rows.map(r => [r.id, r.content]));
t('★ 共用父 lastUser 还在（没被删）', rows.some(r => r.id === u1.id), 'u1=' + u1.id);
t('★ 另一支 a3 的内容没变', rows.some(r => r.id === a3.id && r.content === a3Text0), a3Text0);
chip = await branchChip();
t('★ 岔路口还在（岔路 1）', !!chip && !chip.hidden && chip.text === '岔路 1', chip);

console.log('=== 3. 另一支也能重新生成，且两边互不影响 ===');
await switchOtherBranch(); await sleep(600);
shown = await shownIds();
t('切到另一支（a3）', shown.includes(a3.id), shown);
await menuOpen(a3.id);
t('另一支末条也有「重新生成」', (await menuItems()).includes('重新生成'), await menuItems());
const aNewOldBranch = rows.find(r => r.id === leafAfterA);
const oldText = aNewOldBranch && aNewOldBranch.content;
await clickMenu('重新生成'); await waitDone(); await sleep(1200);
rows = await allMsgs();
t('★ 另一支的旧回复也被换掉', !rows.some(r => r.id === a3.id), 'a3 still here?');
t('★ 刚才那条（A 支）的回复原样没动', !!rows.find(r => r.id === leafAfterA && r.content === oldText), oldText);
chip = await branchChip();
t('★ 两边的重新生成跑完之后岔路口仍在（岔路 1）', !!chip && !chip.hidden && chip.text === '岔路 1', chip);
const optsNow = await branchOpts();
t('分支面板仍列出 2 个走向', optsNow.length === 2, optsNow);
await page.evaluate(() => document.getElementById('branch-close').click()); await sleep(300);

console.log('=== 4. §1.1 换一个版本回到 variants：同一条消息、不新增岔路 ===');
rows = await allMsgs();
let curLeaf = await kvGet('branch:' + CID);
const leafBeforeVariant = curLeaf;
const leafBeforeRec = rows.find(r => r.id === curLeaf);
const contentBeforeVariant = leafBeforeRec && leafBeforeRec.content;
await menuOpen(curLeaf);
t('菜单里有「换一个版本」', (await menuItems()).includes('换一个版本'), await menuItems());
await clickMenu('换一个版本'); await waitDone(); await sleep(1500);
rows = await allMsgs();
let afterV = rows.find(r => r.id === curLeaf);
t('★ m.id 没变（版本还在同一个消息节点上）', !!afterV, curLeaf);
t('★ 写了 variants：现在 2 个', !!afterV && Array.isArray(afterV.variants) && afterV.variants.length === 2, afterV && (afterV.variants || []).length);
t('★ vIdx = 1，当前正文是第 2 版', !!afterV && afterV.vIdx === 1 && String(afterV.content || '').includes('版回复'), afterV && afterV.content);
t('旧版文字还在 variants[0]', !!afterV && afterV.variants[0].text === contentBeforeVariant, afterV && afterV.variants[0].text);
chip = await branchChip();
t('★ 换版本不新增岔路（仍是岔路 1）', !!chip && !chip.hidden && chip.text === '岔路 1', chip);
const optsAfterV = await branchOpts();
t('分支面板还是 2 个走向（没有多出来）', optsAfterV.length === 2, optsAfterV);
await page.evaluate(() => document.getElementById('branch-close').click()); await sleep(300);
const swBox = await page.evaluate((id) => { const el = document.querySelector('#messages .msg[data-id="' + id + '"]'); const b = el && el.querySelector('.swipe'); return b ? b.textContent.trim() : null; }, curLeaf);
t('气泡下面出现 ‹ 2 / 2 ›', !!swBox && swBox.includes('2 / 2'), swBox);
await page.evaluate((id) => { document.querySelector('#messages .msg[data-id="' + id + '"] .swipe [data-sw="-1"]').click(); }, curLeaf); await sleep(1000);
afterV = (await allMsgs()).find(r => r.id === curLeaf);
t('点了 ‹ 能切回第 1 版（vIdx 0、正文回来）', !!afterV && afterV.vIdx === 0 && afterV.content === contentBeforeVariant, afterV && afterV.content);
t('切换版本没产生新消息', (await allMsgs()).length === rows.length, (await allMsgs()).length + '/' + rows.length);

console.log('=== 5. §1.5 fork 后跟线状态独立（clock + 一条记忆） ===');
const clock0 = await kvGet('clock:' + CID);
const day0 = clock0 && Number(clock0.day) || 1;
await page.evaluate(async ({ cid, day0 }) => {
  const DB = await import('./js/db.js');
  const cl = (await DB.kv.get('clock:' + cid, null)) || { day: day0, phase: 'morning', season: 'spring', weather: 'clear', locked: false };
  await DB.kv.set('clock:' + cid, Object.assign({}, cl, { day: day0 + 3 }));
  await DB.mem.add({ id: 'r63memB', charId: cid, text: '只有这一支记得的事', kind: 'fact', status: 'active', ts: Date.now(), createdAt: Date.now() });
}, { cid: CID, day0 });
await sleep(300);
const otherGoto = await switchOtherBranch(); await sleep(700);
const clOther = await kvGet('clock:' + CID);
const dayOther = clOther ? Number(clOther.day) : day0;   // 没这个 key = 默认第 1 天
const memOther = await page.evaluate(async (cid) => { const DB = await import('./js/db.js'); return (await DB.mem.list(cid)).map(m => m.id); }, CID);
t('切到另一支：clock 回到这一支的那天（' + day0 + '）', Number(dayOther) === day0, { dayOther, day0 });
t('切到另一支：那一支独有的记忆不在', !memOther.includes('r63memB'), memOther);
await switchOtherBranch(); await sleep(700);
const dayBack = (await kvGet('clock:' + CID)).day;
const memBack = await page.evaluate(async (cid) => { const DB = await import('./js/db.js'); return (await DB.mem.list(cid)).map(m => m.id); }, CID);
t('切回原支：clock 的修改还在（第 ' + (day0 + 3) + ' 天）', Number(dayBack) === day0 + 3, dayBack);
t('切回原支：这一支那条记忆还在', memBack.includes('r63memB'), memBack);

console.log('=== 6. §2.2 记忆折叠态记住 + 非启用三类条数 ===');
await page.evaluate(async (cid) => {
  const DB = await import('./js/db.js');
  const now = Date.now();
  const add = (id, status, text) => DB.mem.add({ id, charId: cid, text, kind: 'fact', status, ts: now, createdAt: now });
  await add('r63m_on', 'active', '还在用的记忆');
  await add('r63m_del', 'deleted', '已删除的记忆');
  await add('r63m_exp', 'expired', '已过期的记忆');
  await add('r63m_sup', 'superseded', '被取代的记忆');
}, CID);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1000);
const openSettings = async () => {
  for (let i = 0; i < 6; i++) { const cur = await page.evaluate(() => (document.querySelector('.view.active') || {}).id); if (cur === 'view-chat') break;
    await page.evaluate(() => { const b = document.getElementById('btn-set-back') || document.getElementById('btn-drawer-close') || document.getElementById('btn-chars-back'); if (b) b.click(); }); await sleep(400); }
  await page.evaluate(() => document.getElementById('btn-settings').click()); await sleep(700);
  await page.evaluate(() => { const b = [...document.querySelectorAll('#drawer-menu [data-wb-drawer]')].find(x => x.dataset.wbDrawer === 'settings'); if (b) b.click(); }); await sleep(900);
};
await openSettings();
t('进到了设置页', await page.evaluate(() => document.getElementById('view-settings').classList.contains('active')));
await page.evaluate(() => document.getElementById('mem-fold').click()); await sleep(800);
await page.evaluate((cid) => { const el = document.querySelector('.mem-group[data-cid="' + cid + '"] [data-head]'); if (el) el.click(); }, CID); await sleep(600);
const memState = await page.evaluate(() => {
  const g = document.querySelector('#mem-groups .mem-group[data-cid="r63"]');
  if (!g) return null;
  const ds = [...g.querySelectorAll('details.mem-grp')];
  return ds.map(d => ({ k: d.dataset.memgrp, open: d.open, txt: d.querySelector('summary').textContent.replace(/\s+/g, ' ').trim() }));
});
console.log('   记忆两组: ' + JSON.stringify(memState));
t('两组都画出来了（已启用 / 非启用）', !!memState && memState.length === 2, memState);
const offState = (memState || []).find(x => x.k === 'off');
t('非启用 summary 带三类条数', !!offState && /已删除\s*1/.test(offState.txt) && /已过期\s*1/.test(offState.txt) && /已被取代\s*1/.test(offState.txt), offState && offState.txt);
t('默认：已启用开、非启用关', !!memState && memState.find(x => x.k === 'on').open === true && offState.open === false, memState);
await page.evaluate(() => document.querySelector('#mem-groups details.mem-grp[data-memgrp="off"] summary').click()); await sleep(400);
await page.evaluate(() => document.querySelector('#mem-groups details.mem-grp[data-memgrp="on"] summary').click()); await sleep(400);
const mf = await page.evaluate(() => JSON.parse(localStorage.getItem('mxj.memFold') || '{}'));
t('折叠态写进 localStorage（off=true, on=false）', !!(mf.r63 && mf.r63.off === true && mf.r63.on === false), mf.r63);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(800);
await openSettings();
const memState2 = await page.evaluate(() => {
  const g = document.querySelector('#mem-groups .mem-group[data-cid="r63"]');
  if (!g) return null;
  return { grpOpen: g.classList.contains('open'), rows: [...g.querySelectorAll('details.mem-grp')].map(d => ({ k: d.dataset.memgrp, open: d.open })) };
});
console.log('   reload 后: ' + JSON.stringify(memState2));
t('重载后：已启用仍收着、非启用仍开着', !!memState2 && memState2.rows.find(x => x.k === 'on').open === false && memState2.rows.find(x => x.k === 'off').open === true, memState2);
t('重载后：外层那个角色组也还记得展开', !!memState2 && memState2.grpOpen === true, memState2);

console.log('=== 7. §3 设置 10 块默认全折 + summary 状态 + 折叠态记住 ===');
const folds = ['desc','think','life','track','compose','memory','avatar','data','card','usage'];
const fstate = await page.evaluate((fs) => fs.map(k => { const h = document.getElementById(k + '-fold'), w = document.getElementById(k + '-wrap'); return { k, hasH: !!h, hasW: !!w, open: w ? w.classList.contains('open') : null, hint: h ? (h.querySelector('.fold-num') ? h.querySelector('.fold-num').textContent.trim() : h.textContent.trim()) : '' }; }), folds);
console.log('   10 块折叠: ' + JSON.stringify(fstate.map(x => [x.k, x.open, x.hint])));
t('10 个新折叠头都在', fstate.every(x => x.hasH && x.hasW), fstate.map(x => x.k));
t('默认全折（没有一块是开的）', fstate.every(x => x.open === false), fstate.map(x => [x.k, x.open]));
t('每块 summary 都有状态字', fstate.every(x => String(x.hint || '').trim() && x.hint.trim() !== '—'), fstate.map(x => [x.k, x.hint]));
t('原入口还在（抽查）', await page.evaluate(() => !!document.getElementById('s-verbosity') && !!document.getElementById('btn-backup-drill') && !!document.getElementById('btn-cc-import') && !!document.getElementById('usage-body')));
await page.evaluate(() => document.getElementById('usage-fold').click()); await sleep(400);
const sf = await page.evaluate(() => JSON.parse(localStorage.getItem('mxj.setFold') || '{}'));
t('开合状态写进 mxj.setFold', sf['usage-fold'] === true, sf);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(800);
await openSettings();
const usageOpen = await page.evaluate(() => document.getElementById('usage-wrap').classList.contains('open'));
t('重载后「用量」仍开着（折叠态记住）', usageOpen === true);

t('无 pageerror', errs.length === 0, errs.slice(0, 3));
console.log('');
console.log('通过 ' + pass + ' / 失败 ' + fail);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
