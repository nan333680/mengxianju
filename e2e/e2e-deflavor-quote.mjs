// e2e-deflavor-quote.mjs —— 去味把中文双引号吃掉（0.5.9.27 / R49）
//
// 现象：台词丢了闭引号，有时还并段。
// 根因（deflavor.js）：mergeOpen 的配对集只认（(「『 和 ）)」』，而 App 要求的台词格式是
//   U+201C/U+201D（persona.js:432 的 LQ/RQ）。splitSentences 按「。」切句，
//   「“我在这儿。”」切成「“我在这儿。」+「”」，孤立的 ” 到 :231 被 ORNAMENT 判成装饰符号、
//   整段删掉 —— 那个换行也跟着没了，于是两段并成一段。
//
// ⚠️ 门槛：四处调用点（app.js:9428 / :10539 / :10954 / :10972）都是
//   `hits.length && text.trim()` 才采用返回值。所以这个 bug 只在【这条消息里另有一处命中】
//   时才会真的落库/落气泡 —— 断言必须复刻这道门槛，否则测出来的「影响面」是错的。
//   （第 8 条就是钉这件事的。）
//
// 修法三处：:121 配对集 / :138 EMPTY_QUOTE / :134 LEAD_PUNCT，缺一处就换个样子坏。
import { deflavor, deflavorFor } from '../www/js/deflavor.js';

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); }
};

const M = { model: 'deepseek-flash' };
// 复刻调用点的门槛：洗完变空、或者一条规则都没命中，都退回原文。
const adopt = (src) => {
  const r = deflavorFor(src, M);
  return (r.hits.length && r.text.trim()) ? r.text : src;
};
const show = (s) => JSON.stringify(s);

console.log('=== 1. 一条命中的消息里，别处的台词也要保住 ===');
// 第三行「（她顿了顿。）」是命中源；前两行是本来完全正常的台词 + 叙述。
const A = '“我在这儿。”\n她抬起头。\n（她顿了顿。）';
const a = adopt(A);
t('闭引号还在', (a.match(/\u201d/g) || []).length === 1, show(a));
t('换行还在（没有并段）', a.includes('\n'), show(a));
t('命中的那句照旧被删干净', !a.includes('顿了顿') && !a.includes('（'), show(a));

console.log('');
console.log('=== 2. 只补配对集还不够：不留空引号对 ===');
// 认输规则删掉台词内容，剩下的是「一对空的中文双引号 + 句号」。
const B = '“我认了。”她低下头。';
const b = adopt(B);
t('结果是「她低下头。」', b === '她低下头。', show(b));
t('没有留下空的 “”', !b.includes('\u201c') && !b.includes('\u201d'), show(b));

console.log('');
console.log('=== 3. 句首逗号：LEAD_PUNCT 也要认左引号 ===');
const C = '“我认了，随你吧。”';
const c = adopt(C);
t('结果是「“随你吧。”」', c === '“随你吧。”', show(c));
t('引号一对，没有「“，」', (c.match(/\u201c/g) || []).length === 1 && (c.match(/\u201d/g) || []).length === 1, show(c));

console.log('');
console.log('=== 4. 嵌套 / 多句 / 两段 / 角引号：不能被修过头 ===');
const D = adopt('“他说“喂”就走了。”\n（她顿了顿。）');
t('嵌套双引号完整', D === '“他说“喂”就走了。”', show(D));
const E = adopt('“我在这儿。你来了。”\n（她顿了顿。）');
t('一段台词里好几句：引号仍然只一对', E === '“我在这儿。你来了。”', show(E));
const F = adopt('“我在这儿。”\n“你来了。”\n（她顿了顿。）');
t('两段台词各自完整', F === '“我在这儿。”\n“你来了。”', show(F));
const G = adopt('「我在这儿。」\n（她顿了顿。）');
t('角引号那套没被牵连', G === '「我在这儿。」', show(G));

console.log('');
console.log('=== 5. 门槛这条口径本身就是被测对象 ===');
// ⚠️ 这条是给后来人看的：没有命中时，返回值再坏也不会被采用（四处调用点都这么写）。
//    所以「影响面只有命中的那些消息」不是猜测，是这道门槛决定的。
const H = adopt('“我在这儿。”');
t('没命中时采用值就是原文（一个字没动）', H === '“我在这儿。”', show(H));
// 同一句直接调 deflavorFor：修的是解析层，不是靠门槛兜住的 —— 所以 raw 也必须是对的。
// （这条和上一条一起说明「修在源头、门槛只管影响面」。）
t('raw deflavorFor 也不再吃闭引号', deflavorFor('“我在这儿。”', M).text === '“我在这儿。”',
  show(deflavorFor('“我在这儿。”', M).text));

console.log('');
console.log('=== 6. 括号残骸该删空仍然删空（不经过门槛，看 raw）===');
// ⚠️ 不能断「采用值」—— 洗完是空串，门槛会退回原文，那条断言会永远绿。
t('deflavor(（她顿了顿。）) 返回空串', deflavor('（她顿了顿。）').text === '', show(deflavor('（她顿了顿。）').text));

console.log('');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
