// e2e-branch.mjs —— 非破坏分支（v0.5.1.2 / 0.5.4）
//
// 覆盖：
//   1. 老数据进角色时被串成链（parentId 补齐，且只补一次）
//   2. 屏幕上只画活动那一条线
//   3. 「从这里重聊」不再删消息：旧的那一版还在库里，输入框拿回那条用户消息
//   4. 重聊后新回复挂在同一条用户消息下 = 与旧版成为兄弟
//   5. 喂给模型的上下文只有活动线，被切走的那段不进去
//   6. 菜单里能切回另一个走向，切回去后旧分支整段回来
//   7. 归档预览仍算全量（分支不掉队）

import puppeteer from 'puppeteer-core';
import http from 'http';
import fs from 'fs';
import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req,res) => {
  let q = decodeURIComponent(req.url.split('?')[0]); if (q==='/') q='/index.html';
  const f = path.join(WWW, q);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };

await page.evaluateOnNewDocument(() => {
  window.__hits = { chat: [] };
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (url, opts) {
    const u = String(url);
    let body = {};
    try { body = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
    if (u.includes('/chat/completions')) {
      if (body.stream === false) {
        return new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // 活人感 v2：一轮并发 3 条候选（messages 完全相同、只有 temperature 不同）——
      // 这里一轮只留一条，否则「这一轮发了几次请求」全按 3 倍算。
      const _sig = JSON.stringify(body.messages || '');
      const _now = Date.now();
      if (_sig !== window.__lastSig || _now - (window.__lastAt || 0) > 3000) {
        window.__lastSig = _sig; window.__lastAt = _now; window.__hits.chat.push(body);
      }
      const chunk = (o) => 'data: ' + JSON.stringify(o) + String.fromCharCode(10,10);
      const payload =
        chunk({ choices: [{ delta: { content: '新的一条。' } }] }) +
        chunk({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 5 } }) +
        'data: [DONE]' + String.fromCharCode(10,10);
      return new Response(payload, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    return realFetch(url, opts);
  };
});

async function seed(spec) {
  return await page.evaluate(async (s) => {
    const o = indexedDB.open('ai-companion');
    const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
    const put = (store, rec) => new Promise(r => { const tx = db.transaction(store,'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = r; });
    for (const c of (s.chars||[])) await put('characters', c);
    for (const e of (s.kv||[])) await put('kv', e);
    for (const m of (s.msgs||[])) await put('messages', m);
    db.close();
  }, spec);
}


const CID = 'ep1';
const baseChar = (extra) => Object.assign({
  id: CID, name: '蓝白', greeting: '', persona: '你是蓝白。',
  avatar: null, temperature: 1.0, maxTokens: 2048, topP: 1.0, reasoningEffort: 'low',
  contextRounds: 20, kaomojiFreq: 0, emojiFreq: 0,
  verbosity: 'medium', splitMessages: false, typingDelay: 0, hesitation: false,
  showTyping: true, longMemory: false, allowEditMine: false,
  descLevel: 'low', povLock: false, appearance: '', appearanceOn: true,
  presetKey: 'blank', createdAt: Date.now()
}, extra || {});

const T0 = 1790000000000;
const seedAll = async (verb, extra) => {
  await page.evaluate(async (v) => {
    const o = indexedDB.open('ai-companion');
    const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
    const del = (store) => new Promise(r => { const tx = db.transaction(store,'readwrite'); tx.objectStore(store).clear(); tx.oncomplete = r; });
    await del('characters'); await del('messages');
    const put = (store, rec) => new Promise(r => { const tx = db.transaction(store,'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = r; });
    await put('characters', Object.assign(JSON.parse(v.char), { verbosity: v.verb }));
    // extra 已并入 char（baseChar(extra)），这里不用再合一次
    await put('kv', { k: 'lastCharId', v: 'ep1' });
    await put('kv', { k: 'greeted:ep1', v: true });
    db.close();
  }, { verb, char: JSON.stringify(baseChar(extra)) });
};


// ⚠️ CI 的 runner 是 en-US，而界面语言默认「跟随系统」。这套要读界面上的中文文案，
//    不钉语言的话在 CI 上拿到的是英文，断中文的地方必红（v0.5.2 CI #29 的 e2e-branch）。
//    位置必须在 newPage 之后、goto 之前：tools/ci-precheck.mjs 会把 en-US 伪装插在
//    newPage 紧跟的下一行，晚注册的那份才生效，才能盖过它。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(600);
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const put = (store, rec) => new Promise(r => { const tx = db.transaction(store,'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = r; });
  // ⚠️ liveV2: false —— 这套测的是【分档 / 自动串联 / 续写】这几件事，v2 关掉才算隔离。
  //    原来没写这一项，靠 DEFAULTS 的 true 跑，结果是：一轮发三次候选请求，
  //    下面「默认不自动接着写 → 请求 1 次」就变成 3 次，而「自动那一段发的是继续往下写」
  //    读到的是最后一条候选的写法提示（candidate.js 的 CAND_HINTS 挂在 messages 末尾）。
  //    v2 自己的契约由 e2e-v2.mjs 单独盯，两套各测各的。
  await put('kv', { k: 'settings', v: { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', clockMode: false, historyTime: false, liveV2: false } });
  db.close();
});
await seedAll('epic');
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1500);

const sendOne = async (text) => {
  await page.evaluate(() => { const i = document.getElementById('input'); i.value = ''; });
  await page.type('#input', text);
  const before = await page.evaluate(() => window.__hits.chat.length);
  await page.evaluate(() => document.getElementById('btn-send').click());
  for (let i = 0; i < 100; i++) {
    const n = await page.evaluate(() => window.__hits.chat.length);
    if (n > before) return await page.evaluate(() => window.__hits.chat[window.__hits.chat.length - 1]);
    await sleep(100);
  }
  return null;
};
const sysOf = (req) => (req && req.messages && req.messages[0] && String(req.messages[0].content || '')) || '';

console.log('');
console.log('=== 1. 长篇档：提示词里有结构要求，max_tokens 抬过 2048 ===');
const r1 = await sendOne('雨下大了。');
t('真的发出去了', !!r1, JSON.stringify(!!r1));
const s1 = sysOf(r1);
t('★ max_tokens 抬到 6144 以上', Number(r1 && r1.max_tokens) >= 6144, String(r1 && r1.max_tokens));
t('★ 有「按【场景】分段」', s1.includes('按【场景】分段'), '');
t('有「落点」要求', s1.includes('这一场要有一个【落点】'), '');
t('有「不要自己跳时间」', s1.includes('不要自己跳时间'), '');
// ⚠️ 断言反转（v0.5.3.4）：LEN_HINT 不再给字数配额（800 字会被当成目标去凑），
//    长篇档现在只说「可以写很长的一场戏；台词不用压缩，但不要为了长而重复」。
t('长篇档到位，且不再给「800 字」这种配额', /很长的一场戏/.test(s1) && !s1.includes('800 字'), '');
// v0.5.4.7：代词中性化后这句改成「你就是这个人，不是助手」（原来写「你是她」）
t('★ 有反客服腔黑名单', s1.includes('你就是这个人，不是助手'), '');
t('反客服腔点名「总结一下」', s1.includes('总结一下'), '');
t('反客服腔点名「首先 / 其次」', s1.includes('首先 / 其次'), '');
// ⚠️ b 类断言（0.5.9.26 / R48 §7.2，用户拍板「松一点但尽量别变差」）：
//    旧断言（上面这五条 + 下面 :225 那条）分别钉着五句原话：
//      「把动机讲明白」/「替自己上一句做注解」/「先申明自己不是在要什么」/
//      「问就问一句，不附说明书」/「要问就问一句」
//    —— 那是 0.5.4.1 陆续补的五条软约束，同一件事说了五遍（都是「别在话后面挂说明书」）。
//    从 0.5.9.26 起它们不成立：五条【合成一条】了（persona.js 的 ANTI_SERVICE），不是删掉约束。
//    为什么合：五条的目标完全相同（别解释刚说的那句 / 别先撇清 / 别问完再解释），
//    只是各点了一类句式；五条并排注入时模型只挑一条执行。合并后五类句式全在新句子里，
//    语义一条没丢（见 persona.js 那条的括号清单）。
//    所以断言从「钉旧措辞」改成「钉新措辞」—— 守的东西还是「这五类都还在提示词里」。
t('★ 禁止把前因后果讲明白（0.5.4.1 → 0.5.9.26 合句）', s1.includes('不解释自己为什么这么说'), '');
t('并且禁「也就是说」这类自我注解', s1.includes('不补一句把意思点透'), '');
// 「解释型的问」（0.5.4.1 补）：先撇清、再问、再解释自己在问什么 —— 像在做笔录，不像在说话。
t('★ 禁止「先撇清再问」（0.5.4.1 → 合句）', s1.includes('不先摆一排「我不是要'), '');
t('★ 禁止问完再补一句说明（0.5.4.1 → 合句）', s1.includes('也不在问完之后解释自己在问什么'), '');
t('追问也说了形状：一句短的、别铺垫', s1.includes('问就问一句，短的'), '合并后这半句跟着 ANTI_SERVICE 走，不再在 CHANNEL_HINT 里');
// 另外两条 AI 味（0.5.4.1，借 no-ai-slop 那张清单）：重要性吹捧 / 同义词轮换。
// 这两条不是"错误"，是文采过剩 —— 模型一进入"我要写得有分量"就加，加得越多越像作文。
t('★ 禁止给眼前小事盖章说它重要（0.5.4.1）', s1.includes('盖一个"这很重要"的章'), '');
// ⚠️ b 类断言（0.5.9.26 / R48 §7.3）：旧断言守的是「同义词轮换」那条禁令（0.5.4.1 借 no-ai-slop 加）。
//   从 0.5.9.26 起不成立：那条禁令整条删掉了 —— 它要模型自己追踪「手 / 指节 / 指尖」三个词
//   在相邻几句里的位置，模型做不到；而且这是文笔要求，不是人设要求。
//   改成反向断言：钉「这条已经撤掉」，不是悄悄让它消失。
t('★ 同义词轮换那条已撤掉（0.5.9.26）', !s1.includes('别为了不重复而换'), '');
// 0.5.8.8：挑词复读【并进】上面那条「复述」，没有新增第 N 条禁令 ——
// 负面例子会递刀（把要避免的措辞写进上下文，模型反而更容易复制它）。
t('★ 复读并进了「复述」那条，没有新增条目（0.5.8.8）',
  s1.includes('复述一遍再回答，也不要把他刚说过的词拎出来先念一遍'), '');
// 0.5.8.8：单场景一幕分不出段，模型退化成「一句话一段」—— 判据补了一句。
t('★ 分段判据说清了「不是一句话一段」（0.5.8.8）', s1.includes('不是说完一句话就换段'), '');

// 0.5.8.11：密度下限。上面那组跑的是 epic + descLevel=low（baseChar 的默认），
// 而实测 264 字 / 5 段 / 53 字每段是 epic + high（「丰富」）+ max（「极详」）量出来的。
// 两件事分开测：1b 查新句子进没进 high，1c 查 off 档有没有被牵连。
console.log('');
console.log('=== 1b. 长篇 + 丰富（descLevel=high）+ 极详（max）：密度下限在，段数仍归 NARR_LEN ===');
await seedAll('epic', { descLevel: 'high', detailDrive: 'max' });
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1500);
const r1b = await sendOne('雨下大了。');
t('真的发出去了', !!r1b, '');
const s1b = sysOf(r1b);
t('★ 有密度下限那句（0.5.8.11）', s1b.includes('每一段里都要真的走过去一步'), '');
t('★ 判据是「段首尾的局面」，不是「一句话」', s1b.includes('回头读这一段的首尾') && s1b.includes('局面一样，就是没走'), '');
t('★ 段数仍由 NARR_LEN.high 管', s1b.includes('一条消息三到四段'), '');
t('没有混进和段数同轴的「3-4 步」', !/3-4\s*步/.test(s1b), '');
t('长篇体裁那句还在（LEN_HINT.epic）', /很长的一场戏/.test(s1b), '');
t('极详的四层下限也在（LENS.max）', s1b.includes('下限【四层】'), '');

console.log('');
console.log('=== 1c. 长篇 + 不写（descLevel=off）：密度下限不进这一档 ===');
await seedAll('epic', { descLevel: 'off' });
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1500);
const r1c = await sendOne('雨下大了。');
t('真的发出去了', !!r1c, '');
const s1c = sysOf(r1c);
t('★ 不含「走过去一步」（off 档写不了局面）', !s1c.includes('走过去一步'), '');
t('off 档「不写动作、神态、环境」还在', s1c.includes('不要写动作、神态、环境'), '');
t('★ 两档共用的体裁句仍在', s1c.includes('这一条是一场戏，不是一条聊天消息'), '');
t('off 分支自己的落点句还在', s1c.includes('这一场要有一个【落点】：结尾停在一句话上'), '');

console.log('');
console.log('=== 2. 普通档：没有长篇要求，max_tokens 保持 2048 ===');
await seedAll('medium');
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1500);
const r2 = await sendOne('雨下大了。');
t('真的发出去了', !!r2, '');
const s2 = sysOf(r2);
t('★ 没有「按【场景】分段」', !s2.includes('按【场景】分段'), '');
t('没有「落点」要求', !s2.includes('这一场要有一个【落点】'), '');
t('max_tokens 还是 2048', Number(r2 && r2.max_tokens) === 2048, String(r2 && r2.max_tokens));
t('反客服腔仍然在（不分档位）', s2.includes('你就是这个人，不是助手'), '');
// 同上那条 b 类：措辞变了，守的东西没变（不分档位生效）。
t('反因果解释也在（不分档位）', s2.includes('不解释自己为什么这么说'), '');
t('重要性吹捧也在（不分档位）', s2.includes('这很重要'), '');
// 同义词轮换那条按 R48 §7.3 删掉了（0.5.9.26），反向断言见上面 1a 那块的同一条。
t('同义词轮换那条没有被加回来', !s2.includes('别为了不重复而换'), '');
t('medium 的长度提示没被换成长篇', !s2.includes('800 字'), '');

console.log('');
console.log('=== 3. 长篇自动串联（epicChain） ===');
// 3a. 默认 0：写完一段就停，不会偷偷多发请求
await seedAll('epic');
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1500);
const n0 = await page.evaluate(() => window.__hits.chat.length);
await sendOne('雨下大了。');
await sleep(4500);   // 比自动串联的 2500ms 间隔更久，真串了这里一定看得见
const n0after = await page.evaluate(() => window.__hits.chat.length) - n0;
t('★ 默认（0）不自动接着写', n0after === 1, '请求 ' + n0after + ' 次');

// 3b. 2 段：自己接着再写一次就停
await seedAll('epic', { epicChain: 2 });
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await sleep(1500);
const n1 = await page.evaluate(() => window.__hits.chat.length);
await sendOne('雨下大了。');
let reached = 0;
for (let i = 0; i < 100; i++) {
  reached = await page.evaluate(() => window.__hits.chat.length) - n1;
  if (reached >= 2) break;
  await sleep(150);
}
t('★ 连写 2 段：自动又发了一次', reached >= 2, '请求 ' + reached + ' 次');
await sleep(4500);
const nEnd = await page.evaluate(() => window.__hits.chat.length) - n1;
t('★ 停在 2 段，不会一直写下去', nEnd === 2, '请求 ' + nEnd + ' 次');
const lastReq = await page.evaluate(() => { const a = window.__hits.chat; return a[a.length - 1]; });
const msgs4 = (lastReq && lastReq.messages) || [];
const tailUser = msgs4.filter(m => m.role === 'user').pop() || {};
t('自动那一段发的是「继续往下写」', String(tailUser.content || '').indexOf('继续往下写') >= 0, String(tailUser.content || '').slice(0, 40));
t('自动那一段没有重复他那句台词', String(tailUser.content || '').indexOf('雨下大了') < 0, '');

console.log('');
console.log('=== 3b. 「解释型的问」的检测器（0.5.4.1 补）===');
// 光在 stable 里加禁令不够：这种写法会自污染（上一轮那样写了，这一轮照着写）。
// 所以有一个检测器，上一轮命中时点名给她看。这里断言它【不误伤】、命中时给片段、最多两条。
const ah = await page.evaluate(async () => {
  const M = await import('/js/persona.js');
  return {
    hit: M.askHits('我不是要你别走。我就是想问一句，你到底怎么想的。'),
    hi: M.askHits('你把话说清楚。'),
    clean: M.askHits('水凉了。你把外袍披上，别泡太久。'),
    star: M.askHits('*这一句是心里话，不是问句* 走罢。'),
    cap: M.askHits('我不是要问你走不走，我是想问一句。你把话说清楚，给我说明白。').length,
    // v0.5.4.5：真实出现过的三种（0.5.4.1 的词表一条都拦不住，交集为空）
    r1: M.askHits('你要是不困得那么快，我倒想问你一句。算了。'),
    r2: M.askHits('我得先问你一句——你知道她心里是那个意思吗。'),
    r3: M.askHits('那我问你一句——你几时想过这话的，今天，还是老早。'),
    // 同两个角色的正常台词：不是过渡外壳，不许误伤
    n1: M.askHits('我不问那半句了。'),
    n2: M.askHits('我问你怕不怕，你答一句不怕就过去。')
  };
});
t('命中「先撇清再问」', ah.hit.length >= 1, JSON.stringify(ah.hit));
t('命中「你把话说清楚」', ah.hi.length >= 1, JSON.stringify(ah.hi));
t('★ 干净的一句不误伤', ah.clean.length === 0, JSON.stringify(ah.clean));
t('星号里的心里话不算「问」', ah.star.length === 0, JSON.stringify(ah.star));
t('一次最多点名两条', ah.cap <= 2, String(ah.cap));
// v0.5.4.5：词表补全。这三句是备份里真实出现过的形状，原来一条都拦不住。
t('★ 命中「我倒想问你一句」', ah.r1.length >= 1, JSON.stringify(ah.r1));
t('★ 命中「我得先问你一句」', ah.r2.length >= 1, JSON.stringify(ah.r2));
t('★ 命中「那我问你一句」', ah.r3.length >= 1, JSON.stringify(ah.r3));
// 反向：这两个角色的正常问句不能被当成过渡外壳（误报会让提示词天天点名）
t('「我不问那半句了」不误伤', ah.n1.length === 0, JSON.stringify(ah.n1));
t('「我问你怕不怕」不误伤', ah.n2.length === 0, JSON.stringify(ah.n2));
// 注入的那一段只在命中时出现 —— 断言标题真的写进了 persona 的 turnNote 拼装里。
const psrc = fs.readFileSync(R + '/www/js/persona.js', 'utf8');
t('turnNote 有「上一轮你就是这样问的」段', psrc.indexOf('# 上一轮你就是这样问的') >= 0, '');
t('并且说明了只在命中时才出现', psrc.indexOf('askAvoid = []') >= 0 && psrc.indexOf('askAvoid.length') >= 0, '');

console.log('');
console.log('=== 3c. 角色自主性那段（0.5.4.5）===');
// 用户实测：设定很恶劣的角色"不用绝对指令就基本过于顺从"。
// 病根不是缺许可，是人格在提示词里只是【背景】—— 开头定基调，所以放在第一个 part。
const sp = await page.evaluate(async () => {
  const M = await import('/js/persona.js');
  try {
    const out = String(M.buildStablePrompt({ name: '甲', persona: '你是甲。', isGroup: false }, {}, []) || '');
    return { head: out.slice(0, 60), hasChar: out.includes('# 你的角色设定') };
  } catch (e) { return { err: String(e && e.message || e) }; }
});
t('★ 稳定前缀开头就是那段（第一个 part）', String(sp.head || '').startsWith('# 先是这个人，再是写法'), JSON.stringify(sp));
t('角色设定还在（只是排到它后面）', sp.hasChar === true, JSON.stringify(sp.hasChar));
t('写的是「这个人」不是「她」', !String(sp.head || '').includes('她'), JSON.stringify(sp.head));

console.log('');
console.log('=== 4. 没有未捕获错误 ===');
t('无 pageerror', errs.length === 0, errs.join(' | '));

console.log('');
console.log('========================================');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close();
server.close();
process.exit(fail > 0 ? 1 : 0);
