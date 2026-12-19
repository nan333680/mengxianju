// e2e-r60.mjs —— 0.6.0.1（R60）：删群聊旁白 + 用量角标挪到一轮最后一条
//
// 纯 Node 部分：
//   · splitBySpeaker：认得出名字 / 认不出的【名字】/ 没名字的行 / 全文都没【】
//     —— 全都不再产 narration；归人正确（上一个说话人 → 没有就本轮 primary）；正文不丢
//   · persona 的「# 这一幕怎么写」成文不含「旁白」，三条旧规则（*心里话* / 不指名代词 /
//     所有人可见）还在
//   · index.html / app.js 里 g-narr-on、narrLines、narrOk、showNarration 这些口子清干净
// 浏览器部分：
//   · 一轮 3 条（不同人）/ 2 条（同一人）/ 1 条：.tk 只在末条、数字是整轮 usage 原样
//   · 旧数据（usage 在第 1 条 + 后面 injRef 指回第 1 条）只读推导到末条，库里不动
//   · 混合数据（后条自己也有 usage）以它自己为准，不双画；扫到它就停
//   · 总用量面板的历史补算（histTokens）照旧；长按「这一轮的用量」入口在末条
//   · 旧 narration:true 消息（+ 群开场白）照旧渲染成 .msg.narr
//   · showUsage:false → 无 .tk
import puppeteer from 'puppeteer-core';
import { seedChars, waitIdle } from './e2e-helper.mjs';
import { readCode } from './e2e-src.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { buildTurnNote } from '../www/js/persona.js';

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

console.log('=== 1. splitBySpeaker（纯函数，产品里那份实现）===');
const appCode = readCode(WWW + '/js/app.js');
const splitBySpeaker = new Function(cut(appCode, 'function splitBySpeaker(') + '; return splitBySpeaker;')();
const MEM = [{ id: 'ga', name: '甲' }, { id: 'gb', name: '乙' }];
const PRI = { id: 'ga', name: '甲' };
const SPL = (s) => splitBySpeaker(s, MEM, PRI);
const noNarr = (xs) => Array.isArray(xs) && xs.every(x => x && x.narration !== true);
{
  const a = SPL('【甲】“你好。”' + NL + '【乙】“嗯。”');
  t('认得出的名字照旧归那个人', a.length === 2 && a[0].speakerId === 'ga' && a[1].speakerId === 'gb', a);
  t('splitBySpeaker 只剩 3 个参数（不再收 narrOk）', splitBySpeaker.length === 3, splitBySpeaker.length);
  t('结果里没有 narration 标记', noNarr(a), a);
}
{
  const a = SPL('【乙】“乙说。”' + NL + '【旁白】窗外下雨了。');
  t('认不出的【旁白】：去掉标记 → 归上一个说话人乙（不是 primary 甲）', a.length === 2 && a[1].speakerId === 'gb' && a[1].text === '窗外下雨了。', a);
  t('【旁白】三个字不留正文里、不产 narration', noNarr(a) && !a[1].text.includes('【'), a);
}
{
  const a = SPL('【旁白】' + NL + '然后，风停了。');
  t('空 rest 的标记行跳过（不产空 piece）；后面没名字的行归 primary', a.length === 1 && a[0].speakerId === 'ga' && a[0].text === '然后，风停了。', a);
}
{
  const a = SPL('【旁白】' + NL + '【旁白】');
  t('一轮全剥空 → fallback：raw 归 primary（一条，不丢）', a.length === 1 && a[0].speakerId === 'ga' && a[0].text === '【旁白】' + NL + '【旁白】', a);
}
{
  const inp = '【甲】“第一句。”' + NL + '（窗外很安静。）' + NL + '【乙】“第二句。”' + NL + '“第三句没名字。”';
  const a = SPL(inp);
  t('没名字的行（有没有括号一样）→ 归上一个说话人', a.length === 4 && a[1].speakerId === 'ga' && a[3].speakerId === 'gb', a);
  t('括号包住的那行也是归人、不是 narration', noNarr(a) && a[1].text === '（窗外很安静。）', a);
  t('正文不丢：输出 texts 拼起来 == 输入去掉行首【…】和空行', a.map(x => x.text).join(NL) === inp.replace(/^【[^】]{1,24}】/gm, '').split(NL).filter(s => s.trim()).join(NL), a);
}
{
  const a = SPL('只有一段没有名字也没有引号。');
  t('全文没有【】：fallback 整段归 primary（不拆、不丢）', a.length === 1 && a[0].speakerId === 'ga' && a[0].text === '只有一段没有名字也没有引号。' && noNarr(a), a);
  const b = SPL('“只有引号没有名字。”');
  t('全文没有【】但带引号：同样走 fallback 归 primary', b.length === 1 && b[0].speakerId === 'ga' && b[0].text === '“只有引号没有名字。”', b);
}
{
  const a = SPL('【丁】我不是这里的。');
  t('认不出的名字：去标记、归 primary（本轮没有上一个）', a.length === 1 && a[0].speakerId === 'ga' && a[0].text === '我不是这里的。' && noNarr(a), a);
}

console.log('');
console.log('=== 2. persona「# 这一幕怎么写」成文 ===');
const prompt1 = String(buildTurnNote({ name: '甲' }, { name: '甲' }, { speaker: '甲', narrative: true, memberNames: ['甲', '乙'], sceneLen: 'mid' }));
const si = prompt1.indexOf('# 这一幕怎么写');
const rest = si >= 0 ? prompt1.slice(si + 1) : '';
const ni = rest.indexOf(NL + '# ');
const sceneBlock = si < 0 ? '' : rest.slice(0, ni < 0 ? rest.length : ni);
t('群聊 prompt 有「# 这一幕怎么写」', si >= 0 && sceneBlock.length > 100, si);
t('整段不含「旁白」', !sceneBlock.includes('旁白'), sceneBlock.slice(0, 200));
t('有「每一行都必须以说话人的名字开头」', sceneBlock.includes('每一行都必须以说话人的名字开头'));
t('仍保留「不要出现不指名的代词」', sceneBlock.includes('不要出现不指名的代词'));
t('仍保留「心里那一层用一对 * 包住」', sceneBlock.includes('心里那一层用一对 * 包住'));
t('仍保留「所有人在场都能看见的」', sceneBlock.includes('所有人在场都能看见的'));
t('不再有【旁白】那种说法', !prompt1.includes('引号外的动作、【旁白】'));

console.log('');
console.log('=== 3. 静态口子：g-narr-on / narrLines / narrOk / showNarration ===');
const indexCode = fs.readFileSync(WWW + '/index.html', 'utf8');
const i18nCode = readCode(WWW + '/js/i18n.js');
t('index.html 没有 #g-narr-on', !indexCode.includes('g-narr-on'));
t('app.js 里 narrLines / narrOk / g-narr-on / showNarration 都没有', !/narrLines|narrOk|g-narr-on|showNarration/.test(appCode));
t('app.js 的 splitBySpeaker 签名是 (text, members, primary)', /function splitBySpeaker\(text, members, primary\)/.test(appCode));
t('splitBySpeaker 里没有两处 narration:true 了', !/narration\s*:\s*true/.test(cut(appCode, 'function splitBySpeaker(')));
t('旧群设定的两段 hint 没了', !indexCode.includes('聊天页那个「场景」是') && !indexCode.includes('上面写<b') && !indexCode.includes('群在他家时留空'));
t('群设定人称改成「你」', indexCode.includes('在角色眼里，你是谁（本群共用）') && indexCode.includes('你在这个群里的住处（一般不填）') && indexCode.includes('比如：你是常来的老客'));
t('「常驻，不是聊天页的「场景」」压进了标签括注', indexCode.includes('常驻，不是聊天页的「场景」'));
t('i18n 的 key 也改成「你」了', i18nCode.includes('在角色眼里，你是谁（本群共用）') && i18nCode.includes('你在这个群里的住处（一般不填）'));
t('旧 i18n 人称 key 已换掉', !i18nCode.includes('在角色眼里，他是谁') && !i18nCode.includes('他在这个群里的住处'));
t('i18n 用量菜单改成「这一轮的用量」', i18nCode.includes('这一轮的用量'));
t('placeholder 也跟着改「你」、示例缩短', indexCode.includes('比如：你是常来的老客，三个人都认识你。') && !indexCode.includes('三个人认识很多年了，说话不客气'));
t('g-home placeholder 的留空提醒还在', indexCode.includes('留空 = 用 ⚙ 全局「你的居处」；群在你家时也留空。'));
t('「本群共用」的提醒还在', indexCode.includes('你是谁（本群共用）'));

// ================= 浏览器 ================= 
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

let replyText = '';
let replyUsage = null;
let streamN = 0;
await page.setRequestInterception(true);
page.on('request', req => {
  if (!req.url().includes('/chat/completions')) { req.continue(); return; }
  if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } }); return; }
  let b = {}; try { b = JSON.parse(req.postData() || '{}'); } catch { b = {}; }
  if (b.stream) {
    streamN++;
    let body = 'data: ' + JSON.stringify({ choices: [{ delta: { content: replyText } }] }) + NL + NL;
    if (replyUsage) body += 'data: ' + JSON.stringify({ choices: [{ delta: {} }], usage: replyUsage }) + NL + NL;
    body += 'data: [DONE]' + NL + NL;
    req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'text/event-stream', body }); return;
  }
  req.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{}' } }] }) });
});

const getMsgs = (cid) => page.evaluate(async (cid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const all = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result || []); });
  db.close();
  return all.filter(m => m.charId === cid).sort((a, b) => (a.ts || 0) - (b.ts || 0))
    .map(m => ({ id: m.id, role: m.role, content: m.content, speakerId: m.speakerId || null, narration: m.narration === true, usage: m.usage || null, injRef: m.injRef || '', inj: !!m.inj }));
}, cid);
const badge = () => page.evaluate(() => [...document.querySelectorAll('#messages .tk')].map(e => ({ id: e.closest('.msg').dataset.id, text: e.textContent.replace(/\s+/g, ' ').trim() })));
const selectChar = async (id) => {
  await page.evaluate((id) => { const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.dataset.id === id); if (c) c.click(); }, id);
  await page.waitForFunction(() => document.querySelectorAll('#messages .msg').length >= 1, { timeout: 25000 }).catch(() => null);
  await sleep(800);
};
const send = async (text) => {
  await page.evaluate((x) => { const el = document.getElementById('input'); el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await sleep(150);
  await page.evaluate(() => document.getElementById('btn-send').click());
  await waitIdle(page, 8000, 60000);
  await sleep(800);
};

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 60000 });
await sleep(1000);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(700);
await seedChars(page, [{ name: '甲', id: 'ga' }, { name: '乙', id: 'gb' }]);
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', longMemory: false, liveV2: false, showUsage: true, clockFlow: false }) });
  await put('characters', { id: 'gg', name: 'R60群', isGroup: true, memberIds: ['ga', 'gb'], speakMode: 'round', turnIndex: 0, avatar: null,
    greeting: '（两个人都在。）', presetKey: 'blank', createdAt: Date.now(), narrative: true, showNarration: true, sceneLen: 'mid', sceneMix: 'duo',
    autoScene: 0, allowSilence: false, memberCfg: { ga: { joinedAt: Date.now() }, gb: { joinedAt: Date.now() } } });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
await selectChar('gg');

console.log('');
console.log('=== 4. 新数据：一轮 3 条 → .tk 只在最后一条 ===');
replyText = '【甲】“第一句。”' + NL + '【乙】“第二句。”' + NL + '【甲】“第三句。”';
replyUsage = { prompt_tokens: 1234, completion_tokens: 56, prompt_cache_hit_tokens: 78, total_tokens: 1290 };
streamN = 0;
await send('开始');
let mm = await getMsgs('gg');
let ai = mm.filter(m => m.role === 'assistant');
let last3 = ai.slice(-3);
t('这一轮拆成 3 条（甲 / 乙 / 甲）', last3.length === 3 && last3[0].speakerId === 'ga' && last3[1].speakerId === 'gb' && last3[2].speakerId === 'ga', last3);
t('usage 只挂最后一条（第 1、2 条没有）', !last3[0].usage && !last3[1].usage && !!last3[2].usage, last3.map(x => Object.keys(x.usage || {})));
t('usage 的数字原样（整轮那一次调用）', last3[2].usage && last3[2].usage.prompt_tokens === 1234 && last3[2].usage.completion_tokens === 56, last3[2].usage);
let badges = await badge();
t('一轮 3 条只有 1 个 .tk，挂在最后一条', badges.length === 1 && badges[0].id === last3[2].id, badges);
t('.tk 的数字 = 该轮 usage（含缓存）', /↑1234 ↓56/.test(badges[0] ? badges[0].text : '') && (badges[0] ? badges[0].text : '').includes('缓存 78'), badges[0]);
t('第 1、2 条没有 .tk', !badges.some(b => b.id === last3[0].id || b.id === last3[1].id), badges);

console.log('');
console.log('=== 5. 同一人 2 条 → 只在第 2 条 ===');
replyText = '【乙】“一。”' + NL + '【乙】“二。”';
replyUsage = { prompt_tokens: 700, completion_tokens: 30, prompt_cache_hit_tokens: 10, total_tokens: 730 };
await send('再来');
mm = await getMsgs('gg'); ai = mm.filter(m => m.role === 'assistant');
const last2 = ai.slice(-2);
t('同一人 2 条：只在第 2 条有 usage', last2.length === 2 && last2[0].speakerId === 'gb' && last2[1].speakerId === 'gb' && !last2[0].usage && !!last2[1].usage, last2);
badges = await badge();
t('上一轮那条还在，加上这轮末条 = 2 个 .tk', badges.length === 2 && badges.some(b => b.id === last3[2].id) && badges.some(b => b.id === last2[1].id) && !badges.some(b => b.id === last2[0].id), badges);

console.log('');
console.log('=== 6. 单条的一轮 → 照旧有 ===');
replyText = '【甲】“独一条。”';
replyUsage = { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 };
await send('单条');
mm = await getMsgs('gg'); ai = mm.filter(m => m.role === 'assistant');
const last1 = ai.slice(-1)[0];
t('单条的一轮 usage 在这一条上', !!last1 && !!last1.usage && last1.usage.prompt_tokens === 50, last1);
badges = await badge();
t('单条的一轮也有 .tk（共 3 个）', badges.length === 3 && badges.some(b => b.id === last1.id), badges);

console.log('');
console.log('=== 7. 旧数据：usage 在首条 + 后面 injRef → 只读推导到末条 ===');
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const now = Date.now();
  await put('characters', { id: 'gold', name: '旧数据群', isGroup: true, memberIds: ['ga', 'gb'], speakMode: 'round', turnIndex: 0, avatar: null, greeting: '', presetKey: 'blank', createdAt: now, narrative: true, sceneLen: 'mid' });
  await put('messages', { id: 'old0', charId: 'gold', role: 'user', content: '旧一轮', ts: now - 50000 });
  await put('messages', { id: 'old1', charId: 'gold', role: 'assistant', content: '旧的第一条', ts: now - 49990, usage: { prompt_tokens: 500, completion_tokens: 20, prompt_cache_hit_tokens: 7, total_tokens: 520 } });
  await put('messages', { id: 'old2', charId: 'gold', role: 'assistant', content: '旧的第二条', ts: now - 49980, injRef: 'old1' });
  await put('messages', { id: 'old3', charId: 'gold', role: 'assistant', content: '旧的第三条', ts: now - 49970, injRef: 'old1' });
  await put('messages', { id: 'oldnarr', charId: 'gold', role: 'assistant', content: '旧旁白一句', narration: true, ts: now - 49960 });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
await selectChar('gold');
badges = await badge();
t('旧数据：.tk 只在末条 old3（old1 不再画）', badges.length === 1 && badges[0].id === 'old3', badges);
t('旧数据的 .tk 数字 = old1 的整轮 usage', badges[0] && /↑500 ↓20/.test(badges[0].text) && badges[0].text.includes('缓存 7'), badges[0]);
let gm = await getMsgs('gold');
t('只读：库里的 usage 仍在 old1，old2 / old3 没有被搬过去', !!gm.find(m => m.id === 'old1').usage && !gm.find(m => m.id === 'old2').usage && !gm.find(m => m.id === 'old3').usage, gm.map(x => [x.id, !!x.usage]));
const narrDom = await page.evaluate(() => { const e = document.querySelector('#messages .msg.narr'); return e ? e.textContent : null; });
t('旧 narration:true 的消息照旧渲染成 .msg.narr', !!narrDom && narrDom.includes('旧旁白一句'), narrDom);

console.log('');
console.log('=== 8. 长按末条：「这一轮的用量」入口还在（走同一个映射）===');
await page.evaluate(() => { const el = document.querySelector('#messages .msg[data-id="old3"]'); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
await page.waitForFunction(() => !!document.querySelector('.msg-menu'), { timeout: 8000 }).catch(() => null);
await page.evaluate(() => { const b = document.querySelector('.msg-menu [data-more]'); if (b) b.click(); });
await sleep(300);
const menuTxt = await page.evaluate(() => (document.querySelector('.msg-menu') || {}).textContent || '');
t('旧数据末条长按有「这一轮的用量」和「这一轮用了什么」', menuTxt.includes('这一轮的用量') && menuTxt.includes('这一轮用了什么'), menuTxt.slice(0, 200));
await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes('这一轮的用量')); if (b) b.click(); });
await sleep(400);
const toastTxt = await page.evaluate(() => (document.getElementById('toast') || {}).textContent || '');
t('点「这一轮的用量」→ toast 用整轮数字（这一轮：输入 500 / 输出 20）', toastTxt.includes('这一轮：输入 500 / 输出 20') && toastTxt.includes('缓存命中 7'), toastTxt);

console.log('');
console.log('=== 9. 总用量面板的「历史正文合计」照旧（只算 m.usage，不因显示挪位变）===');
await page.evaluate(() => document.getElementById('btn-settings').click()); await sleep(700);
await page.evaluate(() => { const b = [...document.querySelectorAll('#drawer-menu [data-wb-drawer]')].find(x => x.dataset.wbDrawer === 'mine'); if (b) b.click(); });
await sleep(1600);
const usageTxt = await page.evaluate(() => (document.getElementById('usage-body') || {}).textContent || '');
t('用量面板：历史正文合计 520 tokens 还在', usageTxt.includes('当前角色历史正文合计 520 tokens'), usageTxt.slice(0, 300));

console.log('');
console.log('=== 10. 混合数据（后条自己也有 usage）→ 以它自己为准，不双画 ===');
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const now = Date.now();
  await put('characters', { id: 'gmix', name: '混合数据群', isGroup: true, memberIds: ['ga', 'gb'], speakMode: 'round', turnIndex: 0, avatar: null, greeting: '', presetKey: 'blank', createdAt: now, narrative: true, sceneLen: 'mid' });
  await put('messages', { id: 'mx0', charId: 'gmix', role: 'user', content: '混一轮', ts: now - 40000 });
  await put('messages', { id: 'mx1', charId: 'gmix', role: 'assistant', content: '混一', ts: now - 39990, usage: { prompt_tokens: 111, completion_tokens: 22, total_tokens: 133 } });
  await put('messages', { id: 'mx2', charId: 'gmix', role: 'assistant', content: '混二', ts: now - 39980, injRef: 'mx1', usage: { prompt_tokens: 222, completion_tokens: 33, total_tokens: 255 } });
  await put('messages', { id: 'mx3', charId: 'gmix', role: 'assistant', content: '混三', ts: now - 39970, injRef: 'mx1' });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
await selectChar('gmix');
badges = await badge();
t('混合数据：mx2 用自己的 usage（不双画）、mx1 也留自己那一份、mx3 没有', badges.length === 2 && badges.some(b => b.id === 'mx1' && /↑111 ↓22/.test(b.text)) && badges.some(b => b.id === 'mx2' && /↑222 ↓33/.test(b.text)) && !badges.some(b => b.id === 'mx3'), badges);
const mixOk = await page.evaluate(() => document.querySelectorAll('#messages .msg .tk').length === document.querySelectorAll('#messages .msg:has(.tk)').length);
t('每条消息最多只画一个 .tk（不双画）', mixOk === true);

console.log('');
console.log('=== 11. showUsage:false → 没有 .tk ===');
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  const v = Object.assign({}, (rec && rec.v) || {}, { showUsage: false });
  await new Promise(r => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ k: 'settings', v }); tx.oncomplete = r; });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
await selectChar('gmix');
t('showUsage:false → 整页没有 .tk', (await badge()).length === 0, await badge());

console.log('');
t('没有 pageerror', errs.length === 0, errs.slice(0, 3));
console.log('');
console.log('通过 ' + pass + ' / 失败 ' + fail);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
