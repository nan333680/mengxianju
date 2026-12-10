// 流式阶段的富渲染（0.5.9.15，Q3）。
//
// 验的是 streamInnerHtml：成对的星号要变成内心层，落单的星号要【看不见】，
// 文本里的 < & 必须被转义（这条最要紧 —— 它直接把模型输出送进 innerHTML）。
//
// 同样不开浏览器：这个函数是纯字符串变换，从 app.js 里把那段源码抠出来跑就够了。
import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(R, 'www', 'js', 'app.js'), 'utf8');

const fnAt = src.indexOf('function streamInnerHtml(s) {');
const startAt = src.indexOf('const INNER_RE = ');
const endMark = 'return out;\n}';
const endAt = src.indexOf(endMark, fnAt);
if (startAt < 0 || fnAt < 0 || endAt < 0) { console.log('锚点没找到：streamInnerHtml 那段被改动过，回来改这里'); process.exit(1); }
const code = src.slice(startAt, endAt + endMark.length);

// esc 用 app.js 里那份的同一套规则（注入进来，不重复实现）
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const streamInnerHtml = new Function('esc', code + '\nreturn streamInnerHtml;')(esc);

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); } };

const EM = '<em class="inner-thought">';

// —— 成对的星号 -> 内心层 ——
let h = streamInnerHtml('她低下头。*我其实不想去*');
t('成对星号包成 inner-thought', h.includes(EM + '我其实不想去</em>'), h);
t('内心层左右的原文本还在', h.startsWith('她低下头。'), h.slice(0, 20));

// —— 落单的星号不许出现在屏幕上 ——
h = streamInnerHtml('她低下头。*我其实还');
t('未闭合的星号不显示', !h.includes('*'), h);
t('未闭合时那段文字照常显示', h.includes('我其实还'), h);
h = streamInnerHtml('*');
t('只有一个星号时屏幕上什么都没有', h === '', JSON.stringify(h));

// —— XSS：模型输出直接进 innerHTML，必须转义 ——
h = streamInnerHtml('<img src=x onerror=alert(1)>');
t('尖括号被转义，不会变成标签', h.includes('&lt;img') && !h.includes('<img'), h);
h = streamInnerHtml('a & b');
t('& 被转义', h.includes('&amp;'), h);
h = streamInnerHtml('*<script>x</script>*');
t('内心层里面的尖括号也被转义', h.includes(EM + '&lt;script&gt;x&lt;/script&gt;</em>'), h);

// —— 多个内心层 ——
h = streamInnerHtml('*一*中间*二*');
t('多个内心层都渲染', (h.match(/inner-thought/g) || []).length === 2, h);

// —— 双星号不是内心层（markdown 加粗，提示词里禁止）——
h = streamInnerHtml('**加粗**');
t('双星号不渲染成内心层', !h.includes(EM), h);
t('双星号也不许露在屏幕上', !h.includes('*'), h);

// —— 换行保留（.bub 是 pre-wrap）——
h = streamInnerHtml('第一行\n第二行');
t('换行原样保留', h.includes('\n'), JSON.stringify(h));

// —— 空输入 ——
t('空串不炸', streamInnerHtml('') === '' && streamInnerHtml(null) === '', JSON.stringify(streamInnerHtml(null)));

// —— 守着「流式真的走这条路」——
// 光有上面那些用例不够：它们只证明函数本身对。函数对了但绘制处还是写 textContent，
// 用户看到的仍然是纯文本，跳变一点没变 —— 那是最容易发生的一种"假绿"。
t('流式绘制用的是 innerHTML（不是 textContent）',
  src.includes('_paintEl.innerHTML = _paintHtml') && !src.includes('_paintEl.textContent = _paint'));

console.log('');
console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
