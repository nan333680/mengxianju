// e2e-format.mjs —— 0.5.9.25 的格式解析层（纯 Node，不起浏览器）
//
// 覆盖 R47 的项 3 / 项 6 / 项 7：
//   项 3  单字 key 必须落在中文字边界上（410 图鉴世界书误命中）
//   项 6  5 处解析函数先剥【星号】再抽引号
//   项 7  5 处的格式判据从「有没有引号」换成「有没有括号」
//
// 为什么不起浏览器：这 6 个函数都是纯文本函数，起 Chrome 只会让它慢十倍。
// ⚠️ 但断言的对象必须是【产品里那份实现】——
//   · ttsClean：用 new Function 抠（和 e2e-star.mjs:43-46 同一个窗口：INNER_RE → toast + ttsClean）
//   · 其余：readCode 剥注释后按函数名抠，或者直接 import 产品模块
//   一律不抄一份实现 —— 抄出来的那份绿了，产品那份坏了也看不见。

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readCode } from './e2e-src.mjs';
import { narrationOnly } from '../www/js/scene.js';

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); }
};

const APP = fileURLToPath(new URL('../www/js/app.js', import.meta.url));
const CLICHE = fileURLToPath(new URL('../www/js/cliche.js', import.meta.url));
const rawApp = fs.readFileSync(APP, 'utf8');
const codeApp = readCode(APP);
const codeCliche = readCode(CLICHE);

/** 从源码里抠出一个顶层 function（按大括号配平） */
function cut(src, mark) {
  const i = src.indexOf(mark);
  if (i < 0) throw new Error('源码里找不到 ' + mark);
  let depth = 0, started = false, end = -1;
  for (let k = src.indexOf('{', i); k < src.length; k++) {
    if (src[k] === '{') { depth++; started = true; }
    else if (src[k] === '}') { depth--; if (started && depth === 0) { end = k + 1; break; } }
  }
  if (end < 0) throw new Error('括号没配平：' + mark);
  return src.slice(i, end);
}

// ── 一、单字 key 必须在中文边界上（项 3）─────────────────────────────────
console.log('=== 1. 世界书单字 key（项 3）===');
const hitKeys = new Function(cut(codeApp, 'function hitKeys(') + '; return hitKeys;')();
t('单字「神」不在「神社」里命中', hitKeys(['神'], '她去神社了') === false);
t('单字「神」在「神。」里命中', hitKeys(['神'], '神。') === true);
t('单字「心」不在「秦心」里命中', hitKeys(['心'], '秦心在等人') === false);
t('单字「紫」不在「紫色的裙子」里命中', hitKeys(['紫'], '紫色的裙子') === false);
t('两字「生气」照旧命中（合法用法一个字没动）', hitKeys(['生气'], '他生气了') === true);
t('两字「山姥」照旧命中', hitKeys(['山姥'], '山姥来了') === true);
t('单字符非汉字「⑨」照旧子串匹配', hitKeys(['⑨'], '⑨很笨') === true);
t('多 key 里只要有一个命中就算命中', hitKeys(['神社', '神'], '去神社') === true);
t('不是靠 wholeWords 修的（它对中文本来就没生效）', hitKeys(['神'], '她去神社了', { wholeWords: true }) === false);

// ── 二、ttsClean：星号里的东西不念（项 6 / 项 7）──────────────────────────
console.log('=== 2. ttsClean ===');
const b1 = rawApp.slice(rawApp.indexOf('const INNER_RE'), rawApp.indexOf('function toast('));
const t1 = rawApp.slice(rawApp.indexOf('function ttsClean'), rawApp.indexOf('/** 读一段字'));
const ESC = 'const esc = (s) => String(s ?? \'\').replace(/[&<>"\']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",\'"\':"&quot;","\'":"&#39;"}[c]));';
// eslint-disable-next-line no-new-func
const ttsClean = new Function(ESC + b1 + t1 + '; return ttsClean;')();
const T = (x) => ttsClean(x);
t('星号里带引号的心声一个字都不念', T('*“他今天第三次看手机了。”*') === '', JSON.stringify(T('*“他今天第三次看手机了。”*')));
t('星号里不带引号的心声也不念（0.5.3.4 起就对）', T('*心里话不带引号。*') === '');
t('新格式（无括号）念引号里的台词', T('他别开眼。“走吧。”').includes('走吧'), JSON.stringify(T('他别开眼。“走吧。”')));
t('新格式不念引号外的叙述', !T('他别开眼。“走吧。”').includes('别开眼'));
t('老格式（有括号）仍然念到台词', T('（她低头）“走吧。”').includes('走吧'));
t('叙述 + 星号心里话：叙述照念、心里话不念',
  T('他站在门口。*我其实想让她停下*').includes('门口')
  && !T('他站在门口。*我其实想让她停下*').includes('停下'),
  JSON.stringify(T('他站在门口。*我其实想让她停下*')));

// ── 三、narrationOf：老格式取括号、新格式挖引号（项 6 / 项 7）────────────
console.log('=== 3. narrationOf ===');
const narrationOf = new Function(cut(codeApp, 'function narrationOf(') + '; return narrationOf;')();
t('老格式（有括号）取括号里当叙述', narrationOf('（她把伞收起来）回来啦。').includes('把伞收起来'));
t('老格式不把括号外的台词当叙述', !narrationOf('（她把伞收起来）回来啦。').includes('回来啦'));
t('新格式（无括号）挖掉引号留下叙述', narrationOf('他别开眼。“走吧。”').includes('别开眼'));
t('新格式不把引号里的台词当叙述', !narrationOf('他别开眼。“走吧。”').includes('走吧'));
t('星号里的心里话不进叙述', !narrationOf('*“我心里发慌”*他别开眼。').includes('发慌'));

// ── 四、narOf（cliche 的动作惯性）（项 6 / 项 7）─────────────────────────
console.log('=== 4. narOf ===');
const PAREN_RE = /[（(]([^）)]*)[）)]/g;
const QUOTE_RE = /[“”][^“”]*[“”]/g;
const narOf = new Function('PAREN_RE', 'QUOTE_RE', cut(codeCliche, 'function narOf(') + '; return narOf;')(PAREN_RE, QUOTE_RE);
t('星号里的心里话不算动作惯性（带引号也不挖走整句）', !narOf('*“我心里发慌”*他别开眼。').includes('发慌'));
t('星号外的叙述还在', narOf('*“我心里发慌”*他别开眼。').includes('别开眼'));
t('老格式取括号里的动作', narOf('（她把伞收起来）回来啦。').includes('把伞收起来'));
t('新格式挖掉引号留叙述', narOf('他别开眼。“走吧。”').includes('别开眼') && !narOf('他别开眼。“走吧。”').includes('走吧'));

// ── 五、narrationOnly（scene 的旁白判定）─────────────────────────────────
console.log('=== 5. narrationOnly ===');
t('星号里的心声不算旁白（先剥星号）', !narrationOnly('*“我心里发慌”*他靠过来。').includes('发慌'));
t('星号外的旁白还在', narrationOnly('*“我心里发慌”*他靠过来。').includes('他靠过来'));
t('引号里的台词照旧剥掉', !narrationOnly('“走吧。”他靠过来。').includes('走吧'));

// ── 六、buildBlankFallback：不把心里话当成他说出口的（项 6 / 项 7）────────
console.log('=== 6. buildBlankFallback ===');
const buildBlankFallback = new Function(cut(codeApp, 'function buildBlankFallback(') + '; return buildBlankFallback;')();
const past = [{ role: 'assistant', content: '（她把伞搁在门边）“进来吧。”' }];
const bf = (x) => String(buildBlankFallback(x, past));
t('星号里带引号的心声不被当成他说出口的', !bf('*“我其实想让她停下”*').includes('停下'), JSON.stringify(bf('*“我其实想让她停下”*')));
t('真说出口的（引号里）仍然接住', bf('“我其实想让她停下”').includes('停下'), JSON.stringify(bf('“我其实想让她停下”')));

// ── 七、5 处都内联了剥星号（防止以后只改一处）──────────────────────────
console.log('=== 7. 五处一致性（源码）===');
const STAR = 'replace(/\\*[^*]+\\*/g';
const spots = [
  ['ttsClean', t1],
  ['narrationOf', cut(codeApp, 'function narrationOf(')],
  ['buildBlankFallback', cut(codeApp, 'function buildBlankFallback(')],
  ['narOf', cut(codeCliche, 'function narOf(')],
  ['narrationOnly', fs.readFileSync(fileURLToPath(new URL('../www/js/scene.js', import.meta.url)), 'utf8')],
];
for (const [name, body] of spots) {
  t(name + ' 里有剥星号', body.includes(STAR));
}

console.log('');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
