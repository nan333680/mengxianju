// e2e-blankretry.mjs — 0.5.9：思考吃满预算导致正文为空时，关掉思考重发一次
//
// 起因：0.5.9 的对照实验里 56 次调用出现 1 次 —— completion_tokens 596、
// reasoning_tokens 也是 596、content 空串、finish_reason 还是 'stop'。
// 旧行为是静默换成 buildBlankFallback 的一句话，用户只会以为「她今天敷衍」。
//
// 这一套钉三件事：
//   1. 思考吃满 → 会重发一次，且那次【必须】带 thinking:{type:'disabled'}
//   2. 重发拿到了正文 → 落库的是那句正文，不是兜底
//   3. 重发还是空 → 才走兜底；而【没在思考】的空回复不该触发重发
import puppeteer from 'puppeteer-core';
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
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000,
  args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 流式那一路回什么 / 非流式（重发）那一路回什么 —— 每轮重置
let streamMode = 'empty-think';
let onceMode = 'ok-text';
const streamCalls = [], onceCalls = [];
await page.setRequestInterception(true);
page.on('request', req => {
  if (!req.url().includes('/chat/completions')) return req.continue();
  if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'*', 'Access-Control-Allow-Methods':'*' } }); return; }
  let b = {}; try { b = JSON.parse(req.postData() || '{}'); } catch (e) { /* ignore */ }
  const CORS = { 'Access-Control-Allow-Origin':'*' };
  if (b.stream) {
    streamCalls.push(b);
    const out = [];
    if (streamMode === 'empty-think') {
      // 思考把 completion 全吃光：正文只有空 delta
      out.push(JSON.stringify({ choices: [{ delta: { content: '' } }] }));
      out.push(JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 596, total_tokens: 696,
                 completion_tokens_details: { reasoning_tokens: 596 } } }));
    } else {
      // 空回复，但思考只占一小部分（模型自己选择了沉默）→ 不该重发
      out.push(JSON.stringify({ choices: [{ delta: { content: '' } }] }));
      out.push(JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140,
                 completion_tokens_details: { reasoning_tokens: 8 } } }));
    }
    req.respond({ status: 200, headers: CORS, contentType: 'text/event-stream',
      body: out.map(s => 'data: ' + s + NL + NL).join('') + 'data: [DONE]' + NL + NL });
    return;
  }
  onceCalls.push(b);
  const content = onceMode === 'ok-text' ? '她把手收回来，指尖在袖口停了一下。' : '';
  req.respond({ status: 200, headers: CORS, contentType: 'application/json',
    body: JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: content ? 30 : 5, total_tokens: content ? 130 : 105 } }) });
});

const CID = 'cb1';
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
});
await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(700);
await page.evaluate(async (id) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (st, rec) => new Promise(r => { const tx = db.transaction(st, 'readwrite'); tx.objectStore(st).put(rec); tx.oncomplete = r; });
  const rec = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  await put('kv', { k: 'settings', v: Object.assign({}, (rec && rec.v) || {}, {
    apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', provider: 'deepseek', model: 'deepseek-flash',
    longMemory: false, worldbookOn: false, poseCard: false, liveV2: false, lifeSelf: false,
    myProfile: '', myEnv: '', contextRounds: 10 }) });
  await put('characters', { id, name: '甲', greeting: '（开场）', persona: '你是甲。', avatar: null,
    presetKey: 'blank', createdAt: Date.now(), temperature: 1, maxTokens: 2048,
    verbosity: 'medium', descLevel: 'mid', detailDrive: 'mid', povStyle: '', thinkMode: false,
    appearance: '', appearanceOn: true, splitMessages: false, hesitation: false, longMemory: false,
    kaomojiFreq: 0, emojiFreq: 0, contextRounds: 10, memberIds: null });
  db.close();
}, CID);
// ⚠️ seed 只写库，页面里的 allChars 还是空的 —— 不重载就点不到人，发消息也就不会发。
await page.reload({ waitUntil: 'networkidle0' }); await sleep(900);

const lastAssistant = () => page.evaluate(async (cid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const all = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  const mine = all.filter(m => m.charId === cid && m.role === 'assistant').sort((a, b) => a.ts - b.ts);
  return mine.length ? mine[mine.length - 1].content : null;
}, CID);

const say = async (text) => {
  await page.evaluate(x => { const i = document.getElementById('input'); i.value = x; i.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await sleep(150);
  await page.evaluate(() => document.getElementById('btn-send').click());
  for (let i = 0; i < 120; i++) { await sleep(200); const b = await page.$eval('#btn-stop', e => !e.classList.contains('hidden')).catch(() => false); if (!b) break; }
  await sleep(600);
};

await page.evaluate((cid) => { const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.dataset.id === cid) || [...document.querySelectorAll('#char-list .char-card')][0]; if (c) c.click(); }, CID);
await sleep(1200);
t('进到聊天页', await page.evaluate(() => document.querySelector('#view-chat').classList.contains('active')));

console.log('');
console.log('=== 1. 思考吃满 → 关掉思考重发 → 落库的是重发拿到的那句 ===');
streamCalls.length = 0; onceCalls.length = 0;
streamMode = 'empty-think'; onceMode = 'ok-text';
await say('在吗');
// ⚠️ 这里必须是 >= 1，不是 === 1：空回复走兜底之后，0.5.3.4 那条【重写回路】
//    可能对兜底文本再评一次（它看的是正文，兜底也是正文）—— 那是既有机制，不是 bug。
//    写死 === 1 会让「模板表里哪天加了兜底句里的某个词」变成一条莫名其妙的红。
//    真正要钉的是【重发只发生一次】，由下面 onceCalls.length === 1 守。
t('主调用的流式请求发了', streamCalls.length >= 1, streamCalls.length);
t('★ 触发了一次重发（非流式）', onceCalls.length === 1, onceCalls.length);
t('★ 重发带上了 thinking:{type:disabled}', !!(onceCalls[0] && onceCalls[0].thinking && onceCalls[0].thinking.type === 'disabled'),
  onceCalls[0] && JSON.stringify(onceCalls[0].thinking));
t('重发带上了 max_tokens（不是默认 1024）', onceCalls[0] && onceCalls[0].max_tokens >= 2048, onceCalls[0] && onceCalls[0].max_tokens);
const c1 = await lastAssistant();
t('★ 落库的是重发那次的正文', c1 === '她把手收回来，指尖在袖口停了一下。', c1);

console.log('');
console.log('=== 2. 重发还是空 → 才走兜底，而且只重发一次 ===');
streamCalls.length = 0; onceCalls.length = 0;
streamMode = 'empty-think'; onceMode = 'empty';
await say('在吗');
t('只重发了一次（没有循环）', onceCalls.length === 1, onceCalls.length);
const c2 = await lastAssistant();
t('落库的不是空（走兜底了）', !!c2 && c2.length > 0, c2);
t('落库的不是重发那次的正文', c2 !== '她把手收回来，指尖在袖口停了一下。', c2 && c2.slice(0, 40));

console.log('');
console.log('=== 3. 空回复但没在思考 → 不重发（别把「她选择沉默」当故障） ===');
streamCalls.length = 0; onceCalls.length = 0;
streamMode = 'empty-nothink'; onceMode = 'ok-text';
await say('在吗');
// 流式次数可能是 2：空回复走兜底之后，5.3.4 那条【重写回路】可能对兜底文本再评一次。
// 那是已有机制，和这一项无关 —— 这一节只钉「没有关掉思考重发」。
t('主调用的流式请求发了', streamCalls.length >= 1, streamCalls.length);
t('★ 没有重发', onceCalls.length === 0, onceCalls.length);
const c3 = await lastAssistant();
t('落库的仍是一句话（兜底）', !!c3 && c3.length > 0, c3 && c3.slice(0, 40));

console.log('');
console.log('=== 4. 没有 JS 错误 ===');
t('无 pageerror', errs.length === 0, errs.slice(0, 3));

console.log('');
console.log('通过 ' + pass + ' / 失败 ' + fail);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
