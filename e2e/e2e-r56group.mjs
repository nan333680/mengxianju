// e2e-r56group.mjs —— R56（0.5.9.35）群聊：按成员状态 / emoji 按 speaker / injRef / 从单聊接续
//
// 覆盖：
//   §1  prompt 主从句（以这一行为准） + 手改后的「这一行是他刚手动改过的」
//   §4b 群聊「角色此刻」按成员各一份（poseAfterBy 四件套）、各人 prev 链、手改只动本人、互不影响
//   §8  群没设 emoji → 用本轮 speaker 的 emojiFreq；0 档剥历史副本里的 emoji
//   §9  一轮多条 → 第 2 条起 injRef → 长按仍能开「这一轮用了什么」
//   §4a 从单聊接续剧情（替换群记录 / 备份 / speakerId / narration / story / clock / greeted）
//   §6  源码断言（同轮每条 dt + _flowCtx 剔 CONT_NUDGE / 真名）
import puppeteer from 'puppeteer-core';
import { seedChars } from './e2e-helper.mjs';
import { readCode } from './e2e-src.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const NL = String.fromCharCode(10);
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
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── mock ─────────────────────────────────────────────
let mainReply = '【甲】“大家好。”';
const mainBodies = [];
const poseCalls = [];
const poseN = {};
const poseWhoOrder = [];
await page.setRequestInterception(true);
page.on('request', req => {
  if (!req.url().includes('/chat/completions')) { req.continue(); return; }
  if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'*', 'Access-Control-Allow-Methods':'*' } }); return; }
  let b = {}; try { b = JSON.parse(req.postData() || '{}'); } catch { b = {}; }
  const joined = (b.messages || []).map(m => String(m.content || '')).join(NL);
  if (joined.includes('只记一样东西')) {
    const mm = joined.match(/记下【([^】]+)】这一刻/);
    const who = mm ? mm[1] : '';
    poseCalls.push({ who, joined });
    poseN[who] = (poseN[who] || 0) + 1;
    const reply = '在哪：客厅｜姿势：站着｜手里：空着｜身上：' + who + '裙' + poseN[who] + '｜身边：茶几';
    req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: reply } }] }) });
    return;
  }
  if (b.stream) {
    mainBodies.push(b);
    const chunk = JSON.stringify({ choices: [{ delta: { content: mainReply } }] });
    req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'text/event-stream', body: 'data: ' + chunk + NL + NL + 'data: [DONE]' + NL + NL });
    return;
  }
  req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin':'*' }, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) });
});

// ── helpers ──────────────────────────────────────────
const msgCount = () => page.evaluate(() => document.querySelectorAll('#messages .msg').length);
const allMsgs = () => page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const v = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result || []); });
  db.close(); return v.filter(m => m.charId === 'gg').sort((a, b) => (a.ts || 0) - (b.ts || 0));
});
const waitPoseBy = async (id, n = 2) => {
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    const m = (await allMsgs()).find(x => x.id === id);
    if (m && m.poseAfterBy && Object.keys(m.poseAfterBy).length >= n) return m;
    await sleep(150);
  }
  return (await allMsgs()).find(x => x.id === id) || null;
};
const send = async (text) => {
  const n0 = await msgCount();
  await page.evaluate((x) => { const el = document.getElementById('input'); el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await sleep(150);
  await page.evaluate(() => document.getElementById('btn-send').click());
  for (let i = 0; i < 200; i++) {
    await sleep(250);
    const n = await msgCount();
    const busy = await page.$eval('#btn-stop', e => !e.classList.contains('hidden')).catch(() => false);
    if (n >= n0 + 2 && !busy) break;
  }
  await sleep(500);
};
const lastPrompt = () => {
  const b = mainBodies[mainBodies.length - 1] || {};
  return (b.messages || []).map(m => String(m.content || '')).join(NL);
};
const openInjById = async (id) => {
  await page.evaluate((mid) => {
    const el = document.querySelector('#messages .msg[data-id="' + CSS.escape(mid) + '"]');
    if (!el) throw new Error('没找到气泡 ' + mid);
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  }, id);
  await page.waitForFunction(() => !!document.querySelector('.msg-menu'), { timeout: 8000 }).catch(() => null);
  const more = await page.evaluate(() => { const b = document.querySelector('.msg-menu [data-more]'); if (!b) return false; b.click(); return true; });
  if (!more) throw new Error('菜单里没有更多');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-menu button')].some(x => x.textContent.includes('这一轮用了什么')), { timeout: 8000 }).catch(() => null);
  const clicked = await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes('这一轮用了什么')); if (b) b.click(); return !!b; });
  if (!clicked) throw new Error('菜单里没有「这一轮用了什么」');
  await page.waitForFunction(() => { const m = document.getElementById('modal'); return m && !m.classList.contains('hidden'); }, { timeout: 8000 }).catch(() => null);
  await sleep(250);
  return (await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || ''));
};
const closeModal = async () => { await page.evaluate(() => { const b = document.getElementById('modal-ok'); if (b) b.click(); }); await sleep(250); };

// ── 起 App / seed ────────────────────────────────────
await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(700);
await seedChars(page, [{ name: '甲', id: 'ga', extra: { emojiFreq: 0, kaomojiFreq: 0 } }, { name: '乙', id: 'gb', extra: { emojiFreq: 0.35, kaomojiFreq: 0 } }]);
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', longMemory: false, liveV2: false, poseCard: true, clockFlow: false, emojiFreq: 0.6 }) });
  await put('characters', { id: 'gg', name: '两人组', isGroup: true, memberIds: ['ga', 'gb'], speakMode: 'round', turnIndex: 0, avatar: null,
    greeting: '（两人都在。）', presetKey: 'blank', createdAt: Date.now(), narrative: true, showNarration: true, sceneLen: 'mid',
    autoScene: 0, allowSilence: false, memberCfg: { ga: { joinedAt: Date.now() }, gb: { joinedAt: Date.now() } } });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => { const b = document.getElementById('setup-banner'); return !!b && b.classList.contains('hidden'); }, { timeout: 25000 });
await page.evaluate(() => { [...document.querySelectorAll('#char-list .char-card')].find(x => x.dataset.id === 'gg').click(); });
await page.waitForFunction(() => document.querySelectorAll('#messages .msg').length >= 1, { timeout: 25000 });
await sleep(400);
// 固定「这一幕几个人」的抽签（2 人档），以及不撞 uid
await page.evaluate(() => { let n = 0; Math.random = () => { n++; return 0.45 + (n % 97) / 100000; }; });

console.log('=== 0. 源码：§6 / §8 / §9 / §4b 的关键行 ===');
{
  const src = readCode(WWW + '/js/app.js');
  t('§6 同轮每条都写 dt', src.includes('if (advanced > 0) for (const r of rows) r.dt = advanced;'));
  t('§6 每条都插 ⏱ 角标', src.includes("const tEl = document.querySelector('#messages .msg[data-id=\"' + m.id + '\"] .t')"));
  t('§6 _flowCtx 剔 CONT_NUDGE', src.includes("String(m.content || '').trim() !== CONT_NUDGE"));
  t('§6 apiMsgs 带非枚举 speakerId（不进 JSON）', src.includes("Object.defineProperty(_o, 'speakerId', { value: m.speakerId, enumerable: false })"));
  t('§4b 群聊 By 四件套 + 按成员 poseChainOf', src.includes('function poseChainOf(path, memberId)') && src.includes('function putPoseBy(slot, mid, rec)'));
  t('§9 injRef 指针 + injByRef', src.includes('am.injRef = added[0].id') && src.includes('async function injByRef(m)'));
  t('§4a 接续函数 / 备份前缀', src.includes('async function copyGroupContinuation(gid, srcId, count)') && src.includes("'grpBackup:'"));
}

console.log('');
console.log('=== 1. 第一轮：甲说（emojiFreq 0）→ 群 emoji 用甲的 0 档；回复后按成员各写一份 ===');
mainReply = '【甲】“大家好。”';
await send('🌸 开场');
const b1 = mainBodies[mainBodies.length - 1] || {};
const p1 = (b1.messages || []).map(m => String(m.content || '')).join(NL);
t('第一轮 prompt 没有「你这会儿的样子」（还没状态）', !p1.includes('# 你这会儿的样子'));
t('群跟全局(0.6) 时用本轮 speaker 甲的 emojiFreq=0 → 「不要使用 emoji 表情符号」', p1.includes('不要使用 emoji 表情符号'));
t('没有拿全局 0.6 的「可以适度使用 emoji」', !p1.includes('可以适度使用 emoji'));
t('群聊提示词改引号约定：说出口的台词用一对双引号包住', p1.includes('说出口的台词用一对双引号包住'));
t('旧括号措辞没了', !p1.includes('场面描写整行用括号包起来'));
let mm = await allMsgs();
let a1 = mm.filter(x => x.role === 'assistant').pop();
t('回复落库（甲）', !!a1 && a1.speakerId === 'ga' && a1.content.includes('大家好'), a1 && a1.content);
const a1p = await waitPoseBy(a1.id, 2);
t('回复后按成员各写一份：poseAfterBy.ga / .gb 都在', !!(a1p && a1p.poseAfterBy && a1p.poseAfterBy.ga && a1p.poseAfterBy.gb));
t('甲的 state = 甲裙1、乙的 = 乙裙1（不是共用的同一份）', !!(a1p && a1p.poseAfterBy.ga.includes('甲裙1') && a1p.poseAfterBy.gb.includes('乙裙1')), a1p && a1p.poseAfterBy);
t('两个成员各跑了一次 runPose（who 都带上）', poseCalls.filter(x => x.who === '甲').length === 1 && poseCalls.filter(x => x.who === '乙').length === 1, poseCalls.map(x => x.who));
t('群聊喂给 runPose 的历史带【名字】标签', !!(poseCalls[0] && poseCalls[0].joined.includes('【甲】')));
const pHash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
t('源指纹 = 本条正文 poseHash；from = [本条 id]', !!(a1p && a1p.poseAfterHash === pHash(a1.content) && a1p.poseAfterFrom && a1p.poseAfterFrom.length === 1 && a1p.poseAfterFrom[0] === a1.id));
t('首轮 posePrevBy 空（两个人的链都从空开始）', !!(a1p && !a1p.posePrevBy || (Object.values(a1p.posePrevBy || {}).every(v => !v))));

console.log('');
console.log('=== 2. 第二轮：乙说 → 注入乙自己那份（不是甲的）；群 emoji 用乙的 0.35 ===');
mainReply = '【乙】“我来。”';
await send('继续');
const p2 = lastPrompt();
t('第二轮 prompt 有「你这会儿的样子」', p2.includes('# 你这会儿的样子'));
t('★ 注入的是乙的 state（乙裙1），不是甲的（甲裙1）', p2.includes('乙裙1') && !p2.includes('甲裙1'));
t('§1 新措辞：冲突时以这一行为准', p2.includes('这一行跟前面旧描写冲突时，以这一行为准'));
t('§1 新措辞：这一行没写到的，不代表没有', p2.includes('这一行没写到的，不代表没有'));
t('§1 旧措辞「上面哪一项已经不对了…就当它不在」没了', !p2.includes('就当它不在'));
t('§8 乙的 emojiFreq=0.35 → 可以适度使用 emoji', p2.includes('可以适度使用 emoji'));
t('§8 不再用甲的 0 档「不要使用 emoji 表情符号」', !p2.includes('不要使用 emoji 表情符号'));
t('§8 乙这轮的历史副本里保留了 🌸（0.35 不剥）', p2.includes('🌸'));
mm = await allMsgs();
let a2 = mm.filter(x => x.role === 'assistant').pop();
const a2p = await waitPoseBy(a2.id, 2);
t('乙第二轮回了（speakerId=gb）', !!a2 && a2.speakerId === 'gb', a2 && a2.speakerId);
t('第二轮 poseAfterBy.ga = 甲裙2，.gb = 乙裙2（各按自己 prev 继续走）', !!(a2p && a2p.poseAfterBy.ga.includes('甲裙2') && a2p.poseAfterBy.gb.includes('乙裙2')), a2p && a2p.poseAfterBy);
t('posePrevBy.ga = hash(上一轮甲的 state)', !!(a2p && a2p.posePrevBy && a2p.posePrevBy.ga === pHash(a1p.poseAfterBy.ga)));
t('posePrevBy.gb = hash(上一轮乙的 state)', !!(a2p && a2p.posePrevBy && a2p.posePrevBy.gb === pHash(a1p.poseAfterBy.gb)));

console.log('');
console.log('=== 3. 第三轮：甲说 → 注入甲的最新 state；0 档把历史副本里的 emoji 剥掉 ===');
mainReply = '【甲】“知道了。”';
await send('再说说');
const p3 = lastPrompt();
t('第三轮注入甲的最新 state（甲裙2）', p3.includes('甲裙2') && !p3.includes('乙裙2'));
t('★ 甲 emojiFreq=0 → 历史副本里的 🌸 被剥掉了', !p3.includes('🌸'));
mm = await allMsgs();
let a3 = mm.filter(x => x.role === 'assistant').pop();
const a3p = await waitPoseBy(a3.id, 2);
t('第三轮 pose 都写了（甲裙3 / 乙裙3）', !!(a3p && a3p.poseAfterBy.ga.includes('甲裙3') && a3p.poseAfterBy.gb.includes('乙裙3')));

console.log('');
console.log('=== 4. 手改甲的「这条回复之后」→ 下一轮（@甲）注入新值并带手改句；乙的链不受影响 ===');
await openInjById(a3.id);
const beforeEditTxt = await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || '');
t('群聊面板显示「这条回复之后 · 甲」', beforeEditTxt.includes('这条回复之后') && beforeEditTxt.includes('甲'));
await page.evaluate(() => document.querySelector('#modal-text [data-pose-act="edit"]').click());
await page.waitForFunction(() => !!document.getElementById('pose-edit-text'), { timeout: 8000 });
const NEW3 = '在哪：书房｜姿势：坐着｜手里：空着｜身上：绿裙｜身边：书架';
await page.evaluate((v) => { const ta = document.getElementById('pose-edit-text'); ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); }, NEW3);
await page.evaluate(() => document.getElementById('modal-ok').click());
let edited = null;
for (let i = 0; i < 80; i++) { await sleep(150); const q = (await allMsgs()).find(x => x.id === a3.id); if (q && q.poseAfterBy && q.poseAfterBy.ga === NEW3) { edited = q; break; } }
t('★ 手改落到 poseAfterBy.ga（= 新值）', !!edited && edited.poseAfterBy.ga === NEW3, edited && edited.poseAfterBy && edited.poseAfterBy.ga);
t('手改只记在甲的 By 上：poseEditedBy.ga=true，乙没被改', !!(edited && edited.poseEditedBy && edited.poseEditedBy.ga === true && !edited.poseEditedBy.gb));
t('乙的 poseAfterBy.gb 原样（乙裙3）', !!(edited && edited.poseAfterBy.gb.includes('乙裙3')));
await page.waitForFunction(() => document.getElementById('modal').classList.contains('hidden') || document.getElementById('modal-text').textContent.includes('手改过'), { timeout: 8000 }).catch(() => null);
if (await page.evaluate(() => !document.getElementById('modal').classList.contains('hidden'))) await closeModal();

mainReply = '【甲】“第一句。”' + NL + '（窗外的雨大了。）' + NL + '【甲】“第二句。”';
await send('@甲 你看看');
const p4 = lastPrompt();
t('★ 手改后的值进了下一轮 prompt', p4.includes(NEW3));
t('★ 手改标记进 prompt：「这一行是他刚手动改过的」', p4.includes('这一行是他刚手动改过的'));
mm = await allMsgs();
const tail4 = mm.slice(-3).map(x => ({ id: x.id, c: x.content, s: x.speakerId || null, n: x.narration === true, inj: !!x.inj, ref: x.injRef }));
// b 类（0.6.0.1 · R60 §2）：旧断言说中间那条「（窗外的雨大了。）」是旁白 —— 带旁白删掉后，
//    没标名字的行归上一个说话人（甲），三条都是甲、全是 narration:false / 没有 narration:true。
t('§9 一轮出了 3 条（甲 / 甲 / 甲，无旁白）', tail4.length === 3 && tail4[0].s === 'ga' && tail4[1].s === 'ga' && tail4[2].s === 'ga' && !tail4.some(x => x.n), tail4);
t('§9 第 1 条有 inj 快照，第 2、3 条 -> injRef 指向第 1 条', !!(tail4[0].inj && tail4[1].ref === tail4[0].id && tail4[2].ref === tail4[0].id && !tail4[1].inj && !tail4[2].inj), tail4);
const m4last = mm[mm.length - 1];
const m4p = await waitPoseBy(m4last.id, 2);
t('★ 只改了甲的 state：乙的链仍接着上一轮（posePrevBy.gb = hash(乙裙3)）', !!(m4p && m4p.posePrevBy && m4p.posePrevBy.gb === pHash(a3p.poseAfterBy.gb)));
t('★ 甲的下一环接的是手改后的值（posePrevBy.ga = hash(NEW3)）', !!(m4p && m4p.posePrevBy && m4p.posePrevBy.ga === pHash(NEW3)));
const inj3 = await openInjById(tail4[2].id);
t('§9 第 3 条长按也能开「这一轮用了什么」（经 injRef 解析到第 1 条）', inj3.includes('本轮注入') && inj3.includes('角色此刻'), inj3.slice(0, 80));
await closeModal();

console.log('');
console.log('=== 5. 从单聊接续剧情（§4a）===');
// 给甲的单聊造 6 条：user / assistant / 旁白 / user / assistant / user（最后是 user 也允许接）
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const base = Date.now() - 50000;
  const st = { day: 9, phase: 'night', season: 'winter', weather: 'snow', locked: false, hour: 23, minute: 40 };
  const sr = [
    { id: 'sc1', role: 'user', content: '单聊第一句', story: st },
    { id: 'sc2', role: 'assistant', content: '单聊回复一', story: st, storyAfter: st, images: ['data:image/png;base64,AAAA'], variants: [{ text: '旧版内容' }, { text: '单聊回复一' }], vIdx: 1, inj: { x: 1 }, dt: 45 },
    { id: 'sc3', role: 'assistant', content: '旁白一声', narration: true },
    { id: 'sc4', role: 'user', content: '单聊第二句' },
    { id: 'sc5', role: 'assistant', content: '单聊回复二', story: st, storyAfter: st },
    { id: 'sc6', role: 'user', content: '单聊最后一句' }
  ];
  let prev = '';
  for (let i = 0; i < sr.length; i++) {
    const m = Object.assign({ charId: 'ga', ts: base + i, parentId: prev }, sr[i]);
    await put('messages', m); prev = m.id;
  }
  await put('kv', { k: 'branch:ga', v: 'sc6' });
  await put('kv', { k: 'clock:ga', v: st });
  db.close();
});
const beforeAll = await allMsgs();
const oldCount = beforeAll.length;
await page.evaluate(() => document.getElementById('chat-titletxt').click());
await page.waitForFunction(() => { const v = document.getElementById('view-group'); return v && v.classList.contains('active'); }, { timeout: 15000 });
await sleep(500);
t('群设置里有「从单聊接续剧情…」入口', await page.evaluate(() => !!document.getElementById('g-cont-open')));
await page.evaluate(() => document.getElementById('g-cont-open').click());
await page.waitForFunction(() => !document.getElementById('modal').classList.contains('hidden') && !!document.getElementById('gc-src'), { timeout: 8000 });
const srcOpts = await page.evaluate(() => [...document.querySelectorAll('#gc-src option')].map(x => x.value));
t('源角色只从群成员里选（甲、乙）', JSON.stringify(srcOpts) === JSON.stringify(['ga', 'gb']), srcOpts);
await page.evaluate(() => { const n = document.getElementById('gc-n'); n.value = 'all'; n.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(500);
const infoTxt = await page.evaluate(() => (document.getElementById('gc-info') || {}).textContent || '');
t('选框下显示「共 N 条 / 约 M 字」+ 将接几条', infoTxt.includes('共 6 条') && infoTxt.includes('约') && infoTxt.includes('将接 6 条'), infoTxt);
await page.evaluate(() => document.getElementById('modal-ok').click());
await page.waitForFunction(() => (document.getElementById('modal-text') || {}).textContent.includes('将删掉本群'), { timeout: 8000 });
const confirmTxt = await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || '');
t('确认框写清「将删掉本群 N 条」', confirmTxt.includes('将删掉本群 ' + oldCount + ' 条'), confirmTxt.slice(0, 120));
await page.evaluate(() => document.getElementById('modal-ok').click());
let done = false;
for (let i = 0; i < 120; i++) { await sleep(200); const q = await allMsgs(); if (q.length === 6 && q[5].content === '单聊最后一句') { done = true; break; } }
t('接续完成 → 群记录变成 6 条（旧群消息被替换）', done, (await allMsgs()).length);
const after = await allMsgs();
t('6 条内容与源单聊最后 6 条逐字一致', JSON.stringify(after.map(x => x.content)) === JSON.stringify(['单聊第一句', '单聊回复一', '旁白一声', '单聊第二句', '单聊回复二', '单聊最后一句']), after.map(x => x.content));
t('parentId 连成一条链（新 id）', after.every((x, i) => i === 0 ? !x.parentId : x.parentId === after[i - 1].id), after.map(x => x.parentId));
t('assistant 都挂 speakerId=ga；旁白保持 narration=true 且不硬塞 speakerId', after[1].speakerId === 'ga' && after[4].speakerId === 'ga' && after[2].narration === true && !after[2].speakerId, { s1: after[1].speakerId, s2: after[2].speakerId, n2: after[2].narration });
t('variants 只留当前版（不带 variants / vIdx）；inj 不带；dt 不复制', !after[1].variants && !after[1].vIdx && !after[1].inj && !after[1].dt, after[1]);
t('story / storyAfter 照带', after[0].story && after[0].story.day === 9 && after[1].storyAfter && after[1].storyAfter.hour === 23);
t('图片照带', Array.isArray(after[1].images) && after[1].images[0] === 'data:image/png;base64,AAAA');
const st = await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const get = (k) => new Promise(r => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result && q.result.v); });
  const out = { clock: await get('clock:gg'), branch: await get('branch:gg'), greeted: await get('greeted:gg'), bk: [] };
  const all = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').getAll(); q.onsuccess = () => r(q.result || []); });
  out.bk = all.filter(x => String(x.k).startsWith('grpBackup:gg:')).map(x => ({ k: x.k, n: x.v && x.v.msgs ? x.v.msgs.length : -1 }));
  db.close(); return out;
});
t('clock:<群id> 整个覆盖成源 clock', !!(st.clock && st.clock.day === 9 && st.clock.hour === 23 && st.clock.minute === 40), st.clock);
t('setLeaf 到接进来的最后一条（branch:gg = 新最后一条 id）', st.branch === after[5].id, st.branch);
t('greeted:<gid> 置 true（防自动再插开场白）', st.greeted === true, st.greeted);
t('覆盖前留了 grpBackup:<gid>:<ts>，条数 = 原群消息数', st.bk.length === 1 && st.bk[0].n === oldCount, st.bk);
const srcStill = await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const all = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result || []); });
  db.close(); return all.filter(x => x.charId === 'ga');
});
t('源单聊原样不动（原来的问候还在，6 条接续源一字不改）', srcStill.length >= 6 && JSON.stringify(srcStill.slice(-6).map(x => x.content)) === JSON.stringify(['单聊第一句', '单聊回复一', '旁白一声', '单聊第二句', '单聊回复二', '单聊最后一句']) && srcStill[0].content.includes('甲的开场白'), { n: srcStill.length, c: srcStill.map(x => x.content) });
await page.evaluate(() => document.getElementById('btn-group-back').click());
await sleep(800);
t('返回聊天页能看到接进来的 6 条', await page.evaluate(() => document.getElementById('view-chat').classList.contains('active') && document.querySelectorAll('#messages .msg').length >= 6));

console.log('');
t('全程无页面级 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
console.log('');
console.log('汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass + fail) + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
