// e2e-v520.mjs —— 三条用户报的问题：换版本被时间回写抹掉、续写轮重复赌心理层、设置页一个名不副实的小标题。
//
// Q2（最重）：开着「剧情时间推进」时，回复完 1.2 秒会延迟回写一次时间。
//   那次回写拿的是【这一轮开始时捕获的消息对象】，只查了「还在不在」，然后整条 put 回去。
//   而 msgs.add 就是 objectStore.put（整条覆盖）。用户在这 2 秒里点「换一个版本」，
//   regenAsVariant 写进去的 variants/vIdx 会被这次 put 整条抹掉 —— 表现是「‹ 1/2 › 又变回 1/1」。
//
// ⚠️ Q2 为什么只能【源码断言 + 机制断言】，不能端到端跑：
//   _writeBackFlow 是 send() 内部的闭包，外面拿不到；而完整复现要一次真模型回复
//   + 1.2 秒延迟 + 一次 beat 请求，还要在中间那 2 秒里点中「换一个版本」。
//   所以这里做两件事，合起来能咬住：
//     ① 用真 IndexedDB 证明「整条 put 会抹掉 variants」这个机制确实成立（A 段）
//     ② 源码断言产品代码已经改成「读最新再改字段」（B 段）
//   两条一起：机制在、写法对。谁把写法改回去，B 段必红。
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
console.log('=== A. 机制：整条 put 会抹掉版本表（Q2 成立的前提）===');
const mech = await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const ID = 'wb-mech-1';
  // 一条「换过版本」的消息：两版，当前停在第 2 版
  await db.msgs.add({ id: ID, charId: 'x', role: 'bot', parentId: '', ts: 1, content: '第二版', vIdx: 1, variants: [{ text: '第一版' }, { text: '第二版' }] });
  const before = await db.msgs.get(ID);
  // 模拟「捕获时的旧对象」整条写回（老 _writeBackFlow 的做法）
  const stale = { id: ID, charId: 'x', role: 'bot', parentId: '', ts: 1, content: '第一版' };
  await db.msgs.add({ ...stale, storyAfter: 'stamp' });
  const afterStale = await db.msgs.get(ID);
  // 再模拟「读最新再改字段」（新做法）之后的样子
  await db.msgs.add({ id: ID, charId: 'x', role: 'bot', parentId: '', ts: 1, content: '第二版', vIdx: 1, variants: [{ text: '第一版' }, { text: '第二版' }] });
  const fresh = await db.msgs.get(ID);
  fresh.storyAfter = 'stamp2';
  await db.msgs.add(fresh);
  const afterFresh = await db.msgs.get(ID);
  return {
    beforeVariants: Array.isArray(before.variants) ? before.variants.length : 0,
    staleVariants: Array.isArray(afterStale.variants) ? afterStale.variants.length : 0,
    staleVIdx: afterStale.vIdx,
    freshVariants: Array.isArray(afterFresh.variants) ? afterFresh.variants.length : 0,
    freshVIdx: afterFresh.vIdx,
    freshStoryAfter: afterFresh.storyAfter,
  };
});
t('A1 前提：消息本来有两版', mech.beforeVariants === 2, String(mech.beforeVariants));
t('A2 机制：拿旧对象整条 put → 版本表被抹掉（这就是用户看到的现象）', mech.staleVariants === 0 && mech.staleVIdx === undefined, 'variants=' + mech.staleVariants + ' vIdx=' + mech.staleVIdx);
t('A3 反证：读最新再改字段 → 版本表保住，新字段也写进去了', mech.freshVariants === 2 && mech.freshVIdx === 1 && mech.freshStoryAfter === 'stamp2', 'variants=' + mech.freshVariants + ' vIdx=' + mech.freshVIdx);

// ══════════════════════════════════════════════════════════════
console.log('=== B. 实现：_writeBackFlow 已经不再 put 捕获时的对象 ===');
const src = readCode(WWW + '/js/app.js');
const wbStart = src.indexOf('const _writeBackFlow = async (advanced) => {');
const wbEnd = src.indexOf('if (_clockJumpThisTurn) {', wbStart);
t('B0 找得到 _writeBackFlow（找不到说明它被挪走了，下面的断言全部无意义）', wbStart > 0 && wbEnd > wbStart, 'at ' + wbStart);
const wb = (wbStart > 0 && wbEnd > wbStart) ? src.slice(wbStart, wbEnd) : '';
t('B1 它去库里读最新那份（msgs.get）', /msgs\.get\(m\.id\)/.test(wb));
t('B2 改的是【读回来的那个对象】，不是捕获时的 m', /cur\.storyAfter\s*=/.test(wb) && /rows\.push\(cur\)/.test(wb));
t('B3 写回去的是读回来的那份（msgs.add(r)），不是 msgs.add(m)', /msgs\.add\(r\)/.test(wb) && !/msgs\.add\(m\)/.test(wb));
t('B4 删掉的那条依然不复活（查不到就 continue）', /if \(!cur\) continue;/.test(wb));
// b 类（v0.5.9.35 · R56 §6）：旧断言说的是「一轮只记一份 dt，记在最后一条」——
// 用户 14:26 截图指认「没有 ⏱ 的那条就是这一轮的第一条」；从 0.5.9.35 起同轮每条都写同一个 dt。
// 为什么新行为更对：dt 是「这一轮推进了多少秒」的轮级事实，只挂最后一条会让第一条看起来像基准。
t('B5 同轮每条都写同一个 dt（0.5.9.35 起；旧断言：只记最后一条）', /if \(advanced > 0\) for \(const r of rows\) r\.dt = advanced/.test(wb));
t('B5b 每条都插 ⏱ 角标（旧：只给 lastMsg 插）', /for \(const m of _alive\)/.test(wb) && /insertAdjacentHTML\('beforeend', _chip\)/.test(wb));

// ══════════════════════════════════════════════════════════════
// ⚠️ C / D 两段【已经撤掉】：它们守的是 0.5.9.20 的「!cont 挡续写轮」和
//    「innerMiss 落盘」—— 而 0.5.9.21 把整个「缺星号那一层」的重写条件连根关掉了，
//    那两个东西都不存在了，断言留着就是假绿。
//    现在这一块由 e2e-v521.mjs 的 A 段接手（_needInner 零命中、innerMiss 已删）。
//    撤掉而不是改绿：条件没了还留一条「它是对的」的断言，只会误导后来的人。

console.log('=== E. Q3：设置页那个折叠头改名（真 DOM）===');
await page.evaluate(() => { const b = document.querySelector('#btn-settings'); if (b) b.click(); });
await sleep(500);
const foldText = await page.evaluate(() => {
  const el = document.querySelector('#clock-fold');
  if (!el) return null;
  const sp = el.querySelector('span');
  return { text: sp ? (sp.textContent || '').trim() : '', en: sp ? sp.getAttribute('data-i18n-en') : '' };
});
t('E1 有那个折叠头', !!foldText, JSON.stringify(foldText));
t('E2 中文叫「时间设置」', !!foldText && foldText.text === '时间设置', foldText && foldText.text);
t('E3 英文也跟着改了（Time settings）', !!foldText && foldText.en === 'Time settings', foldText && foldText.en);

t('全程没有 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

console.log('');
console.log('汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass + fail) + ' 条');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
