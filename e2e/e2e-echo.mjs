// 提示词复述的护栏（0.5.8.12）
//
// 起因：0.5.8.11 备份里，古明地恋 idx51 把整份「本轮段」从 # 相关设定 一路抄到
// 「# 这几样这一轮别再用」，2388 字，连世界书正文、时间、记忆条目都在里面。
// usage completion 1757 —— 是模型自己生成的，不是程序插进去的。
//
// 这套盯四件事：
//   1. 首版复述 → 同一场景重写一次，且【不把原稿发回去】
//   2. 重写版仍复述 → 这一轮不落库，弹「这条把我的说明抄出来了」
//   3. 她写进正文的【第 N 天 …】被剥掉
//   4. 提示词侧：epic 有段内密度下限；本轮段有「不是你要写的内容」这条边界
// 断言读的是【真正发出去的请求体】（window.fetch 被换掉），不是源码字符串。

import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const NL = String.fromCharCode(10);
const MIME = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
page.on('pageerror', e => errs.push(e.message));
let pass = 0, fail = 0;
const t = (n, ok, ex='') => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); } };

// 换掉 fetch：按段落切「这一趟返回什么」，并把每一份请求体留档。
// 用替换 fetch 而不是 request interception —— 这里要看 messages 里到底发了什么。
await page.evaluateOnNewDocument(() => {
  window.__hits = { chat: [] };
  window.__mode = 'ok';
  window.__n = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (url, opts) {
    const u = String(url);
    let body = {};
    try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
    if (!u.includes('/chat/completions')) return realFetch(url, opts);
    if (body.stream === false) {
      return new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    window.__hits.chat.push(body);
    window.__n++;
    const L = String.fromCharCode(10);
    const LEAK = [
      '# 相关设定',
      '（这些是背景设定，供你理解世界，不必主动复述。）',
      '',
      '# 现在的时间',
      '剧情里现在是 秋 · 第 1 天 · 傍晚 23:40 · 晴。这是你们对话内的剧情时间。',
      '',
      '# 本轮要求',
      '这一次的回复里，不加颜文字。',
      '*这不就是我的设定吗。*'
    ].join(L);
    const OK = '她抬头看了看窗外，雨点正砸在玻璃上。"……又下了。"' + L + L + '她把杯子往桌上一搁，水晃出来一点。';
    const STAMP = '【第 3 天 傍晚 18:50】' + L + '她抬头看了看天色，云压得很低。';
    const STAMP_B = '[第 2 天 早上 07:20]' + L + '【清晨】她拉开窗帘，天刚亮。';
    let text = OK;
    if (window.__mode === 'leak-then-ok') text = window.__n === 1 ? LEAK : OK;
    else if (window.__mode === 'leak-twice') text = LEAK;
    else if (window.__mode === 'stamp') text = STAMP;
    else if (window.__mode === 'stampbracket') text = STAMP_B;
    const chunk = (o) => 'data: ' + JSON.stringify(o) + L + L;
    const payload = chunk({ choices: [{ delta: { content: text } }] })
      + chunk({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 5 } })
      + 'data: [DONE]' + L + L;
    return new Response(payload, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
});

await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});

await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(800);
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st,'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  // ⚠️ 描写档位放在【全局】而不是角色上（0.5.8.12 踩到的）：
  //    v0.3.1 的 migrateFollowKeysToGlobal 会在首次启动时把角色身上的
  //    descLevel / detailDrive 删掉（退回跟随全局）。种在角色上会被它洗掉，
  //    于是 descLevel 变成 mid，NARR_LEN 那一段读到的就不是 high。
  await put('kv', { k: 'settings', v: { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', clockMode: false, historyTime: false, liveV2: false, descLevel: 'high', detailDrive: 'max' } });
  db.close();
});

const CID = 'echo1';
const CH = {
  id: CID, name: '蓝白', greeting: '', persona: '你是蓝白。',
  avatar: null, temperature: 1.0, maxTokens: 2048, topP: 1.0, reasoningEffort: 'low',
  contextRounds: 20, kaomojiFreq: 0, emojiFreq: 0,
  verbosity: 'epic', splitMessages: false, typingDelay: 0, hesitation: false,
  showTyping: true, longMemory: false, allowEditMine: false,
  povLock: false, appearance: '', appearanceOn: true,
  presetKey: 'blank', createdAt: Date.now()
};
await page.evaluate(async (c) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st,'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const clr = (st) => new Promise(r => { const tx = db.transaction(st,'readwrite'); tx.objectStore(st).clear(); tx.oncomplete = r; });
  await clr('characters'); await clr('messages');
  await put('characters', c);
  await put('kv', { k: 'lastCharId', v: c.id });
  await put('kv', { k: 'greeted:' + c.id, v: true });
  db.close();
}, CH);
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1600);

const dbAll = (st) => page.evaluate(s => new Promise(res => {
  const o = indexedDB.open('ai-companion');
  o.onsuccess = () => { const db = o.result; const rq = db.transaction(s).objectStore(s).getAll(); rq.onsuccess = () => { res(rq.result); db.close(); }; };
}), st);
const setMode = (m) => page.evaluate(x => { window.__mode = x; window.__n = 0; window.__hits.chat.length = 0; }, m);
const bids = async () => (await dbAll('messages')).filter(m => m.role === 'assistant').map(m => m.content);
const waitSettled = async () => {
  await sleep(700);
  for (let i = 0; i < 150; i++) {
    const busy = await page.evaluate(() => !document.getElementById('btn-stop').classList.contains('hidden'));
    if (!busy) break;
    await sleep(100);
  }
  await sleep(900);
};
const send = async (text) => {
  await page.evaluate(() => { document.getElementById('input').value = ''; });
  await page.type('#input', text);
  await page.evaluate(() => document.getElementById('btn-send').click());
  await waitSettled();
};
const sysAll = (req) => (req && req.messages || []).filter(m => m.role === 'system').map(m => String(m.content || '')).join(NL);

console.log('=== 1. 复述 → 重写一次，且不把原稿发回去 ===');
await setMode('leak-then-ok');
await send('雨下大了。');
const reqs1 = await page.evaluate(() => window.__hits.chat.length);
t('★ 一共两趟（首版 + 重写一次）', reqs1 === 2, 'requests=' + reqs1);
const second = await page.evaluate(() => JSON.stringify((window.__hits.chat[1] || {}).messages || []));
t('★ 第二趟没有把 2388 字那种原稿发回去', !second.includes('这些是背景设定'), '');
t('第二趟说了「上一条不合格」', second.includes('上一条不合格'), '');
const b1 = await bids();
t('★ 落库的是重写版', b1.length >= 1 && b1[b1.length-1].includes('雨点正砸在玻璃上'), JSON.stringify(b1[b1.length-1]).slice(0,60));
t('★ 库里没有复述', !b1.some(x => x.includes('相关设定') || x.includes('这些是背景设定')), '');
t('没有弹错误卡', (await page.$$('.err-bub')).length === 0);

console.log('');
console.log('=== 2. 重写版还在复述 → 不落库 + 错误卡 ===');
await setMode('leak-twice');
await send('那就再说一次。');
const reqs2 = await page.evaluate(() => window.__hits.chat.length);
t('★ 只重写一次，不循环', reqs2 === 2, 'requests=' + reqs2);
const b2 = await bids();
t('★ 复述一个字都没进库', !b2.some(x => x.includes('相关设定') || x.includes('这些是背景设定')), JSON.stringify(b2.map(x=>x.slice(0,20))));
const errN = (await page.$$('.err-bub')).length;
t('★ 屏幕上留了一张错误卡（不静默）', errN === 1, 'err-bub=' + errN);
const errTxt = await page.$eval('.err-bub', el => el.textContent).catch(() => '');
t('★ 文案是「这条把我的说明抄出来了」', errTxt.includes('这条把我的说明抄出来了'), errTxt.slice(0,60));
t('错误卡带重试按钮', (await page.$$('.retry-btn')).length === 1);
t('文案不暴露提示词内容', !errTxt.includes('相关设定') && !errTxt.includes('背景设定'), '');
// 这一轮的卡会留在屏幕上（那正是「不静默」的意思）。下面几段拿它当基线，
// 只判「有没有新增」，不判「屏幕上有没有卡」—— 后者会被上一段污染。
const errBase = errN;
const usr = (await dbAll('messages')).filter(m => m.role === 'user');
t('他那句话还在库（没有连他的消息一起吃掉）', usr.some(m => m.content.includes('那就再说一次')), '');

console.log('');
console.log('=== 3. 正文里的【第 N 天 …】被剥掉 ===');
await setMode('stamp');
await send('天黑了。');
const b3 = await bids();
const last3 = b3[b3.length-1] || '';
t('★ 落库内容里没有时间标记', !last3.includes('【第 3 天') && !last3.includes('傍晚 18:50'), JSON.stringify(last3).slice(0,70));
t('★ 正文还在（不是整条被吞）', last3.includes('云压得很低'), JSON.stringify(last3).slice(0,70));
t('没有新增错误卡（上一轮那张还在）', (await page.$$('.err-bub')).length === errBase, '');

console.log('');
console.log('=== 3b. v0.5.9.34 图1：半角方括号时间前缀也剥 ===');
await setMode('stampbracket');
await send('天亮了。');
const b3b = await bids();
const last3b = b3b[b3b.length-1] || '';
t('★ 落库内容里没有半角方括号时间标记', !last3b.includes('[第 2 天') && !last3b.includes('07:20'), JSON.stringify(last3b).slice(0,70));
t('★ 剥完只剩「【清晨】…」——没把没「第 N 天」的【清晨】碰掉', last3b.startsWith('【清晨】') && last3b.includes('天刚亮'), JSON.stringify(last3b).slice(0,70));
t('老的【】剥法不受影响（上一轮已验）', last3.includes('云压得很低') && !last3.includes('【第 3 天'), '')

console.log('');
console.log('=== 4. 提示词侧 ===');
await setMode('ok');
await send('再说点别的。');
// ⚠️ 取【第一趟】而不是最后一趟：这一轮之后还会异步跑记忆整理，它也是一次
// /chat/completions，用 last 会读到那份精简请求，断言就查到了一个不是正餐的东西。
const req4 = await page.evaluate(() => window.__hits.chat[0]);
console.log('   这一轮发了 ' + (await page.evaluate(() => window.__hits.chat.length)) + ' 次请求');
const all4 = sysAll(req4);
const stable4 = String((req4.messages[0] || {}).content || '');
t('★ epic 有段内密度下限', stable4.includes('每一段不少于一百字'), '');
t('0.5.8.11 那句软要求也还在', stable4.includes('每一段里都要真的走过去一步'), '');
t('段数仍归 NARR_LEN.high（没有混进第二套段数）', stable4.includes('一条消息三到四段'), '');
t('★ 本轮段有「不是你要写的内容」这条边界', all4.includes('不是你要写的内容'), '');
t('边界里点明了「不要复述」', all4.includes('不要复述'), '');

t('全程无 JS 错误', errs.length === 0, errs.slice(0,3).join(' | '));

console.log('');
console.log('========================================');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close();
server.close();
process.exit(fail > 0 ? 1 : 0);