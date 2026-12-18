// e2e-followkeys.mjs — 「描写档位」三态键（descLevel / detailDrive）端到端回归（v0.3.1）
//
// 背景：这两个键是"不写 = 跟随全局"，但机制补上之前编辑页把当时生效的值写进了角色，
// 而 effSettings 角色值优先 —— 于是设置页改这两个档位对老角色【零效果】。
// 本套件覆盖三条能证伪的路径：
//   1) 启动迁移：老角色身上的快照被清掉，原值留档
//   2) 迁移之后，改全局档位对该角色【真的生效】（发真实请求，看 system 提示词）
//   3) 三条写入路径（编辑页保存 / 广播 / 导入卡）+ 空库边界（源码契约）
import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
import { readCode } from './e2e-src.mjs';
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
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };

let lastSys = '';
await page.setRequestInterception(true);
page.on('request', req => {
  const u = req.url();
  if (u.includes('deepseek') || u.includes('/chat/completions')) {
    if (req.method()==='OPTIONS') { req.respond({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}}); return; }
    const b = JSON.parse(req.postData()||'{}');
    // v0.5.9.34 状态 v2：回复后多了一趟 post-state（不含正文/表达方式那段）——
    // lastSys 只认【正文那趟】，别被那趟状态卡请求覆盖（旧代码看的是最后一个请求）。
    if (!(b.messages||[]).some(m => String(m.content||'').includes('只记一样东西'))) lastSys = (b.messages||[]).map(m=>m.content||'').join(String.fromCharCode(10));
    if (b.stream) {
      const pl='data: '+JSON.stringify({choices:[{delta:{content:'好。'}}]})+String.fromCharCode(10,10)+'data: [DONE]'+String.fromCharCode(10,10);
      req.respond({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'text/event-stream',body:pl}); return;
    }
    req.respond({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({choices:[{message:{content:'[]'}}]})}); return;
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

const getChar = (id) => page.evaluate(async (cid) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => o.onsuccess = () => r(o.result));
  const v = await new Promise(r => { const q = db.transaction('characters').objectStore('characters').get(cid); q.onsuccess = () => r(q.result); });
  db.close(); return v || null;
}, id);

const gotoChar = async (name) => {
  await page.evaluate((n) => { const c=[...document.querySelectorAll('#char-list .char-card')].find(x=>x.textContent.includes(n)); if(c)c.click(); }, name);
  await sleep(800);
};

const sendOne = async (text) => {
  await page.evaluate((s) => { const i=document.getElementById('input'); i.value=s; i.dispatchEvent(new Event('input',{bubbles:true})); }, text);
  await page.evaluate(() => document.getElementById('btn-send').click());
  for (let i=0;i<25;i++){ await sleep(300); const b=await page.$eval('#btn-stop',e=>!e.classList.contains('hidden')).catch(()=>false); if(!b) break; }
  await sleep(600);
};

await page.goto('http://127.0.0.1:'+port+'/index.html', { waitUntil:'networkidle0' });
await sleep(900);

console.log('=== 1. 启动迁移：老角色身上的描写档位快照被清掉 ===');
{
  await putDB('characters', { id:'c-fk', name:'档位迁移', avatar:null, greeting:'（她抬眼看你）',
    persona:'你是一个测试角色，说话简短。', createdAt:Date.now(),
    longMemory:false, splitMessages:false, descLevel:'high', detailDrive:'rich' });
  const before = await getChar('c-fk');
  t('造数成功：角色带 descLevel/detailDrive', before.descLevel==='high' && before.detailDrive==='rich');
  await page.reload({ waitUntil:'networkidle0' }); await sleep(1300);
  const after = await getChar('c-fk');
  console.log('   迁移后: ' + JSON.stringify({ descLevel: after.descLevel, detailDrive: after.detailDrive }));
  t('迁移清掉了 descLevel', after.descLevel === undefined);
  t('迁移清掉了 detailDrive', after.detailDrive === undefined);
  t('角色本身还在', !!after && after.name === '档位迁移');
  const bk = await getDB('kv', 'followKeysBackup:v0.3.1');
  console.log('   留档: ' + JSON.stringify(bk && bk.v));
  t('原值留档了', !!bk && bk.v && bk.v['c-fk.descLevel'] === 'high' && bk.v['c-fk.detailDrive'] === 'rich');
  const st = await getDB('kv', 'settings');
  t('迁移标记已落库', !!st && st.v && st.v.followKeysMigrated === true);
}

console.log('');
console.log('=== 2. 迁移之后，改全局档位对该角色真的生效 ===');
{
  // ⚠️ 取值必须是 UI 真给的档：DESC_PRESETS 只有 off/low/mid/high（v0.3.1 核对），
  //    写 'max' 会落到 persona.js 的 DESC_HINT[x] || DESC_HINT.mid 兜底上去 —— 测了个寂寞。
  //    detailDrive 才有 max（DRIVE_PRESETS）。
  const st = await getDB('kv', 'settings');
  st.v.descLevel = 'off';
  st.v.detailDrive = 'off';
  // 本套件要走到【真实请求】才会产生 system 提示词 —— 没有 Key 时 send 直接被拦，
  // lastSys 恒为空，断言会假失败（实测踩到）。
  st.v.apiKey = 'sk-test';
  st.v.baseUrl = st.v.baseUrl || 'https://api.deepseek.com';
  await putDB('kv', st);
  await page.reload({ waitUntil:'networkidle0' }); await sleep(1100);
  await gotoChar('档位迁移');
  await sendOne('测试描写档 off');
  const sysOff = lastSys;
  console.log('   off：提示词长度 ' + sysOff.length);
  t('全局 off 时该角色没有描写档约束',
    sysOff.length > 0 && !sysOff.includes('硬上限：每个括号内不超过') && !sysOff.includes('三段式'));

  const st2 = await getDB('kv', 'settings');
  st2.v.descLevel = 'high';
  st2.v.detailDrive = 'max';
  await putDB('kv', st2);
  await page.reload({ waitUntil:'networkidle0' }); await sleep(1100);
  await gotoChar('档位迁移');
  await sendOne('测试描写档 high');
  const sysHi = lastSys;
  console.log('   high+max：提示词长度 ' + sysHi.length);
  // ⚠️ 断言反转（v0.5.3.4，三通道）：descLevel / detailDrive 两个档位【已冻结】。
  // 它们原来注入的是「括号里最长多少字」「每段必须套三段式」，正是把「心里」
  // 定义成违规内容的源头；现在这两个值不再进提示词（控件隐藏，数据保留）。
  t('全局 descLevel=high 时不再注入旧的字数上限', !sysHi.includes('不超过 140 个字'));
  t('全局 detailDrive=max 时不再注入三段式', !sysHi.includes('三段式'));
  t('high 档走的是三通道', sysHi.includes('一对 *'), sysHi.slice(0, 0));

  // ---- v0.4.3.1 / v0.4.3.2：去 AI 味那六条（用户拍板全做）----
  // 这六条是【软约束】，效果只能靠人看；这里守的是"它们确实进了提示词"，
  // 免得哪天重构 # 表达方式 段时被整段挤掉，而没人发现。
  t('max 档不再要求「每一段」都套三段式（v0.4.3.1）', !sysHi.includes('写每一段动作') && !sysHi.includes('每一段都必须有'));
  t('max 档那条「一段里挑一件事写透」也退出了注入', !sysHi.includes('一段里挑一件事写透'));
  // ⚠️ 0.5.8.6（引号格式）：这两条原来盯的是「括号」。新格式下她不写括号了，
  //    原措辞永远不命中 = 死规则，所以改成盯「叙述」（persona.js:1534/1536）。
  t('规则①：叙述里不许用分号串小动作', sysHi.includes('叙述里用分号把一串小动作硬串成一句'));
  // ⚠️ b 类断言（0.5.9.26 / R48 §7.3，用户拍板「松一点但尽量别变差」）：
  //    旧断言守的是 `sysHi.includes('每条回复都先用叙述开头')` —— 0.4.3.1 那批「去 AI 味」里的规则②。
  //    从 0.5.9.26 起它不成立：persona.js 里那条禁令【整条删掉】了，不是换措辞。
  //    为什么删：它和「卡里带来的第三人称旁白」正面冲突 —— 用户的卡 system_prompt 写着
  //    「旁白用第三人称一般现在时」，她本来就该以叙述开头；这条禁令逼她偶尔「让话先说」，
  //    写出来反而不像这张卡。删它算修 bug，不算减约束。
  //    所以这里改成反向断言：钉的不是「规则在」，而是「这条规则已经撤掉」——
  //    免得哪天有人凭印象加回去，而没人记得那是回退。
  t('规则②已撤掉（0.5.9.26：和卡的第三人称旁白冲突）', !sysHi.includes('每条回复都先用叙述开头'));
  t('规则③：不许把前几轮写过的句子原样再写', sysHi.includes('把前几轮用过的句子原样再写一遍'));
  t('规则④：标点跟着语气走', sysHi.includes('通篇都是句号'));
  t('规则⑤：不许两三个字短句收尾（v0.4.3.1）', sysHi.includes('用两三个字的短句收尾'));
  // v0.5.3.4：原来这条写的是「整段对话里出现一次就够」—— 用户实测压不住
  // （0.4.3.1 加完，0.5.3.3 里照样出现），现在直接禁掉「认」的服软义。
  t('规则⑥：不许用「认」表示服软（v0.5.3.4 收紧）', sysHi.includes('这个词不是你说话的方式'));
  t('规则⑦：点名那批万能动作（偏头/后颈/喉结/眼底）',
    sysHi.includes('偏头') && sysHi.includes('后颈') && sysHi.includes('喉结'), '');
}

console.log('');
console.log('=== 3. 三条写入路径 + 空库边界（源码契约）===');
{
  const src = readCode(WWW + '/js/app.js');
  t('FOLLOW_KEYS 定义了这三个键（0.5.8.8 加 verbosity）', src.includes("const FOLLOW_KEYS = ['descLevel', 'detailDrive', 'verbosity'];"));
  // 0.5.8.8：全局设置页终于有了「回复长度」。之前这一格【根本不存在】——
  // 群设置那句「不勾 = 跟随 ⚙ 全局那份」一直指向一个不存在的东西，
  // settings.verbosity 永远停在 medium，用户改不了也看不见。
  // ⚠️ 这里不能用 readCode：它是【剥 JS 注释】的，喂 HTML 会把 `//` 之类当注释吃掉。
  const html = fs.readFileSync(WWW + '/index.html', 'utf8');
  const iSel = html.indexOf('id="s-verbosity"');
  const sel = iSel >= 0 ? html.slice(iSel, html.indexOf('</select>', iSel)) : '';
  t('★ 全局设置页有 #s-verbosity（0.5.8.8）', iSel >= 0);
  t('★ 五个档位齐全（0.5.8.8）', ['veryShort', 'short', 'medium', 'long', 'epic'].every(v => sel.includes('value="' + v + '"')), sel.slice(0, 120));
  t('★ 点「是」删键，不是写值（0.5.8.8）', src.includes('delete nx.verbosity'));
  t('★ 删键前先写备份（0.5.8.8）', src.includes("kv.set('verbosityBroadcastBackup'"));
  t('★ 保存时先问一句（0.5.8.8）', src.includes('个角色单独设过表达方式'));
  t('编辑页保存：跟随全局时删键', src.includes('for (const k of FOLLOW_KEYS) if (data[k] === undefined) delete nextC[k];'));
  t('广播：先删键再写这一页的值', src.includes('for (const k of FOLLOW_KEYS) delete nextC[k];'));
  t('导入卡：不继承三态键', src.includes('...omitFollowKeys(pickCharParams(S)),'));
  t('空库不写迁移标记', src.includes('if (!allChars.length) return;'));
}

console.log('');
console.log('  JS 错误: ' + (errs.length ? JSON.stringify(errs.slice(0,3)) : '无'));
t('无 JS 错误', errs.length === 0, errs.join(' | '));

console.log('');
console.log('========================================');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
