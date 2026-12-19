// e2e-v521.mjs —— 关掉「缺星号那一层就自动重写」，以及让重写不再静默。
//
// 起因（用户实测 + 脑的定位）：点「换一个版本」/ 正常回复之后，那条消息【自己】被重写了一遍，
// 而且重写完还变短了。查下来是 0.5.3.4 起一直开着的那个自动重写条件：
// 「这段对话还没出现过没说出口那一层，而这条也没写」→ 追加「补一句，用一对 * 包住」重来一次。
// 那个追加要求把模型的任务从「写一场长戏」变成「补一句心里话」，注意力一移，
// 整条就掉回长篇档的正常长度 —— 用户看到的就是「她重写了，还变短了」。
//
// 这一版：整体关掉那条条件；另外两条（模板动作 / 抄段说明）保留，那两个是真错误。
// 并且重写必须可见 —— 静默替换用户刚读到的内容，比不重写更糟。
import puppeteer from 'puppeteer-core';
import { seedChar } from './e2e-helper.mjs';
import { readCode } from './e2e-src.mjs';
import http from 'http';
import fs from 'fs';
import path from 'path';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const page = await browser.newPage();
// CI 的 runner 是 en-US，界面语言默认「跟随系统」→ 钉成中文（R59）。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
const errs = [];
page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n + (ex ? '  [' + ex + ']' : '')); } else { fail++; console.log('  FAIL ' + n + (ex ? '  [' + ex + ']' : '')); } };

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' });
await seedChar(page, '测试角色', { greeting: '' });
await page.reload({ waitUntil: 'networkidle0' });
await sleep(800);

// ══════════════════════════════════════════════════════════════
console.log('=== A. 「缺星号那一层」的来源已经关掉 ===');
const src = readCode(WWW + '/js/app.js');
t('A1 重写条件里只剩模板动作和抄段说明', /if \(_th\.length \|\| _echo\) \{/.test(src));
t('A2 不再有 _needInner 这个判定', !/_needInner/.test(src));
t('A3 不再有那个「补一句心里话」的追加要求', !/补一句，/.test(src) && !/没说出口的心里话/.test(src));
t('A4 innerMiss 那套计数已删（条件没了就是死代码）', !/innerMiss/.test(src));
t('A5 但 innerSeen 要留着 —— 它是喂提示词的，跟重写无关', /innerSeen/.test(src));
// ⚠️ 这一条只能源码断言：落库那段要真模型跑一次重写才走得到。
//    C 段验的是【渲染】，它自己造一条带 rw 的消息，不经过落库 —— 所以两段缺一不可。
t('A6 采用重写版时会记下「原稿字数 / 新字数 / 为什么」（落库那段，源码）',
  /_rwInfo = \{ from: _origLen, to: full\.length, why: _why \}/.test(src));
t('A7 落库时把它挂到第一条消息上', /if \(i === 0 && _rwInfo\) am\.rw = _rwInfo;/.test(src));

console.log('=== B. 另外两条重写条件还在（那两个是真错误）===');
t('B1 模板动作那一路', /templateHits\(full\)/.test(src) && /命中万能动作/.test(src));
t('B2 抄段说明那一路', /looksLikePromptRecho|looksLikePromptEcho/.test(src) && /提示词复述/.test(src));

console.log('=== C. 重写不再静默：气泡上挂一行说明 ===');
const rwRes = await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const cs = await db.chars.all();
  const cid = cs[0].id;
  // 造一条「被自动重写过」的消息：原稿 1200 字，重写后 800 字
  await db.msgs.add({
    id: 'rw-demo', charId: cid, role: 'assistant', parentId: '', ts: Date.now(),
    content: '重写后的正文。', story: { day: 1, phase: 'morning' },
    rw: { from: 1200, to: 800, why: '命中万能动作 顿了顿' },
  });
  return { cid };
});
await page.reload({ waitUntil: 'networkidle0' });
await sleep(900);
const badge = await page.evaluate(() => {
  const el = document.querySelector('#messages .msg[data-id="rw-demo"] .rw-badge');
  return {
    exists: !!el,
    text: el ? (el.textContent || '').trim() : '',
    title: el ? (el.getAttribute('title') || '') : '',
  };
});
t('C1 气泡上出现了「重写过」那一行', badge.exists, badge.text);
t('C2 说清了两个字数和它是变短了', /重写过/.test(badge.text) && /1200/.test(badge.text) && /800/.test(badge.text) && /少了 400 字/.test(badge.text), badge.text);
t('C3 悬停能看到触发原因（谁换的、为什么换）', /命中万能动作/.test(badge.title), badge.title);

console.log('=== D. 没被重写的消息不挂这一行 ===');
const noBadge = await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const cs = await db.chars.all();
  await db.msgs.add({ id: 'rw-plain', charId: cs[0].id, role: 'assistant', parentId: '', ts: Date.now() + 1, content: '普通一条。' });
  return true;
});
await page.reload({ waitUntil: 'networkidle0' });
await sleep(900);
const plain = await page.evaluate(() => !!document.querySelector('#messages .msg[data-id="rw-plain"] .rw-badge'));
t('D1 普通消息没有那一行（别到处挂）', !plain);

t('全程没有 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

console.log('');
console.log('汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass + fail) + ' 条');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
