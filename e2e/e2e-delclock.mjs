import puppeteer from 'puppeteer-core';
import { seedChar } from './e2e-helper.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.png':'image/png' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p==='/') p='/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);} else {fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };
await page.goto('http://127.0.0.1:'+port+'/', { waitUntil:'networkidle0', timeout:40000 });
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil:'networkidle0' }); await sleep(700);
const cid = await seedChar(page, '测试角色', { greeting: '' });
// ⚠️ 必须先把「时间跟现实走」关掉：现实模式下 del 分支本来就不回退（3900 行那句 !isRealClock()）。
//    默认值 clockMode=true，不关的话这条测试测的是另一件事。
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const tx = db.transaction('kv','readwrite');
  const st = tx.objectStore('kv');
  const g = await new Promise(r => { const q = st.get('settings'); q.onsuccess = () => r(q.result); });
  const val = Object.assign({}, (g && g.v) || {});
  val.clockMode = false;
  st.put({ k:'settings', v: val });
  await new Promise(r => tx.oncomplete = r);
  db.close();
});
const mkStory = (d, h) => ({ day:d, phase:'morning', season:'spring', weather:'clear', hour:h, minute:0 });
await page.evaluate(async ({cid}) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const tx = db.transaction(['messages','kv'], 'readwrite');
  const ms = tx.objectStore('messages'), kvs = tx.objectStore('kv');
  const base = Date.now() - 20000;
  ms.put({ id:'m-a', charId: cid, role:'assistant', content:'第一条消息', story:{day:5,phase:'evening',season:'spring',weather:'clear',hour:21,minute:0}, ts: base, parentId: null });
  ms.put({ id:'m-b', charId: cid, role:'assistant', content:'第二条消息', story:{day:6,phase:'morning',season:'spring',weather:'clear',hour:9,minute:0}, storyAfter:{day:7,phase:'morning',season:'spring',weather:'clear',hour:9,minute:5}, ts: base + 1000, parentId:'m-a' });
  kvs.put({ k:'clock:'+cid, v:{day:7,phase:'morning',season:'spring',weather:'clear',hour:9,minute:5,locked:false} });
  kvs.put({ k:'lastCharId', v: cid });
  await new Promise(r => tx.oncomplete = r);
  db.close();
}, {cid});
await page.reload({ waitUntil:'domcontentloaded', timeout:60000 });
await page.waitForFunction(() => document.querySelectorAll('#messages .msg').length >= 2, { timeout: 40000 }).catch(()=>{});
await sleep(900);
const readDay = () => page.evaluate(async (cid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const v = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('clock:'+cid); q.onsuccess = () => r(q.result); });
  db.close();
  return v && v.v ? v.v.day : null;
}, cid);
const d0 = await readDay();
t('前置：当前剧情时间是第 7 天（推进后的值）', d0 === 7, 'day=' + d0);
const clockTxt = await page.evaluate(() => (document.getElementById('chat-clock')||{}).textContent || '');
console.log('   时间条显示: ' + clockTxt.trim());
t('两条消息都在屏上', (await page.$$('#messages .msg')).length >= 2);
// 长按第二条 → 更多 → 删除
const idx = await page.evaluate(() => [...document.querySelectorAll('#messages .msg')].findIndex(el => el.dataset.id === 'm-b'));
t('找到了第二条消息', idx >= 0, 'idx=' + idx);
await page.evaluate((i) => {
  const el = document.querySelectorAll('#messages .msg')[i];
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const mk = (ty) => new MouseEvent(ty, { bubbles:true, cancelable:true, clientX: Math.round(r.x+r.width/2), clientY: Math.round(r.y+r.height/2) });
  el.dispatchEvent(mk('pointerdown')); el.dispatchEvent(mk('contextmenu'));
}, idx);
await sleep(700);
await page.evaluate(() => { const b=document.querySelector('.msg-menu [data-more]'); if(b) b.click(); });
await sleep(250);
const hasDel = await page.$('.msg-menu [data-k="del"]');
t('菜单里有「删除这条」', !!hasDel);
if (hasDel) { await page.click('.msg-menu [data-k="del"]'); await sleep(1600); }
const d1 = await readDay();
// 被删那条的 story 是【第 6 天】（这一轮开始时）。删掉它 = 退回到第 6 天。
// 若回归（story 被回写成推进后的第 7 天），这里会读到 7，删了等于没退。
t('删掉之后时间退回被删那条【开始时】的 6', d1 === 6, 'day=' + d1);
const left = await page.evaluate(() => [...document.querySelectorAll('#messages .msg')].map(e => e.dataset.id));
t('那条消息从屏幕上消失了', !left.includes('m-b'), JSON.stringify(left));
t('没有 JS 异常', errs.length === 0, errs.slice(0,3).join(' | '));

// ⚠️ 上面那几条【抓不到 0.5.9.9 那个 bug】：消息是直接塞进库的，根本没走「回写」那段代码。
//    回写只在真实生成之后发生，回归里跑不了（要花一次 API 请求）。
//    所以真正守得住这个 bug 的是下面这条【源码断言】—— 回写必须写 storyAfter。
//    （负向验证过：把 m.storyAfter = stamp 改成 m.story = stamp，这条当场红。）
const src = fs.readFileSync(WWW + '/js/app.js', 'utf8');
// ⚠️ 断言更新（v0.5.9.20，Q2）：不再绑变量名 m。
//    旧断言写死 'm.storyAfter = stamp'，而 Q2 的修法把回写改成「先从库里读最新那份，
//    再改它的字段」—— 改的是读回来的 cur，因为拿捕获时的旧对象整条 put 会抹掉版本表。
//    守的东西一个字没变（写 storyAfter、不写 story），所以改成按字段匹配、不绑变量名。
//    负向验证：把 .storyAfter = stamp 改成 .story = stamp，这条当场红。
t('回写写的是 storyAfter，不是 story（写回 story 会让删消息不回退）',
  /\.storyAfter\s*=\s*stamp/.test(src) && !/\.story\s*=\s*stamp/.test(src));
// 回写是延迟 1.2 秒 + 一次请求之后才跑的，这期间用户可能已经把消息删了。
// 不先查就 put，会把已删的消息写回库（消息复活）并推走时间。
// ⚠️ 同上：'if (!_alive.length) return;' 在 0.5.9.20 变成了 'if (!rows.length) return;'
//    （_alive 现在等于从库里读回来的 rows）。守的是「查不到就跳过」这个行为，
//    所以改钉那条 continue：if (!cur) continue;
t('回写前会确认消息还在库里（否则删掉的消息会被写回去）',
  src.includes('await msgs.get(m.id)') && /if \(!cur\) continue;/.test(src));
// 0.5.9.14：跨天那一轮不走 beat 推进，但【必须】仍然回写。
// 老路跳天只调 renderClock() 刷时间条、不碰气泡；新路要是被直接 return 掉，
// 时间条会显示「第 3 天 19:00」而气泡还写「第 2 天 17:33」—— 就是 0.5.9.8 那个 bug 的翻版。
t('跳天那一轮也会回写气泡（不能直接 return 掉）',
  src.includes('if (_clockJumpThisTurn)') && src.includes('_writeBackFlow(0)'));
// 跨天标志必须声明在 send() 顶层。写进第一个 try 里的话，第二个 try 里就是
// 「Cannot find name」—— CI 只认语法错，静态检查照样绿，运行时才炸。
// （函数体顶层是 2 空格缩进，try 里面是 4 空格，靠这个区分。）
t('跨天标志声明在 send() 顶层，没写进 try 里',
  src.includes('\n  let _clockJumpThisTurn = false;'));
// 而且它必须是 send() 的【局部】变量。函数里的 let 每次调用都重新求值成 false；
// 一旦有人把它挪到模块顶层，就是「跳过一次天之后，此后每一轮都不再推进」——
// 而且不报错、不报红，只有用户用得久了才发现小步推进没了。
const sendAt = src.indexOf('async function send(opts) {');
const declAt = src.indexOf('\n  let _clockJumpThisTurn = false;');
const nextFnAt = src.indexOf('\nasync function ', sendAt + 10);
t('跨天标志在 send() 函数体内声明（每次发送都会重置成 false）',
  sendAt > 0 && declAt > sendAt && (nextFnAt < 0 || declAt < nextFnAt),
  'send@' + sendAt + ' decl@' + declAt + ' nextFn@' + nextFnAt);
console.log('');
console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);