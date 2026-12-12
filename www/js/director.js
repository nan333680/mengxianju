// www/js/director.js —— 每轮先判断，再让她开口（Psyche v1 的判断层，0.5.3.6）
//
// 为什么要有这一层（这是整个 0.5.3.6 的核心假设）：
//   同一套提示词、同一段历史，模型一次性生成时【必须先"有用"】：它要一边写一边
//   找"最合理的回答"。而最合理的回答通常就是客服那套 —— 完整、礼貌、解释到位。
//   不是它不会写潜台词，是它没有一个"先决定不说什么"的环节。
//
//   所以这里插一次【不出正文】的判断调用：让她先想清楚
//   「我怎么理解他这句 → 我这一轮想干什么 → 我决定不说什么」，
//   再把这些交给真正的生成。判断结果本身就是提示词的一部分。
//
// ⚠️ 这一层失败【不能挡住聊天】。网络抖、模型不吐 JSON、返回被截断 ——
//   一律返回 null，走老路径（提示词里不出现内心那一层）。
//   宁可退回"应答器"，也不能让她不回消息。
//
// ⚠️ 与人设前缀共用同一段 system：判断调用和生成调用的人设【逐字相同】，
//   这样 DeepSeek 的前缀缓存能命中，第二趟几乎不花钱、也快。
//   为此判断调用不额外拼人设摘要 —— 摘要会和稳定前缀不一致，缓存全废。
//   （方向文档建议"用人设摘要避免重读几万字"。这里没照做：那几万字本来就在缓存里，
//    为了省几百 token 的输入而让缓存失效，反而更贵。）
//
// ⚠️ 群聊【不跑】这一层（v1）。群里"他"指代不定：红白可能在跟蓝白说话，
//   同一句话对不同成员是不同的刺激，一份 appraisal 会张冠李戴。
//   群聊继续走原来的机制，等单聊这一层稳定了再按成员各跑一次。

import { onceChat } from './api.js';
import { psychePrompt, MOVE_CN } from './psyche.js';

/**
 * 这一轮的动作类型。它不是给用户看的标签，是给她自己定的调子。
 *
 * v0.5.7.1 加了 push / do 两档。之前七档里要算「主动推进」的只有 act 一个，
 * 其余六个全是应答或往回收（answer/deflect/tease/ask_back/silence/leave）。
 * 而 act 在实测里被用成了「照顾」专用 —— 布都 #42–#49 八连 act 全是扶、按、探鼻息。
 * 于是她能走的只剩「继续问」和「更用力地扶住他」两条路。用户说的「底线太高」，
 * 有一部分不是她不想，是表里没有那一档。
 *
 * ⚠️ hurt（伤他）/ quit（撒手不管）这一版没加。那两档会绕开人设，需要绑角色开关，
 *    而这版还没有观测能力证明开关不误伤 —— 先有数据，再加闸。
 */
export const MOVES = ['answer', 'deflect', 'tease', 'ask_back', 'act', 'silence', 'leave', 'push', 'do'];
/** 中英对照只有一份（在 psyche.js）：psychePrompt 也要用它渲染「前几轮你是怎么接的」。 */
export const MOVE_NAME = MOVE_CN;

/** 这一轮的体积。不是档位 —— 档位是用户设的上限，这个是这一轮实际用多少。 */
export const LENGTHS = ['short', 'normal', 'long'];

/** 判断调用的输出上限。JSON 有 400 字就够，给 700 是留思考的余量。 */
// ⚠️ 700 在真模型上会截断（0.5.3.7 真 key 实测）：这张 JSON 有【二十个】字段
// （0.5.3.7 时是十五个，v2 又加了 secret / selfEvent / boundary / revealSecret / unbelieve），
// deepseek-flash 会替每个都认真写一句话，写到 inner 就用完了，`}` 永远等不到 →
// parseDirector 返回 null → 这一轮退回老路径（独白还在，判断层整层丢）。
// 1100 留出余量；真被截断还有 salvageDirector 兜底。
const DIRECTOR_MAX_TOKENS = 1100;

/** 喂给判断的历史条数。8 条：太少读不出情绪惯性，太多变成重读整段。 */
const RECENT_N = 8;

/**
 * 判断指令。写成"你是她的脑子"，不是"你必须遵守以下规则" ——
 * 规则墙只会拿到合规输出，而合规输出正是这一层要避开的东西。
 *
 * ⚠️ 用数组拼而不是模板串：里面的 JSON 样例有很多引号和括号，
 *    写成模板串容易被后续改动带进来的反引号打断，没有必要冒这个险。
 */
const ASK = [
  '# 这一轮先别写正文',
  '',
  '你现在不是这个人，是这个人的脑子。这一轮他说了什么、做了什么、你从他身上看出什么 —— 你想干什么、决定不说哪句，先想清楚。',
  '',
  '只回一段 JSON，不要解释、不要 markdown 围栏：',
  '',
  '{',
  '  "reading": "你怎么理解他这一轮发来的东西（一句，具体到这一轮，不要通稿）",',
  '  "now": "你此刻在哪、什么姿势、手里有什么（一句，15~30 字）；没动就照抄上一轮那句",',
  '  "confidence": 0.5,',
  '  "sting": "被戳中的地方；没有就空串",',
  '  "inner": "你这一轮心里最想说的那一句（第一人称，一句话，不超过 60 字）；想不出就空串",',
  '  "goal": "这一轮你想达成什么（一句）",',
  '  "urgency": 0.5,',
  '  "blockedBy": "你想做但拉不下脸的地方；没有就空串",',
  '  "mood": { "label": "平静/愉快/不耐/难受/生气/紧张/心虚/倦/兴奋/闷 里挑一个", "intensity": 0, "cause": "为什么（短）" },',
  '  "stance": { "warmth": 0, "trust": 0, "irritation": 0, "playfulness": 0 },',
  '  "withhold": ["你决定不说出口的一句（最多三条）"],',
  '  "secret": ["你瞒着、这一轮也不打算说的事（最多两条）；没有就空数组"],',
  '  "selfEvent": ["你自己这两天的事，跟对方没关系（最多两条）；没有就空数组"],',
  '  "boundary": ["你这一轮明确不接受的那一套（最多一条）；没有就空数组"],',
  '  "revealSecret": ["这一轮被问住了、你决定说破的那一件（最多一条）；没有就空数组"],',
  '  "unbelieve": ["这一轮你想通了、不再认定的某一条（从「你心里认定的」里挑，照抄原文；最多一条）；没有就空数组"],',
  '  "move": "answer / deflect / tease / ask_back / act / silence / leave / push / do 里挑一个",',
  '  "beats": ["这一轮的表达节拍，2~3 条；写怎么演，不要写台词"],',
  '  "callback": "历史里可以主动提起来的一件旧事；没有就空串",',
  '  "length": "short / normal / long 里挑一个（这一轮用多少体积）",',
  '  "risk": "over_explain / service_tone / repeat / ooc 里挑一个最该防的；没有就空串"',
  '}',
  '',
  '几条要求：',
  '- reading 允许是错的。人不总是听懂了才反应 —— 拿不准就把 confidence 写低一点，别硬编成"对方很关心我"。',
  '- 拿不准的时候，别总挑最伤自己的那个解读，也别总挑最好的。先写你到底看见/听见了什么，再写你从这个东西上读出什么 —— 两个都写，别只写结论。',
  '- withhold 是你这一轮【故意不说的】。一条都想不出来，说明你想得太正面了。',
  '- beats 写你这一轮怎么演（先做什么、卡在哪、尾巴怎么收），不是剧情大纲，也不是台词。',
  '- mood.intensity 是 0~5；stance 四个数是【这一轮的变化量】，-5~5，没变就写 0。',
  '- do 是「不等他答，你自己把这件事办了」。只有你想做、却被什么绊住的时候才用；用了必须在 beats 里写清做了什么、造成了什么后果 —— 不写后果，它就只是又一个 act。',
  '- push 是「问到给答案为止」，比 ask_back 硬。但一样不该连着用三轮以上。',
  '- length 只影响这一条多大：short = 一两个词或者一句；normal = 平时那样；long = 这一轮值得写开。',
  '- secret 是【你明知、但没告诉对方】的具体一件事 —— 这是信息差，不是悬念。selfEvent 是你自己生活里的事：跟对方无关，也不是"你们之间"的事。',
  '- boundary 是你这一轮不吃的那一套（比如"别拿这种玩笑试探我""别替我安排"）。踩上去你会真的不高兴，不用哄好。',
  '- revealSecret 只能从 secret 里挑一件：对方这一轮真的问到了、或者你自己想赌一把，才填。',
  '- unbelieve 只能从「你心里认定的」里挑一条，而且照抄原文：这一轮你真的想通了、或者被对方说破，才填。别为了「有点新东西」而撤一条。',
  '- now 是「你现在在哪、摆着什么姿势、手里有什么」，从聊天记录里读，不要编。',
  '  跟上一轮那句几乎一样就【照抄】，一个字都不用改 —— 位置和姿势是一点点挪的，',
  '  每轮换个说法等于你每轮都在瞬移。真的动了、动到哪了，才改。',
  '  聊天记录里没写你在哪，就照抄上一轮；上一轮也没有，就写你从这一轮的话里读得出的那个位置，读不出就留空。',
  '- 不要为了显得有内容而编细节。想不出就留空。'
].join('\n');

/** 围栏记号单独拼：这里是三个反引号，直接写进源码容易和模板串打架。 */
const FENCE = String.fromCharCode(96, 96, 96);
const FENCE_RE = new RegExp(FENCE + '(?:json)?\\s*([\\s\\S]*?)' + FENCE, 'i');

/**
 * 从【被截断的 JSON】里抢救判断。
 *
 * 真 key 实测（0.5.3.7）：这条 JSON 当时十五个字段，模型写到 inner 就被 max_tokens 截断，
 * 整个对象不闭合。整轮作废的代价是【判断层整层丢失】（独白还有，mood/move/withhold
 * 全没），而 pick 类的东西往往早就写出来了。
 *
 * 只收【结构上确定】的：字符串要闭合、数字要有值、mood/stance 要整块闭合。
 * 一个字段都抠不出来就返回 null（调用方照旧退回老路径）。
 */
function salvageDirector(s) {
  if (s.indexOf('{') < 0) return null;
  const out = {};
  // now（0.5.8.4）排在 reading 后面，截断是从尾巴丢的，它几乎总能救回来。
  const STR = ['reading', 'now', 'sting', 'inner', 'goal', 'blockedBy', 'move', 'length', 'risk', 'callback'];
  for (const k of STR) {
    const m = s.match(new RegExp('"' + k + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"'));
    if (m) out[k] = m[1].replace(/\\"/g, '"').replace(/\\n/g, ' ');
  }
  for (const k of ['confidence', 'urgency']) {
    const m = s.match(new RegExp('"' + k + '"\\s*:\\s*(-?[0-9]*\\.?[0-9]+)'));
    if (m) out[k] = Number(m[1]);
  }
  for (const k of ['mood', 'stance']) {
    const m = s.match(new RegExp('"' + k + '"\\s*:\\s*\\{[^{}]*\\}'));
    if (m) {
      try { out[k] = JSON.parse(m[0].slice(m[0].indexOf('{'))); } catch (e) { /* 里面有中文引号就放弃这一块 */ }
    }
  }
  const wh = s.match(/"withhold"\s*:\s*\[([^\]]*)\]/);
  if (wh) {
    const arr = [];
    const gre = /"((?:[^"\\]|\\.)*)"/g;
    let m;
    while ((m = gre.exec(wh[1])) && arr.length < 3) arr.push(m[1].replace(/\\"/g, '"'));
    if (arr.length) out.withhold = arr;
  }
  // reading / inner / move 是这一层的骨架：一个都没有就当没救回来。
  if (!out.reading && !out.inner && !out.move) return null;
  return out;
}

/** 从模型输出里抠出 JSON 对象。围栏、前后废话、尾逗号、中文引号都认。 */
export function parseDirector(text) {
  let s = String(text == null ? '' : text).trim();
  if (!s) return null;
  const fence = s.match(FENCE_RE);
  if (fence) s = fence[1].trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  // 三步，顺序不能换：
  // ① 原样解析 —— 合法 JSON 里的中文引号是【正文】（例如 reading 里引用他的话），
  //    先替换会把一条判断劈成两半（同一个坑在评审那边也踩过，那一路已经撤了）。
  // ② 原样不成，才把尾逗号 / 中文引号当定界符洗一遍。
  // ③ 还是不成，多半是 max_tokens 截断（真模型常事），从原文里抢救字段。
  let o = null;
  try { o = JSON.parse(s); } catch (e) { o = null; }
  if (!o) {
    const clean = s.replace(/,\s*([}\]])/g, '$1').replace(/[\u201c\u201d]/g, '"');
    try { o = JSON.parse(clean); } catch (e) { o = null; }
  }
  if (!o) o = salvageDirector(s);
  // 只认对象：模型偶尔吐一个数组（[{"move":...}]），数组进 normalizeDirector 只会变成空判断，
  // 不如在这里就认成失败 —— 调用方看到 null 才知道这一轮退回老路径。
  return (o && typeof o === 'object' && !Array.isArray(o)) ? o : null;
}

function cut(v, n) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) : s;
}
function num(v, lo, hi, def = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(lo, Math.min(hi, n));
}

/**
 * 把解析出来的原始 JSON 归一成"能进提示词、也能落库"的形状。
 *
 * 白名单是硬的：move 不在 MOVES 里就是空串（不是猜一个相近的）。
 * 猜错会让提示词说"这一轮绕开"，而她本来要直接答 —— 比没有这一层更糟。
 */
export function normalizeDirector(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const beats = (Array.isArray(raw.beats) ? raw.beats : [])
    .map(b => cut(typeof b === 'string' ? b : (b && (b.t || b.text)), 60))
    .filter(Boolean).slice(0, 4);
  const withhold = (Array.isArray(raw.withhold) ? raw.withhold : [])
    .map(w => cut(typeof w === 'string' ? w : (w && (w.t || w.text)), 60))
    .filter(Boolean).slice(0, 3);
  // 信息差 / 她自己 / 底线：三样都限条数。堆多了她这一轮就变成"心里装着事的人偶"，
  // 一开口全是伏笔 —— 而真人大部分时候什么都没瞒、什么也没发生。
  const txt = (x) => cut(typeof x === 'string' ? x : (x && (x.t || x.text)), 60);
  const secret = (Array.isArray(raw.secret) ? raw.secret : []).map(txt).filter(Boolean).slice(0, 2);
  const selfEvent = (Array.isArray(raw.selfEvent) ? raw.selfEvent : []).map(txt).filter(Boolean).slice(0, 2);
  const boundary = (Array.isArray(raw.boundary) ? raw.boundary : []).map(txt).filter(Boolean).slice(0, 1);
  const revealSecret = (Array.isArray(raw.revealSecret) ? raw.revealSecret : []).map(txt).filter(Boolean).slice(0, 1);
  // ⚠️ 必须在这里显式取一次（0.5.7.2）。这个函数是【字段白名单】，out 里没列的键
  //    一律丢 —— 只在 directorDelta 里加一行的话，d.unbelieve 永远是 undefined，
  //    那个出口就成了永远走不到的死代码（第一版就是这么写错的）。
  const unbelieve = (Array.isArray(raw.unbelieve) ? raw.unbelieve : []).map(txt).filter(Boolean).slice(0, 1);
  const move = MOVES.includes(raw.move) ? raw.move : '';
  const length = LENGTHS.includes(raw.length) ? raw.length : 'normal';
  const risk = ['over_explain', 'service_tone', 'repeat', 'ooc'].includes(raw.risk) ? raw.risk : '';
  const mood = raw.mood && typeof raw.mood === 'object' ? raw.mood : {};
  const st = raw.stance && typeof raw.stance === 'object' ? raw.stance : {};
  const out = {
    reading: cut(raw.reading, 80),
    // 她此刻在哪、什么姿势（0.5.8.4）。40 字够一句「沙发边，站着，手里拎着塑料袋」。
    // ⚠️ 这个字段【不进 psyche】（见 app.js 的 pose key 注释），也不进 psychePrompt ——
    //    它只在【提取成功的那一轮】进正文提示词，失败就是空，绝不沿用旧值。
    now: cut(raw.now, 40),
    confidence: num(raw.confidence, 0, 1, 0.5),
    sting: cut(raw.sting, 60),
    inner: cut(raw.inner, 60),
    goal: cut(raw.goal, 60),
    urgency: num(raw.urgency, 0, 1, 0),
    blockedBy: cut(raw.blockedBy, 60),
    stance: {
      warmth: num(st.warmth, -5, 5, 0),
      trust: num(st.trust, -5, 5, 0),
      irritation: num(st.irritation, -5, 5, 0),
      playfulness: num(st.playfulness, -5, 5, 0)
    },
    withhold,
    move,
    beats,
    callback: cut(raw.callback, 60),
    secret,
    selfEvent,
    boundary,
    revealSecret,
    unbelieve,
    length,
    risk
  };
  if (mood.label || mood.intensity != null || mood.cause) {
    out.mood = {
      label: cut(mood.label, 8),
      intensity: num(mood.intensity, 0, 5, null),
      cause: cut(mood.cause, 60)
    };
  }
  // 一个字都没有 = 这次判断没有产出，等于失败。不要拿空对象去拼提示词。
  if (!out.reading && !out.goal && !out.beats.length && !out.withhold.length && !out.inner
    && !out.secret.length && !out.selfEvent.length && !out.boundary.length) return null;
  return out;
}

/**
 * 从判断结果推导出要写进 psyche 的增量。
 *
 * ⚠️ 方向文档让模型同时输出顶层 stance/goal 和 stateDelta，两份同一件事。
 *   这里改成只让模型写一份，增量在这边推导 —— 同一件事写两遍必然出现
 *   两处矛盾，解析时还得挑一个，那是给自己造 bug。
 */
export function directorDelta(d) {
  if (!d) return null;
  const delta = {
    stance: d.stance || {},
    want: { goal: d.goal || '', urgency: d.urgency || 0, blockedBy: d.blockedBy || '' },
    withheld: d.withhold || [],
    move: d.move || ''
  };
  if (d.mood) delta.mood = d.mood;
  // 气到一定程度就记一笔"还没消的" —— 下一轮 decay 之后它还在，
  // 这才是"上一轮恼火、这一轮不会立刻好"的载体。
  const irr = Number((d.stance || {}).irritation) || 0;
  if (irr >= 2 && d.sting) delta.grudge = [{ t: d.sting }];
  // 信息差 / 她自己 / 底线：判断层顺手记下的三样，直接落进 psyche（applyPsycheDelta 认这些键）。
  // 只传非空的 —— 空数组传下去等于每轮清一次，她攒不住任何东西。
  if (Array.isArray(d.secret) && d.secret.length) delta.secret = d.secret;
  if (Array.isArray(d.selfEvent) && d.selfEvent.length) delta.selfEvent = d.selfEvent;
  if (Array.isArray(d.boundary) && d.boundary.length) delta.boundary = d.boundary;
  if (Array.isArray(d.revealSecret) && d.revealSecret.length) delta.revealSecret = d.revealSecret;
  // 想通了的那一条（0.5.7.2）：判断层自己撤回一条认定 —— 主功能在「她心里的账」面板，
  // 这条是给她「自己想通」留的通道。匹配在 applyPsycheDelta 里是精确的（见那边注释）。
  if (Array.isArray(d.unbelieve) && d.unbelieve.length) delta.unbelieve = d.unbelieve;

  // 关系增量：慢变量，从这里推一个很小的位移（applyRelation 里还会再 clamp 一次）。
  // ⚠️ 挂在 delta 上而不是返回 {delta, relationDelta} 二元组 —— e2e 和 app.js 都
  //    直接拿返回值的 .grudge 用，改形状会连带炸掉一整片调用点。
  const w = Number((d.stance || {}).warmth) || 0;
  const t = Number((d.stance || {}).trust) || 0;
  const rel = {
    warmth: num(w * 0.1, -0.15, 0.15, 0),
    trust: num(t * 0.1, -0.15, 0.15, 0)
  };
  if (w > 0 && t > 0) rel.bond = 0.05;   // 两边都在变好，才算"关系往前挪了一格"
  delta.relationDelta = rel;
  return delta;
}

/**
 * 把判断结果渲染成提示词里的一段。
 *
 * 这一段和 psychePrompt 分开写：psyche 是【存量】（她还记着什么），
 * 这一段是【这一轮现场】（她这会儿怎么听、想干什么）。混在一起会让模型
 * 把"这一轮的反问"也当成一种长期状态。
 */
export function directorPrompt(d) {
  if (!d) return '';
  const L = [];
  if (d.reading) {
    L.push('· 你从他的样子上读到的：' + d.reading
      + (d.confidence < 0.5 ? '（其实你没听太懂，在猜）' : ''));
  }
  if (d.mood && d.mood.label) {
    L.push('· 你这一轮的情绪：' + d.mood.label
      + (d.mood.intensity ? '（' + d.mood.intensity + '/5）' : '')
      + (d.mood.cause ? ' —— ' + d.mood.cause : ''));
  }
  if (d.sting) L.push('· 被戳到的地方：' + d.sting);
  // 判断层顺手写下的那一句"最想说的"。它比独白短，但独白失败时就是唯一的内心线索。
  if (d.inner) L.push('· 你心里冒出来的那句（别直接说出来）：' + d.inner);
  if (d.goal) {
    L.push('· 这一轮你想：' + d.goal
      + (d.urgency >= 0.6 ? '（很急）' : '')
      + (d.blockedBy ? ' —— 但 ' + d.blockedBy : ''));
  }
  if (d.move) L.push('· 你打算：' + (MOVE_NAME[d.move] || d.move));
  if (d.beats.length) {
    L.push('· 怎么演（按顺序，别写成台词）：');
    for (const b of d.beats) L.push('  - ' + b);
  }
  if (d.callback) L.push('· 可以自己提起的一件旧事：' + d.callback + '（提就提一句，别解释为什么想起）');
  // 体积计划：只给相对说法，绝不给字数 —— 用户明确要求过「不要弄对应挡位固定对应的字数要求」，
  // 而且档位上限在稳定前缀里由 LEN_HINT 管，这里只管「这一轮用掉多少」。
  if (d.length === 'short') L.push('· 这一条比平时更短：能一个词回就别写一句，能一句就别写两句。');
  else if (d.length === 'long') L.push('· 这一条可以写开：多给一点过程和反应 —— 照样不许为了长而凑。');
  if (d.withhold.length) {
    L.push('· **这几句你决定不说出口**：' + d.withhold.map(x => '「' + x + '」').join('、'));
    L.push('  不要说破、不要复述、不要用旁白交代。可以靠动作、停顿、语气泄一点 —— 也可以一点不泄。');
  }
  // 说破这件事只在这一轮有效，所以放在【现场】这一段，不进 psychePrompt：
  // psychePrompt 里那几件是"一直瞒着的"，写在一起会变成两份互相矛盾的说法。
  if (Array.isArray(d.revealSecret) && d.revealSecret.length) {
    L.push('· 这一轮你决定说破：' + d.revealSecret.map(x => '「' + x + '」').join('、'));
    L.push('  说破也要用你自己的说法 —— 别交代来龙去脉，别一次全说完，说完也不必解释。');
  }
  if (d.risk) {
    const R = {
      over_explain: '这一轮最容易犯的毛病是【解释自己】：会想把情绪说明白、把原因讲清楚。别讲，让你把话咽一半。',
      service_tone: '这一轮最容易犯的毛病是【客服腔】：会想总结对方的话、给建议、把话说完整。别。',
      repeat: '这一轮最容易犯的毛病是【复读】：会重复上一轮用过的句式和动作。换一个。',
      ooc: '这一轮最容易犯的毛病是【出戏】：会说你不会说的话。守住你的语气和知识范围。'
    };
    if (R[d.risk]) L.push('· ' + R[d.risk]);
  }
  if (!L.length) return '';
  return '# 你这一轮心里在发生什么\n（这是你脑子里的过程，不是要写出来的内容。别把下面任何一条直接说成台词。）\n' + L.join('\n');
}

/** 这一轮要不要跑判断。群聊 v1 不跑（见文件头）。 */
export function shouldDirect(o) {
  if (!o) return false;
  if (!o.apiKey) return false;
  // v2：群聊也跑这一层了。v1 的顾虑（"他"指代不定）靠 roster/target 解决：
  // 判断输入里明确写出"这一轮是 X 在回"，move/mood 就只作用在 X 身上。
  return true;
}

/**
 * 跑一次判断。
 *
 * @param {object} o
 * @param {string} o.stable      人设稳定前缀（与生成那趟逐字相同 —— 为了命中缓存）
 * @param {Array}  o.recent      最近的历史消息 [{role, content}]
 * @param {string} o.userText    他这一轮说的话（续写时为空）
 * @param {object} o.psyche      当前状态（已经 decay 过）
 * @param {{apiKey?: string, baseUrl?: string, provider?: string, model?: string, timeoutMs?: number}} o.api
 * @param {AbortSignal} [o.signal]
 * @param {Array<string>} [o.roster] v2：在场的人名（群聊点名用）
 * @param {string} [o.target]      v2：这一轮该谁说话（群聊里 move/mood 只作用在他身上）
 * @param {Array<string>} [o.plot] v0.5.7.1：用户给的「剧情方向」，这一轮的局面已经定好的部分
 * @param {string} [o.outline] v0.5.8.9：他确认过的「剧情小纲」（怎么演 / 到哪儿为止 / 别碰）。
 *   比 plot 更具体、更硬 —— 判断层的 reading / goal / move / beats 都要落在它划的范围里。
 * @param {string} [o.prevPose] v0.5.8.4：上一轮记下的位置/姿势。只作【提取的输入】，不进正文提示词。
 * @returns {Promise<object|null>} 归一后的判断结果；失败/被中断一律 null
 */
export async function runDirector(o) {
  const { stable, recent, userText, psyche, api, signal, roster, target, plot, outline, prevPose } = o || {};
  if (!api || !api.apiKey) return null;
  if (signal && signal.aborted) return null;

  const msgs = [];
  if (stable) msgs.push({ role: 'system', content: stable });
  for (const m of (recent || []).slice(-RECENT_N)) {
    const c = String(m && m.content || '').trim();
    if (!c) continue;
    msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: c });
  }
  if (userText && String(userText).trim()) msgs.push({ role: 'user', content: String(userText).trim() });
  // 状态块放在指令前面：先让她知道自己现在什么状态，再问"你怎么理解他这句"。
  //
  // ⚠️ omitWithheld（v0.5.6.2）：判断层不读「上一轮你咽回去了」那一行。
  //    实测（tmp/_exp-ring2.mjs，deepseek-chat 0.3，同一轮真实输入各跑 6 次）：
  //      · 带这一行（原措辞）      → withhold 6/6 逐字复读同一句
  //      · 只把措辞改成「已经过去了」→ 3/6 复读（减半，治不了）
  //      · 整行不给                → 0/6
  //    原因是这一行紧接着就要它再输出一遍 withhold —— 把答案摆在它面前，它就抄。
  //    状态的其它部分（情绪/关系/想要的/瞒着的）照旧带上，惯性没丢，丢的只是抄。
  const psyBlock = psychePrompt(psyche, { omitWithheld: true });
  // 群聊：明确"这一轮是谁在回"。没有这一句，判断会写成"几个人一起的反应"，
  // 而 move/mood 只能作用在一个人身上。
  let whoBlock = '';
  const rl = Array.isArray(roster) ? roster.filter(Boolean) : [];
  if (rl.length) {
    whoBlock = '# 这一轮是谁在回\n'
      + '现在这一轮是 ' + (target || '其中一个人') + ' 在回。'
      + '在场：' + rl.join('、') + '。\n'
      + '（下面的 move 和 mood 只作用在 ' + (target || '这个人') + ' 身上 —— 其他人这一轮只是旁听。）\n\n';
  }
  // 「剧情方向」（v0.5.7.1）：用户点 🧭 给的那一句。
  //
  // 在这之前它只进 buildTurnNote，也就是【只进正文那一趟】—— 判断层根本看不见。
  // 而判断层先定 reading / goal / move / beats，正文只能在那个框架里填字，
  // 于是「方向是动作就照做，方向是心理就当场被吃掉」：
  //   #18 方向「给他看身子」   → rd 读成「是嫌吾头发滴水」        → 没做
  //   #40 方向「她不明白」     → rd 读成「他拿这副样子堵吾的嘴」  → 接着问
  // 方向一旦冲突，reading 赢 —— 它排在 goal 和 beats 前面，还是以
  // 「你从他样子上读到的」这种确定口气写进去的。
  //
  // ⚠️ 措辞用「已经成立的事实」，不用「作者给的走向」（会让她意识到自己在被写），
  //    也不用「这一轮会这样走」（会被当成预告，等它发生）。
  //    plot 里两类内容都有：「她不明白为什么…」（她现在的心境）和「他晕过去了」
  //    （已经发生的事）——「已经成立的事实」两类都装得下。
  // ⚠️ 不动 stable：判断调用与生成调用的人设前缀必须逐字相同，否则缓存全废。
  let plotBlock = '';
  const pl = (Array.isArray(plot) ? plot : []).map(x => String(x == null ? '' : x).trim()).filter(Boolean);
  if (pl.length) {
    plotBlock = '# 这一轮的局面\n'
      + pl.join('；') + '\n'
      + '（这不是台词，是这一轮已经成立的事实。你的 reading 必须从这里读，'
      + '不许换成别的理解；你想干什么、这一轮怎么接，都往这个方向走。）\n\n';
  }
  // 「剧情小纲」（0.5.8.9）：他确认过的三条安排。
  //
  // 为什么必须喂给判断层：实测的「B 型偏」就发生在这一步 ——
  //   方向传达到了，判断层却自己多规划一步（goal / beats / move），
  //   正文再照着判断走，于是小纲注入了等于没注入。
  // 顺序上放在「剧情方向」之后（更具体、更靠后 → 权重更高），
  // 并明写「别越过它再往前推一步」—— 这是治那类偏最直接的一句。
  //
  // ⚠️ 措辞仍然不说「作者安排的」：判断层是她的脑子，不是编剧的脑子。
  //    写成「他确认过的安排」= 她知道自己被要求往这走，但不知道自己在被写。
  let outlineBlock = '';
  const ol = String(outline == null ? '' : outline).trim();
  if (ol) {
    outlineBlock = '# 他这一轮已经定好的安排\n'
      + ol + '\n'
      + '（这是他确认过的安排，比上面那个方向更具体：\n'
      + '「到哪儿为止」写的是戏停在哪，「别碰」写的是不许出现的东西。\n'
      + '你的 reading / goal / move / beats 都落在它划的范围里 —— '
      + '不要越过它再自己往前推一步；多推的那一步，往往就是这出戏崩掉的地方。\n'
      + '但它只改「发生什么」，不改你怎么写。）\n\n';
  }
  // 「上一轮你在哪」（0.5.8.4）：姿势的惯性。
  //
  // 为什么必须给：不给的话它每轮都从聊天记录重新猜一个位置，而它猜出来的东西要写进
  // 正文提示词 —— 于是同一场戏里她一会儿在沙发边、一会儿在门口。给了之后指令里
  // 要求「没动就照抄」，位置才会跟着剧情一点点挪。
  //
  // ⚠️ 这是【上一轮】的值，可能已经过时（这一轮聊天记录里她走了）。
  //    所以这一块只进【判断调用】，不进正文 ——
  //    过时的位置一旦进正文，就是「她明明站着，提示词说她躺着」那个病本身。
  //
  // ⚠️ 0.5.8.10 改了一句措辞，因为原来那句是【危险授权】：
  //    原文是「……已经动过了，就以聊天记录为准，改过来」。
  //    可这一层只看得到最近 8 条（RECENT_N）—— 它「没看到」不等于「没动过」，
  //    于是它会把一个还在的槽（门口搁着的衣裳）当成过期的清掉。
  //    现在改成【只有明确写了变了才改】，其余一律照抄：
  //    「挂着旧状态」比「提前丢掉」好得多 —— 提前丢掉就是 #110 那个病本身
  //    （门口明明有两叠干净衣裳，她还在为「没有衣服穿」发愁）。
  let poseBlock = '';
  const _pp = String(prevPose == null ? '' : prevPose).trim();
  if (_pp) {
    poseBlock = '# 上一轮记下的样子\n'
      + _pp + '\n'
      + '（这是上一轮记下的，一个槽一个槽地看：\n'
      + '聊天记录里【明确写了】某一项变了（穿上了、拿走了、用完了、换地方了），才改那一项；\n'
      + '聊天记录里【没提】到的，原样照抄那几个字，一个字都别改 —— \n'
      + '你没看到不等于没发生。上一轮有、这一轮没提到的，也要留着，不要顺手清掉。）\n\n';
  }
  // 顺序：局面 → 状态 → 谁在回 → 指令。
  // 先把「这一轮是什么」定死，再给「我此刻是什么状态」，最后才问「你怎么读」。
  // 反过来（状态在前）等于先塞一个待完成的目标、再告诉她局面变了 ——
  // 模型容易读成「我想问明白，可局面是她开始怀疑自己」，两个意图互相拉扯。
  msgs.push({ role: 'system', content: plotBlock + outlineBlock + (psyBlock ? psyBlock + '\n\n' : '') + poseBlock + whoBlock + ASK });

  let out = '';
  try {
    out = await onceChat({
      purpose: 'director',   // R45 用量账本（charId 由 app.js 的 sink 兜到当前角色）
      apiKey: api.apiKey,
      baseUrl: api.baseUrl,
      provider: api.provider,
      model: api.model,
      messages: msgs,
      // 低温：这一步要的是判断，不是发挥。同一个场景两次跑出两个相反的理解，会很割裂。
      temperature: 0.3,
      maxTokens: DIRECTOR_MAX_TOKENS,
      // 关思考：这是"给一段文本、只输出 JSON"的活，打开思考会把 700 上限烧穿
      // （api.js onceChat 头部的注释记着实测：content 空串、JSON 全在 reasoning_content）。
      noThink: true,
      // 判断是用来帮忙的，不是用来卡人的：20 秒拿不到就退回老路径。
      // （onceChat 默认 90 秒 —— 手机上遇到慢网会让用户盯着转圈，
      //   这个代价比「这一轮没有内心戏」大得多。）
      timeoutMs: Number(api.timeoutMs) || 20000,
      // 跟着这一轮一起断（同独白那一趟）：不然点停止后 busy 还要挂满 20 秒。
      signal: signal || null
    });
  } catch (err) {
    console.warn('[director] 判断失败，这一轮退回老路径：' + ((err && err.message) || err));
    return null;
  }
  const raw = parseDirector(out);
  if (!raw) {
    console.warn('[director] 输出不是 JSON，这一轮退回老路径：' + String(out).slice(0, 120));
    return null;
  }
  return normalizeDirector(raw);
}
