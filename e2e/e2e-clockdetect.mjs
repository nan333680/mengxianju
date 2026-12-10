// 剧情时间检测（detectClock）的规则测试。
//
// 为什么不去点界面：detectClock 是模块内部的纯函数，页面里没有暴露。
// 这里直接从 app.js 里把它那段源码抠出来，注入一份模拟的 clockState / S / DEFAULTS 跑，
// 一个浏览器都不用开 —— 八条验收全是「给一段文本、看返回什么」的形式，本来就该这么测。
//
// ⚠️ 抠源码靠两个锚点（const RECALL_RE = ... 到最后那句 return）。
//    改 detectClock 时如果动了这两处，这条测试会当场红 —— 那是提醒你回来改锚点，
//    不是测试坏了。
import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..');
const APP = path.join(R, 'www', 'js', 'app.js');
const src = fs.readFileSync(APP, 'utf8');

const START = 'const RECALL_RE = ';
const END = 'return Object.keys(out).length ? out : null;\n}';
const i0 = src.indexOf(START);
const i1 = src.indexOf(END);
if (i0 < 0 || i1 < 0) { console.log('锚点没找到：detectClock 那段被改动过，回来改 START/END'); process.exit(1); }
const code = src.slice(i0, i1 + END.length);

// 真实默认值，别在测试里另抄一份 —— 抄一份就成了第二真相源
const DEFAULTS = { clockRanges: {
  dawn: [0, 5], morning: [5, 9], forenoon: [9, 11], noon: [11, 13],
  afternoon: [13, 17], evening: [17, 19], night: [19, 23], lateNight: [23, 24],
} };
const S = { clockRanges: DEFAULTS.clockRanges, clockMode: false };
const isRealClock = () => false;

const make = new Function('S', 'DEFAULTS', 'isRealClock', 'initial', [
  'let clockState = initial;',
  code,
  'return { detectClock, stripRecall, jumped: () => _clockJumped, setClock: (c) => { clockState = c; } };',
].join('\n'));

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); } };

/** 一轮检测：设好当前时间 -> 跑 -> 拿返回 + 跨天标志 */
const run = (text, clock) => {
  const api = make(S, DEFAULTS, isRealClock, clock);
  const out = api.detectClock(text);
  return { out, jumped: api.jumped() };
};
const base = () => ({ day: 1, phase: 'afternoon', hour: 15, minute: 0, sec: 0, season: 'autumn', weather: 'clear', locked: false });

// —— 验收 1：第二天 -> 加一天、早上、钟点对齐 ——
let r = run('（第二天）', base());
t('「（第二天）」加一天', r.out && r.out.day === 2, JSON.stringify(r.out));
t('「（第二天）」时段是 morning', r.out && r.out.phase === 'morning', JSON.stringify(r.out));
t('「（第二天）」钟点是 5 点（morning 起点）', r.out && r.out.hour === 5, JSON.stringify(r.out));
t('「（第二天）」分秒清零', r.out && r.out.minute === 0 && r.out.sec === 0, JSON.stringify(r.out));
t('「（第二天）」标成跨天', r.jumped === true, String(r.jumped));

// —— 验收 2：第二天晚上 -> 钟点必须是 night 起点，不是 08:00 ——
r = run('（第二天晚上）', base());
t('「（第二天晚上）」加一天', r.out && r.out.day === 2, JSON.stringify(r.out));
t('「（第二天晚上）」时段是 night', r.out && r.out.phase === 'night', JSON.stringify(r.out));
t('「（第二天晚上）」钟点是 19 点（不是 8 点）', r.out && r.out.hour === 19, JSON.stringify(r.out));

// —— 验收 3：第二天清晨 -> 只能加一天，不能被 phase 再判一次 ——
r = run('（第二天清晨）', base());
t('「（第二天清晨）」只加一天（不是两天）', r.out && r.out.day === 2, JSON.stringify(r.out));

// —— 验收 4：只换时段，不动天 ——
r = run('（傍晚）', base());
t('「（傍晚）」时段是 evening', r.out && r.out.phase === 'evening', JSON.stringify(r.out));
t('「（傍晚）」钟点 17 点', r.out && r.out.hour === 17, JSON.stringify(r.out));
t('「（傍晚）」天数不动', r.out && r.out.day === undefined, JSON.stringify(r.out));
t('「（傍晚）」不算跨天', r.jumped === false, String(r.jumped));

// —— 验收 5：回忆截断，前面的「晚上」要留下 ——
r = run('（晚上）他想起早上的事', base());
t('回忆词之后的「早上」不生效', r.out && r.out.phase === 'night', JSON.stringify(r.out));
t('回忆词之前的「晚上」仍然生效', r.out && r.out.hour === 19, JSON.stringify(r.out));

// —— 验收 6：整条都是回忆 -> 一个字都不推 ——
r = run('记得那年冬天，我们一起堆雪人', base());
t('整条是回忆 -> 不推', r.out === null, JSON.stringify(r.out));

// —— 验收 7：没有钟点时不做比大小，只补起点 ——
r = run('（清晨）', { day: 1, phase: 'afternoon', hour: null, minute: 0, sec: 0, season: 'autumn', weather: 'clear', locked: false });
t('hour=null 时时段照样推', r.out && r.out.phase === 'morning', JSON.stringify(r.out));
t('hour=null 时钟点补成 5 点', r.out && r.out.hour === 5, JSON.stringify(r.out));
t('hour=null 时不跨天', r.out && r.out.day === undefined && r.jumped === false, JSON.stringify(r.out) + '|' + r.jumped);

// —— 验收 8：只变天气 -> 钟点一个字不动 ——
r = run('（下雪了）', base());
t('只变天气时返回 weather', r.out && r.out.weather === 'snow', JSON.stringify(r.out));
t('只变天气时【不】返回钟点', r.out && !('hour' in r.out), JSON.stringify(r.out));

// —— 取「最后出现」而不是「第一个命中」——
r = run('早上她做了饭，晚上她走了', base());
t('同一段里两个时段 -> 取最后出现的 night', r.out && r.out.phase === 'night', JSON.stringify(r.out));

// —— 回忆词后面的跨天词也不能算 ——
r = run('（第二天）她想起昨晚的话', base());
t('「第二天」在回忆词之前 -> 仍然加一天', r.out && r.out.day === 2, JSON.stringify(r.out));

// —— 钟点已经在目标时段里 -> 不跨天、不动钟点 ——
r = run('（傍晚）', { day: 1, phase: 'evening', hour: 17, minute: 33, sec: 10, season: 'autumn', weather: 'clear', locked: false });
t('已在 evening 区间说「傍晚」-> 什么都不推', r.out === null, JSON.stringify(r.out));
r = run('（傍晚）', { day: 1, phase: 'night', hour: 17, minute: 33, sec: 10, season: 'autumn', weather: 'clear', locked: false });
t('17:33 说「傍晚」不能跨天', !r.jumped, JSON.stringify(r.out) + '|' + r.jumped);

// —— 钟点倒退 = 跨天 ——
r = run('（清晨）', { day: 1, phase: 'night', hour: 20, minute: 0, sec: 0, season: 'autumn', weather: 'clear', locked: false });
t('20 点说「清晨」-> 跨天', r.out && r.out.day === 2, JSON.stringify(r.out));
t('20 点说「清晨」-> 钟点回到 5 点', r.out && r.out.hour === 5, JSON.stringify(r.out));

// —— 引号里的台词不推（0.5.8.6 起台词在引号里）——
// R32 实测：63 条回复里 5 处时间词，4 处在引号里，全都该推成"不推"。
r = run('“今晚你就在这儿待一宿。”她把被子铺好。', base());
t('引号里的「今晚」不推', r.out === null, JSON.stringify(r.out));
r = run('“第二天再说吧。”她低下头。', base());
t('引号里的「第二天」不推', r.out === null, JSON.stringify(r.out));
r = run('“明天我一早就走。”', base());
t('整条都是台词 -> 不推', r.out === null, JSON.stringify(r.out));
r = run('她推开门。（第二天一早）', base());
t('引号外的叙述 + 括号内容照样推', r.out && r.out.day === 2, JSON.stringify(r.out));

// —— 她真实写过的那句（没有括号，R32 里的实测数据）——
r = run('夜里的竹林比来的时候冷', base());
t('真实句子「夜里的竹林」-> night', r.out && r.out.phase === 'night', JSON.stringify(r.out));
t('真实句子 -> 钟点 19 点', r.out && r.out.hour === 19, JSON.stringify(r.out));

console.log('');
console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
