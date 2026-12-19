// e2e-posecard.mjs — 状态卡片（0.5.8.10）端到端回归
//
// 这一版治的是「细节丢」：眼镜摘下放桌上 → 五轮之后只剩「摘下」；
// 咲夜把换洗的衣物放在门口 → 十五轮之后她还在为「没干净衣服」发愁。
// 实证：那段 119 轮里，信息一直在上下文里（28,803 token / 80,000 预算，一条没被裁），
// 她自己甚至写过「门外的走廊有了响动…是布料叠起来搁下的声音」，十五轮后还是没接上。
// 所以这不是「记不住」，是「没连上」—— 要的是每轮都在、槽位固定的一行。
//
// 本套件盯的是它最容易坏、且坏了【不报错】的地方：
//   1) 归一化：模型不照格式写（半角竖线 / 乱序 / 带前言 / 跨行）时还能不能收成五槽
//      —— 收不了就该返回空串（这一轮不注入），绝不能把半句塞进提示词
//   2) 它【不挂 liveV2】—— 「角色怎么想」关着的时候正是它最该在的时候
//   3) 唯一写 'pose:<charId>' 的是它，判断层不写（两边都写 = 互相覆盖，每覆盖一次就缩一次）
//   4) 失败要【看得见】（「这一轮没记成」），否则用户会把"请求超时"读成"她又忘了"
//   5) 失败【不覆盖】旧值（旧值下一轮还能当继承源），但注入侧也【不拿旧值顶】
//   6) 上一轮那行要进输入（继承源）—— 不给的话它每轮从历史重猜，跨轮就断了
import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
import { readCode } from './e2e-src.mjs';
import { normalizePose, poseAsk, POSE_LABEL, POSE_SEP, POSE_MAX_LEN } from '../www/js/posecard.js';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p==='/') p='/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
page.on('dialog', async d => { await d.accept(); });
// ⚠️ 调试开关：SLOW=1 把 CPU 降速，模拟 CI 的 windows-latest。
//   这套在 CI 里连红两次、本地怎么跑都是 77/77 —— 以后遇到「本地绿、CI 红」，
//   先 SLOW=1 跑一遍，能复现就在本地调，别靠推一版等二十分钟。
if (process.env.SLOW) {
  const rate = Number(process.env.SLOW) > 1 ? Number(process.env.SLOW) : 6;
  await page.emulateCPUThrottling(rate).catch(() => { /* 老版本 puppeteer 没这个方法就算了 */ });
  console.log('   [SLOW] CPU 降速 x' + rate);
}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };

// 卡片那趟的识别标记：poseAsk 的指令里独有的一句。
// ⚠️ 不能用 stream 区分 —— 判断层、独白也是非流式；而正文是流式。
const POSE_MARK = '只记一样东西';
const NL = String.fromCharCode(10);
const POSE_REPLY = [
  '在哪：地下室这间屋，床沿｜姿势：坐着，腿搭在床边｜手里：空着',
  '｜身上：一件皱了的纯白睡裙，袜子剩一只｜身边：门口台阶上搁着咲夜送来的两叠换洗衣裳'
].join(NL);

let poseReqs = 0, mainReqs = 0;
let lastPoseIn = '', lastMainSys = '';
let poseMode = 'ok';          // 'ok' | 'junk'（用来测失败态）
let poseReply = POSE_REPLY;   // 可换（重算时用 ALT_REPLY）
const mainStack = [];         // 只记流式正文请求（判断是不是把 poseAfter 注入进去了）
await page.setRequestInterception(true);
page.on('request', req => {
  const u = req.url();
  if (u.includes('deepseek') || u.includes('/chat/completions')) {
    if (req.method()==='OPTIONS') { req.respond({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}}); return; }
    let b = {};
    try { b = JSON.parse(req.postData()||'{}'); } catch { b = {}; }
    const joined = (b.messages||[]).map(m=>m.content||'').join(NL);
    if (joined.includes(POSE_MARK)) {
      poseReqs++; lastPoseIn = joined;
      const body = poseMode === 'junk' ? '好的，我记一下。' : poseReply;
      req.respond({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',
        body:JSON.stringify({choices:[{message:{content:body}}]})}); return;
    }
    mainReqs++; lastMainSys = joined;
    if (b.stream) mainStack.push(joined);
    if (b.stream) {
      const pl='data: '+JSON.stringify({choices:[{delta:{content:'好。'}}]})+NL+NL+'data: [DONE]'+NL+NL;
      req.respond({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'text/event-stream',body:pl}); return;
    }
    req.respond({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({choices:[{message:{content:'{}'}}]})}); return;
  }
  req.continue();
});

const putDB = (store, rec) => page.evaluate(async (s, r2) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => o.onsuccess = () => r(o.result));
  await new Promise(r => { const tx = db.transaction(s,'readwrite'); tx.objectStore(s).put(r2); tx.oncomplete = r; });
  db.close();
}, store, rec);
const getDB = (store, key) => page.evaluate(async (s, k) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => o.onsuccess = () => r(o.result));
  const v = await new Promise(r => { const q = db.transaction(s).objectStore(s).get(k); q.onsuccess = () => r(q.result); });
  db.close(); return v || null;
}, store, key);
const allMsgs = () => page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => o.onsuccess = () => r(o.result));
  const v = await new Promise(r => { const q = db.transaction('messages').objectStore('messages').getAll(); q.onsuccess = () => r(q.result||[]); });
  db.close(); return v;
});
// 等【条件】，不等时间。CI 的 windows-latest 比本地慢好几倍，
// 第一版这里全是固定 sleep —— 本地 77/77、CI 直接红（e2e-posecard 退出码 1），
// 查了半小时没有日志可看（job 日志要 admin 权限）。以后新套件别写死 sleep。
const waitFor = (fn, ms = 15000, ...args) => page.waitForFunction(fn, { timeout: ms }, ...args).catch(() => null);
const msgCount = () => page.evaluate(() => document.querySelectorAll('#messages .msg').length);
const gotoChar = async (name) => {
  await waitFor(() => !!document.querySelector('#char-list .char-card'));
  // ⚠️ 找不到角色就直接抛，不要 if (c) 静默跳过 —— 静默跳过之后所有断言都会红，
  //    但红在别处，看起来像"功能坏了"。
  const ok = await page.evaluate((n) => {
    const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.textContent.includes(n));
    if (!c) return false;
    c.click(); return true;
  }, name);
  if (!ok) throw new Error('找不到角色卡：' + name);
  await waitFor(() => { const v = document.getElementById('view-chat'); return v && v.classList.contains('active'); });
  await waitFor(() => !!document.getElementById('input'));
  await sleep(250);
};
const typeText = (s) => page.evaluate((x) => { const i=document.getElementById('input'); i.value=x; i.dispatchEvent(new Event('input',{bubbles:true})); }, s);
// 长按她的那条回复 → 更多… →「这一轮用了什么」→ 读出弹窗文本 → 关掉。
//
// ⚠️ 三条都是踩出来的（CI 上连红三版才定位到）：
//   ① 必须点【assistant 那条】，不能拿 els[els.length-1]。CI 里最后一条不一定是她的。
//   ② 菜单项是异步渲染的，点 [data-more] 之前要等它出现。
//   ③ 每一步找不到就【抛】，不要 if (b) b.click() 静默跳过 ——
//      静默跳过的后果是弹窗根本没开，然后四条断言一起红，看起来像检查器坏了。
// ⚠️ 从后往前试每一条 assistant 气泡，而不是"只点最后一条"。
//    CI #121 的 annotation 给出的是：Error: 长按菜单里没有「这一轮用了什么」——
//    说明气泡找到了、菜单也开了、[data-more] 也点了，就是展开后没有那一项。
//    原因：turnInj 只挂在【这一轮第一条 assistant 消息】上。回复一旦被分成两段，
//    最后那一条就没有 inj，菜单里自然没有「这一轮用了什么」。
//    本地回复是一段（"好。"），CI 那边分段了 —— 所以本地永远绿。
const openInjPanel = async (keep = false) => {
  const total = await page.evaluate(() => [...document.querySelectorAll('#messages .msg')].filter(x => x.classList.contains('ai')).length);
  if (!total) throw new Error('消息列表里没有 assistant 气泡');
  const tries = [];
  for (let idx = total - 1; idx >= 0; idx--) {
    await page.evaluate((i) => {
      const list = [...document.querySelectorAll('#messages .msg')].filter(x => x.classList.contains('ai'));
      list[i].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    }, idx);
    await waitFor(() => !!document.querySelector('.msg-menu'));
    const more = await page.evaluate(() => {
      const m = document.querySelector('.msg-menu [data-more]');
      if (!m) return false;
      m.click(); return true;
    });
    // 失败时把【菜单里到底有哪些按钮】记下来。
    // CI #122 的 annotation 只说了"2 条都没有该项"，但没说菜单里有什么 ——
    // 再猜一轮就是第四个二十分钟了。
    const btnTexts = async () => page.evaluate(() =>
      [...document.querySelectorAll('.msg-menu button')].map(x => (x.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 14)).filter(Boolean));
    if (!more) {
      tries.push(idx + ':无更多[' + (await btnTexts()).join('|') + ']');
      await page.evaluate(() => document.body.click()); await sleep(150); continue;
    }
    await waitFor(() => [...document.querySelectorAll('.msg-menu button')].some(x => x.textContent.indexOf('这一轮用了什么') >= 0));
    const clicked = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.indexOf('这一轮用了什么') >= 0);
      if (!b) return false;
      b.click(); return true;
    });
    if (!clicked) {
      tries.push(idx + ':' + (await btnTexts()).join('|'));
      await page.evaluate(() => document.body.click()); await sleep(200); continue;
    }
    await waitFor(() => { const m = document.getElementById('modal'); return m && !m.classList.contains('hidden'); });
    await sleep(300);
    const txt = await page.evaluate(() => { const b = document.getElementById('modal-text'); return b ? b.textContent : ''; });
    if (!keep) { await page.evaluate(() => { const b = document.getElementById('modal-ok'); if (b) b.click(); }); await sleep(250); }
    return txt;
  }
  throw new Error('所有 assistant 气泡都没有「这一轮用了什么」（共 ' + total + ' 条；' + tries.join(',') + '）');
};
// 发一句 + 等这一轮真的结束。
// 判据不是"转圈圈停了"（CI 上它可能在两次请求的间隙里短暂不转），
// 而是【消息数多出两条】（他的 + 她的）且按钮不再处于停止态。
const sendOne = async (txt) => {
  const n0 = await msgCount();
  await typeText(txt);
  await sleep(150);
  // 上一轮还没结束就点，send() 会把这次点击原样吞掉（app.js:8053 弹一句
  // 「她还在打字，等她说完再发下一条」就 return），下面的循环便空转 45 秒后
  // 静默走完 —— 后面的断言全变成「消息数没涨」，说不清是没发出去还是没等到。
  // #btn-send 的 hidden 类与 busy 同步（app.js:8073 上锁 / 8314 解锁），
  // 不 hidden 就是可发。这条和 e2e-arc.mjs 的 say() 是同一个修法。
  for (let i = 0; i < 80; i++) {
    const hidden = await page.$eval('#btn-send', el => el.classList.contains('hidden')).catch(() => null);
    if (hidden === false) break;
    await sleep(100);
  }
  await page.evaluate(() => document.getElementById('btn-send').click());
  let landed = false, stillBusy = false;
  for (let i = 0; i < 150; i++) {
    await sleep(300);
    const n = await msgCount();
    stillBusy = await page.$eval('#btn-stop', e => !e.classList.contains('hidden')).catch(() => false);
    if (n >= n0 + 2 && !stillBusy) { landed = true; break; }
  }
  // 只在失败时调 t()：成功路径项数不变（和 e2e-arc.mjs 的约定一致）。
  // ⚠️ 这里的判据是【时序性】的（n0+2 且 busy 已清），不像 say() 的 hits 计数那样
  //    只有「记了/没记」两个值 —— landed=false 有多种完全不同的来路，必须分开报，
  //    否则现场长得一模一样，会把人一股脑带到「点击被吞」这个方向去。
  //    ⚠️ 四条分支的验证程度【不一样】，别一概而论（不然下次会把验过的重验一遍）：
  //      d === 0  机制验过：e2e-arc 的 1.5 秒探针跑出来的正是「点击被 busy 吞掉」，
  //               即 hits 1→1 + sendHidden=true + toast「她还在打字」。文字没单独跑，
  //               但它是同一现象的复述。
  //      d === 1  真盲区：半落库/半渲染这类故障，arc 和 posecard 都没撞见过。
  //      d >= 2   验过：把判据临时改成 n0+99 逼出 landed=false，4 个 sendOne 都打对了。
  //      d < 0    没验过。
  if (!landed) {
    const n = await msgCount();
    const d = n - n0;
    const why = d === 0 ? '一条都没涨 → 真没发出去（点击多半被 busy 吞了，看 toast 有没有「她还在打字」）'
      // ⚠️ 这里不能挂一句无条件的「不是点击被吞」：n0 取在 typeText 之前，那 1 条
      //    有可能根本是上一轮迟到的 —— 那种情况下 d 本该是 0 被顶成 1，这次点击
      //    大概率就是被吞了。两个子情况必须分开写，别让否定句覆盖掉后一种。
      : d === 1 ? '只涨了 1 条 → 若是这次发的，则少一条落库/渲染；若是上一轮迟到的，则看不出发送是否发生'
      : d >= 2 ? '两条都涨了 → 发出去也落库了，判据卡在 stop 状态或轮询时机上'
      // 同理不写「不是发送问题」：列表被重绘/清空过只是最可能的解释，这一支根本没验过，
      // 断言成否定的会把「其实发出去又被清掉」这种可能一并排除。
      : '消息数反而少了 ' + (-d) + ' 条 → 列表被重绘或清空过，这次有没有发出去看不出来';
    const sm = await page.evaluate(() => ({
      sendHidden: document.getElementById('btn-send').classList.contains('hidden'),
      toast: ((document.getElementById('toast') || {}).textContent || '').trim(),
    })).catch(() => null);
    t('sendOne 把这一轮真的送出去并等到了', false,
      '消息数 ' + n0 + '→' + n + '（期望 +2）：' + why +
      '；stop 还亮着=' + stillBusy +
      '，sendHidden=' + (sm ? sm.sendHidden : '读不到') +
      '，toast=' + (sm && sm.toast ? '「' + sm.toast + '」' : '（空）'));
  }
  await sleep(700);
};

// —— v0.5.9.34 状态 v2 的测试小工具 ——
const pHash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
const waitUntil = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(150); } return false; };
const waitPoseOf = async (id) => { const t0 = Date.now(); while (Date.now() - t0 < 15000) { const mm = (await allMsgs()).find(x => x.id === id); if (mm && (mm.poseAfter || mm.poseFail)) return mm; await sleep(120); } return null; };
const openInjById = async (id, keep = false) => {
  await page.evaluate((mid) => {
    const el = document.querySelector('#messages .msg[data-id="' + CSS.escape(mid) + '"]');
    if (!el) throw new Error('没找到气泡 ' + mid);
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  }, id);
  await waitFor(() => !!document.querySelector('.msg-menu'));
  const more = await page.evaluate(() => { const b = document.querySelector('.msg-menu [data-more]'); if (!b) return false; b.click(); return true; });
  if (!more) throw new Error('菜单里没有更多');
  await waitFor(() => [...document.querySelectorAll('.msg-menu button')].some(x => x.textContent.includes('这一轮用了什么')));
  await page.evaluate(() => { const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes('这一轮用了什么')); if (b) b.click(); });
  await waitFor(() => { const m = document.getElementById('modal'); return m && !m.classList.contains('hidden'); });
  await sleep(250);
  const txt = await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || '');
  if (!keep) { await page.evaluate(() => document.getElementById('modal-ok').click()); await sleep(200); }
  return txt;
};

await page.goto('http://127.0.0.1:'+port+'/index.html', { waitUntil:'networkidle0' });
await sleep(900);

console.log('=== 1. 模块本身：参数、护栏、出口（源码契约）===');
{
  const pc = readCode(WWW + '/js/posecard.js');
  t('posecard.js 导出 runPose / normalizePose / poseAsk',
    pc.includes('export async function runPose') && pc.includes('export function normalizePose') && pc.includes('export function poseAsk'));
  t('输出上限 260（五槽约 100 字，留余量）', pc.includes('const POSE_MAX_TOKENS = 260'));
  t('关思考用 noThink，不是 reasoningEffort', pc.includes('noThink: true') && !pc.includes('reasoningEffort'));
  t('低温 0.2：这一趟是抄写，不是发挥', pc.includes('temperature: 0.2'));
  t('超时 6000：和正文并行，绝不能拖慢正文', pc.includes('timeoutMs: 6000'));
  t('读 8 条历史（和判断层/独白同一个数）', pc.includes('const POSE_N = 8'));
  t('提示词要求「身边」那一项写清是谁的、搁在哪儿',
    pc.includes('「身边」这一项最容易漏') && pc.includes('写清是谁的、搁在哪儿'));
  t('提示词禁止写情绪/打算/台词（只记画面）', pc.includes('不写情绪、不写打算、不写台词'));
  // b 类（v0.5.9.35 · R56 §1）：旧断言是「明确写了变了才改」——用户反馈状态太粘，
  // 这一版 ASK 松一格：本轮文字里出现动作/变化就直接改。新行为更对。
  t('保险丝（松一格后）：本轮文字里出现动作 / 变化就直接改，没提的照抄',
    pc.includes('这轮文字里出现了动作 / 变化') && pc.includes('这一槽变了就直接改') && pc.includes('【没提】这一槽，就照抄'));
  t('保险丝：上一轮有、这一轮没提到的要留着', pc.includes('留着，不要删'));
  t('至少两槽才算记成（一槽 = 返回空串）', pc.includes('if (filled < 2) return'));
  t('超长时整槽丢掉，不砍半句', pc.includes('if (out.length && len + add > maxLen) continue;'));
  t('槽内超长按标点收尾（cutSlot）', pc.includes('function cutSlot'));
  t('上一轮那行进输入（继承源）', pc.includes('（上一轮记下的：') && pc.includes('这是第一次记'));
}

console.log('');
console.log('=== 2. 归一化：模型不照格式写也得收得住（直接跑函数）===');
{
  // 第 1 节那个 pc 是块作用域里的，这一节要用得重新读（别改成共享全局，免得串味）。
  const pc = readCode(WWW + '/js/posecard.js');
  const std = '在哪：地下室这间屋，床沿｜姿势：坐着，腿搭在床边｜手里：空着｜身上：一件皱了的纯白睡裙，袜子剩一只｜身边：门口台阶上搁着咲夜送来的两叠换洗衣裳';
  const r1 = normalizePose(std);
  const seg1 = r1.split(POSE_SEP);
  t('标准五槽：五个标签齐全、顺序不变',
    seg1.length === 5 && POSE_LABEL.every((lb, i) => seg1[i].startsWith(lb + '：')), r1);
  t('标准五槽：长度在 100 以内', r1.length <= POSE_MAX_LEN, r1.length);

  const r2 = normalizePose('在哪:床沿 | 姿势:坐着 | 手里:空着 | 身上:睡裙 | 身边:门口两叠衣裳');
  t('半角竖线 + 半角冒号也认', r2.startsWith('在哪：床沿') && r2.includes('身边：门口两叠衣裳'), r2);

  const r3 = normalizePose('床沿｜坐着｜空着｜白睡裙｜门口两叠衣裳');
  t('完全没标签时按顺序落座', r3 === '在哪：床沿｜姿势：坐着｜手里：空着｜身上：白睡裙｜身边：门口两叠衣裳', r3);

  const r4 = normalizePose('好的，我记一下：' + NL + '在哪：床沿｜姿势：坐着｜手里：空着｜身上：睡裙｜身边：门口两叠衣裳');
  t('有开场白也不吃进第一个槽', r4.startsWith('在哪：床沿'), r4);

  const r5 = normalizePose('去哪：床沿｜姿态：坐着｜手上：空着｜穿着：睡裙｜旁边：门口两叠衣裳');
  t('模型的同义标签能归位（去哪/姿态/手上/穿着/旁边）',
    r5 === '在哪：床沿｜姿势：坐着｜手里：空着｜身上：睡裙｜身边：门口两叠衣裳', r5);

  const r6 = normalizePose('身边：门口两叠衣裳｜在哪：床沿｜身上：睡裙｜姿势：坐着｜手里：空着');
  t('标签乱序也能排回标准顺序', r6 === '在哪：床沿｜姿势：坐着｜手里：空着｜身上：睡裙｜身边：门口两叠衣裳', r6);

  const r7 = normalizePose('在哪：床沿｜姿势：坐着' + NL + '手里：空着｜身上：睡裙｜身边：门口两叠衣裳');
  t('跨行输出能拼起来', r7.split(POSE_SEP).length === 5, r7);

  t('只有一槽 → 空串（这一轮不注入，而不是塞半句）', normalizePose('在哪：床沿') === '');
  t('全是废话 → 空串', normalizePose('好的，我知道了。') === '');
  t('空输入 → 空串', normalizePose('') === '');

  const r11 = normalizePose('在哪：地下室这间屋的床沿边上｜姿势：坐着，两条腿都搭在床沿外头｜手里：空着没拿东西｜身上：一件皱了的纯白睡裙｜身边：门口台阶上搁着咲夜送来的两叠换洗衣裳，一叠她的，一叠是他的');
  t('超长时槽内按标点收尾，不切在字中间',
    r11.includes('身边：') && !/[，、；]$/.test(r11) && r11.length <= POSE_MAX_LEN, r11);

  const ask = poseAsk({ prev: '在哪：沙发｜姿势：坐着' });
  t('指令里带着上一轮那行（继承源）', ask.includes('在哪：沙发｜姿势：坐着'));
  t('没有上一轮时明说「第一次记」', poseAsk({}).includes('这是第一次记'));
  // ⚠️ v0.5.8.10 修：第一版把指令拼成一条 user 消息，等于把「只回一行五个槽」
  //    当成对话里的下一句，模型可能顺着接话。现在它必须是 system。
  // v0.5.9.35（R56 §4b）：poseAsk 多了 who（群聊按成员）→ 这一行跟着改签名。
  t('指令单独一条 system，不是塞在 user 里',
    pc.includes("msgs.push({ role: 'system', content: poseAsk({ prev, who }) })")
    && !pc.includes("msgs.push({ role: 'user', content: poseAsk("));
  t('R56：who 写进指令（群聊按成员）；单聊不传 who → 原话不变',
    pc.includes("who ? ASK.replace('只回一行 —— 记下【她这一刻】是什么样子。'") || pc.includes('只记这一个人'));
  t('他这一轮的话仍然是独立的 user 消息',
    pc.includes("if (ut) msgs.push({ role: 'user', content: ut });"));
}

console.log('');
console.log('=== 3. v0.5.9.34 状态 v2 源码契约 ===');
{
  const app = readCode(WWW + '/js/app.js');
  t('import 了 runPose 与 normalizePose', app.includes("import { runPose, normalizePose } from './posecard.js'"));
  t('v2 链校验：poseChainOf / poseAfterOf / poseHash 在',
    app.includes('function poseChainOf(path, memberId)') && app.includes('function poseAfterOf(m, memberId)') && app.includes('function poseHash(s)'));
  t('R56：群聊 By 表四件套在（poseAfterBy / posePrevBy / poseEditedBy / poseFailBy）',
    ['poseAfterBy', 'posePrevBy', 'poseEditedBy', 'poseFailBy'].every(x => app.includes(x)));
  t('一条有效 = 源指纹对 && (posePrev 为空 或 == 上一个有效 poseAfter 的 hash)',
    app.includes('rec.hash === poseHash(src)') && app.includes("rec.prev === '' || rec.prev === poseHash(lastValidText)"));
  t('★ 注入只认最后一条 assistant 的 poseAfter（链校验通过才算）',
    app.includes("const _injectPose = (poseOn && _lastAiPoseSt && _lastAiPoseSt.valid) ? _lastAiPoseSt.rec.text : ''"));
  t('★ 旧 pose:<charId> kv 退休：app.js 里没有这个字面量的读/写', !app.includes("'pose:'"));
  t('★ 不用 psyDir.now 兜底了（v2 没有 poseAfter 就空）', !app.includes('psyDir.now'));
  t('★ 回复成功后 fire-and-forget 调 postPoseAfter(myCharId, added)', app.includes('postPoseAfter(myCharId, added)'));
  t('post-state 用 userText 空串（不重复 append 他这一轮的话）', app.includes("userText: '',"));
  t('post-state 自己 new AbortController（不复用 abortCtl.signal）', app.includes('const ctl = new AbortController();'));
  t('字段：poseAfterFrom / poseAfterHash / posePrev / poseEdited / poseFail 都在',
    ['poseAfterFrom', 'poseAfterHash', 'posePrev', 'poseEdited', 'poseFail'].every(x => app.includes(x)));
  t('换版本按正文 hash 找 slot（poseWriteSlot），不认 vIdx', app.includes('poseWriteSlot(m, contentHash)'));
  t('面板有两格 + 改 / 重算 入口（data-pose-act）',
    app.includes('data-pose-act="edit"') && app.includes('data-pose-act="recalc"') && app.includes('这条回复之后'));
}

console.log('');
console.log('=== 4. 第一轮：不注入；回复后 post-state 写 poseAfter ===');
await putDB('characters', { id:'c-pose', name:'状态测试', avatar:null, greeting:'（她抬眼看你）',
  persona:'你是一个测试角色，说话简短。', createdAt:Date.now(),
  longMemory:false, splitMessages:false });
{
  const st = await getDB('kv', 'settings') || { k:'settings', v:{} };
  st.v = st.v || {};
  st.v.apiKey = 'sk-test';
  st.v.baseUrl = 'https://api.deepseek.com';
  st.v.liveV2 = false;      // 状态 v2 不挂 liveV2
  st.v.poseCard = true;
  await putDB('kv', st);
}
await page.reload({ waitUntil:'networkidle0' }); await sleep(1200);
await gotoChar('状态测试');

poseReqs = 0; mainReqs = 0; mainStack.length = 0; lastPoseIn = ''; lastMainSys = '';
await sendOne('咲夜把换洗的衣物放在门口外面，没有进去过。');
const ai1 = (await allMsgs()).filter(m => m.charId === 'c-pose' && m.role === 'assistant' && m.inj).pop();
const m1 = ai1 ? await waitPoseOf(ai1.id) : null;
{
  t('★ liveV2 关着：回复后照样跑 post-state（1 次）', poseReqs === 1, poseReqs);
  t('★ 第一轮没有上一份 poseAfter → prompt 里没有「你这会儿的样子」',
    mainStack.length > 0 && !mainStack[mainStack.length-1].includes('# 你这会儿的样子'), String(mainStack.length));
  t('★ 回复后 poseAfter 落到这条 assistant 上', !!(m1 && m1.poseAfter), m1 && String(m1.poseAfter).slice(0,60));
  t('poseAfter 是五槽，含「身边」', !!(m1 && m1.poseAfter.includes('身边：')), m1 && m1.poseAfter);
  t('poseAfterFrom = 本轮 added 的 id（就是这条）',
    !!(m1 && Array.isArray(m1.poseAfterFrom) && m1.poseAfterFrom.length === 1 && m1.poseAfterFrom[0] === ai1.id), JSON.stringify(m1 && m1.poseAfterFrom));
  t('poseAfterHash = 正文的 poseHash', !!(m1 && m1.poseAfterHash === pHash(ai1.content)), m1 && m1.poseAfterHash);
  t('第一份没有 prev → posePrev = 空串', !!(m1 && m1.posePrev === ''), m1 && m1.posePrev);
  t('不是手改、没失败', !!(m1 && m1.poseEdited === false && m1.poseFail === false));
  t('第一轮 inj.pose 空 / poseSrc 空（不拿旧值顶）', ai1.inj && ai1.inj.pose === '' && ai1.inj.poseSrc === '', ai1 && JSON.stringify({p: ai1.inj && ai1.inj.pose, s: ai1.inj && ai1.inj.poseSrc}));
  t('post-state 的输入里带着他这一轮的话', lastPoseIn.includes('咲夜把换洗的衣物放在门口外面'));
}
{
  const p1 = await openInjPanel(true);
  t('检查器两格：「本轮注入」「这条回复之后」', p1.includes('本轮注入') && p1.includes('这条回复之后'), p1.slice(0,200));
  t('「这条回复之后」显示 post-state 五槽', p1.includes('身边：'));
  const acts = await page.evaluate(() => [...document.querySelectorAll('#modal-text [data-pose-act]')].map(b => b.getAttribute('data-pose-act')));
  t('有【改】【重算】两个按钮', acts.includes('edit') && acts.includes('recalc'), JSON.stringify(acts));
  await page.evaluate(() => document.getElementById('modal-ok').click());
  await sleep(250);
}

console.log('');
console.log('=== 5. 第二轮：上一条 poseAfter 进了正文 prompt，并接着 prev ===');
poseReqs = 0; mainStack.length = 0; lastPoseIn = '';
await sendOne('还没睡醒，她已经醒了。');
const ai2 = (await allMsgs()).filter(m => m.charId === 'c-pose' && m.role === 'assistant' && m.inj).pop();
const m2 = ai2 ? await waitPoseOf(ai2.id) : null;
{
  const lastMain2 = mainStack[mainStack.length-1] || '';
  t('★ 第二轮 prompt 带上了上一条 poseAfter（# 你这会儿的样子）',
    lastMain2.includes('# 你这会儿的样子') && lastMain2.includes('身边：'));
  t('★ 第二轮 inj.pose === 上一条的 poseAfter', ai2.inj.pose === m1.poseAfter, (ai2.inj.pose || '').slice(0,50));
  t('inj.poseSrc === after', ai2.inj.poseSrc === 'after', ai2.inj.poseSrc);
  t('post-state 的输入带「上一轮记下的」+ 上一份文本',
    lastPoseIn.includes('上一轮记下的') && lastPoseIn.includes(m1.poseAfter));
  t('★ posePrev = 上一份 poseAfter 的 poseHash', !!(m2 && m2.posePrev === pHash(m1.poseAfter)), m2 && m2.posePrev);
  t('第二条 post 的 poseAfterFrom 是本条 id', !!(m2 && m2.poseAfterFrom && m2.poseAfterFrom[0] === ai2.id));
  t('第二条的 poseAfterHash = 本条正文 poseHash', !!(m2 && m2.poseAfterHash === pHash(ai2.content)));
}

console.log('');
console.log('=== 6. post-state 失败：poseFail 落消息；下一轮没有「角色此刻」 ===');
poseMode = 'junk'; poseReqs = 0; mainStack.length = 0;
await sendOne('你要去洗澡吗。');
const ai3 = (await allMsgs()).filter(m => m.charId === 'c-pose' && m.role === 'assistant' && m.inj).pop();
const m3 = ai3 ? await waitPoseOf(ai3.id) : null;
{
  t('★ 返回废话 → 这条 poseFail=true', !!(m3 && m3.poseFail === true), m3 && JSON.stringify({f: m3.poseFail, a: m3.poseAfter}));
  t('★ 失败没写 poseAfter（不拿旧值顶）', !!(m3 && !m3.poseAfter), m3 && m3.poseAfter);
  t('失败那一轮 prompt 里仍带着上一份有效 poseAfter（上一轮注入时它还在）',
    (mainStack[mainStack.length-1] || '').includes('# 你这会儿的样子'));
  const p3 = await openInjPanel();
  t('★ 检查器说「这一条没记成」', p3.includes('这一条没记成'), p3.slice(0,200));
}
poseMode = 'ok'; poseReqs = 0; mainStack.length = 0;
await sendOne('再说一句。');
const ai4 = (await allMsgs()).filter(m => m.charId === 'c-pose' && m.role === 'assistant' && m.inj).pop();
const m4 = ai4 ? await waitPoseOf(ai4.id) : null;
{
  t('★ 上一轮没 poseAfter → 这一轮 prompt 没有「你这会儿的样子」',
    !(mainStack[mainStack.length-1] || '').includes('# 你这会儿的样子'));
  t('★ 这一轮的 prev 回找最近有效（跳过失败那条）= 上上条 poseAfter 的 hash',
    !!(m4 && m4.posePrev === pHash(m2.poseAfter)), m4 && m4.posePrev);
}

console.log('');
console.log('=== 7. 手改 → 下一轮用它 → 再改上游 → 下游 stale → 重算 ===');
const NEW1 = '在哪：窗边｜姿势：站着｜手里：空着｜身上：白裙｜身边：一张桌子';
const NEW2 = '在哪：门口｜姿势：站着｜手里：空着｜身上：白裙｜身边：空着';
const ALT_REPLY = '在哪：走廊尽头｜姿势：站着，靠着墙｜手里：空着｜身上：白裙｜身边：空着';
{
  await openInjPanel(true);
  await page.evaluate(() => document.querySelector('#modal-text [data-pose-act="edit"]').click());
  await waitFor(() => !!document.getElementById('pose-edit-text'));
  await page.evaluate((v) => { const ta = document.getElementById('pose-edit-text'); ta.value = v; ta.dispatchEvent(new Event('input', {bubbles:true})); }, NEW1);
  await page.evaluate(() => document.getElementById('modal-ok').click());
  await waitUntil(async () => { const mm = (await allMsgs()).find(x => x.id === ai4.id); return mm && mm.poseAfter === NEW1; });
  await sleep(300);
  const e4 = (await allMsgs()).find(x => x.id === ai4.id);
  t('★ 手改后 poseAfter 变成新文本', e4 && e4.poseAfter === NEW1, e4 && e4.poseAfter);
  t('★ 手改打上 poseEdited=true', e4 && e4.poseEdited === true);
  const t7 = await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || '');
  t('手改后面板显示「手改过」，不再是已过期', t7.includes('手改过') && !t7.includes('已过期'), t7.slice(0,200));
  await page.evaluate(() => document.getElementById('modal-ok').click());
  await sleep(200);
}
mainStack.length = 0;
await sendOne('她走到窗边。');
const ai5 = (await allMsgs()).filter(m => m.charId === 'c-pose' && m.role === 'assistant' && m.inj).pop();
const m5 = ai5 ? await waitPoseOf(ai5.id) : null;
{
  t('★ 手改后的值被下一轮注入了', (mainStack[mainStack.length-1] || '').includes('窗边'));
  t('★ a5 的 posePrev = 手改后的文本 hash', !!(m5 && m5.posePrev === pHash(NEW1)), m5 && m5.posePrev);
}
{
  await openInjById(ai4.id, true);
  await page.evaluate(() => document.querySelector('#modal-text [data-pose-act="edit"]').click());
  await waitFor(() => !!document.getElementById('pose-edit-text'));
  await page.evaluate((v) => { const ta = document.getElementById('pose-edit-text'); ta.value = v; ta.dispatchEvent(new Event('input', {bubbles:true})); }, NEW2);
  await page.evaluate(() => document.getElementById('modal-ok').click());
  await waitUntil(async () => { const mm = (await allMsgs()).find(x => x.id === ai4.id); return mm && mm.poseAfter === NEW2; });
  await sleep(300);
  await page.evaluate(() => document.getElementById('modal-ok').click());
  await sleep(200);
  const s5 = await openInjById(ai5.id, true);
  t('★ 改上游之后，下游 a5 显示「已过期」', s5.includes('已过期'), s5.slice(0,200));
  poseReply = ALT_REPLY;
  await page.evaluate(() => document.querySelector('#modal-text [data-pose-act="recalc"]').click());
  await waitUntil(async () => { const mm = (await allMsgs()).find(x => x.id === ai5.id); return mm && mm.poseAfter === normalizePose(ALT_REPLY); }, 20000);
  const e5 = (await allMsgs()).find(x => x.id === ai5.id);
  t('★ 重算把 a5 的 poseAfter 换成新值', e5 && e5.poseAfter === normalizePose(ALT_REPLY), e5 && e5.poseAfter);
  t('重算后 posePrev 对上新的上游 hash', e5 && e5.posePrev === pHash(NEW2), e5 && e5.posePrev);
  t('重算后 poseEdited 清掉（自动结果）', e5 && e5.poseEdited === false, e5 && String(e5.poseEdited));
  const s5b = await page.evaluate(() => (document.getElementById('modal-text') || {}).textContent || '');
  t('重算后面板不再说已过期', !s5b.includes('已过期'), s5b.slice(0,200));
  await page.evaluate(() => document.getElementById('modal-ok').click());
  await sleep(200);
}

console.log('');
console.log('=== 8. 正文指纹：正文一变 → poseAfter 源指纹对不上 → 已过期 ===');
{
  const e5 = (await allMsgs()).find(x => x.id === ai5.id);
  await putDB('messages', { ...e5, content: String(e5.content || '') + ' ' });
  const s6 = await openInjById(ai5.id);
  t('★ 正文指纹对不上 → 已过期', s6.includes('已过期'), s6.slice(0,200));
}

console.log('');
const realErrs = errs.filter(e => !/favicon|ResizeObserver/i.test(e));
t('全程没有页面级 JS 报错', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('');
console.log('汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass+fail) + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
