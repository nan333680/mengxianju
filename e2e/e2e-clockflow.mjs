// 剧情时间小步推进（0.5.9.8）。
// 验的是「设置项存在、默认开、倍率三档、关掉能存进设置」。
// 真正的推进要花一次 API 请求，回归里不跑（不稳定），只验壳子。
// ⚠️ 这条断言不了「时间条会动」—— 和 e2e-nav 那条 will-change 一样，
//    能验的只是「开关和映射还在」，别拿它的绿当成「推进一定生效」。
import puppeteer from 'puppeteer-core';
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
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
await page.goto('http://127.0.0.1:'+port+'/', { waitUntil:'networkidle0', timeout:40000 });
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil:'networkidle0' }); await sleep(1200);
let pass=0, fail=0;
const t=(n,ok,ex='')=>{ if(ok){pass++;console.log('  OK   '+n);} else {fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));} };
t('页面起来了（有 view-chat）', !!(await page.$('#view-chat')));
// 进设置页
await page.evaluate(() => document.getElementById('btn-settings').click()); await sleep(700);
await page.evaluate(() => { const b=[...document.querySelectorAll('#drawer-menu [data-wb-drawer]')].find(x=>x.dataset.wbDrawer==='settings'); if(b) b.click(); });
await sleep(900);
const has = await page.evaluate(() => {
  const sw = document.getElementById('s-clockflow');
  const seg = document.getElementById('clockflow-rate');
  return {
    exists: !!sw,
    checked: sw ? sw.checked : null,
    segBtns: seg ? seg.querySelectorAll('button').length : 0,
    segText: seg ? (seg.textContent||'').trim() : '',
  };
});
t('设置页有「让她的话推动时间」开关', has.exists === true);
t('默认是开着的', has.checked === true, String(has.checked));
t('倍率三档渲染出来了', has.segBtns === 3, String(has.segBtns) + ' | ' + has.segText);
// 0.5.9.9：开关文案不能指定性别（这一段之前做过中性化，0.5.9.8 又写回「她的话」）。
const flowLabel = await page.evaluate(() => {
  const sw = document.getElementById('s-clockflow');
  const lab = sw ? sw.closest('label') : null;
  return lab ? (lab.textContent || '').trim() : '';
});
t('「推动时间」的开关文案不含性别词', !!flowLabel && !/[她他]/.test(flowLabel), flowLabel);
// 0.5.9.9：⏱ 角标单独一个开关 —— 嫌挤的人关它就行，不用把整个推进关掉。
const chipSw = await page.evaluate(() => {
  const el = document.getElementById('s-clockflow-chip');
  return el ? { exists: true, checked: el.checked } : { exists: false };
});
t('有「显示每一轮走了多久」开关', chipSw.exists === true);
t('角标默认显示', chipSw.checked === true, String(chipSw.checked));
// 关掉再打开，看有没有存下去
await page.evaluate(() => { const el=document.getElementById('s-clockflow'); el.checked=false; el.dispatchEvent(new Event('change',{bubbles:true})); });
await sleep(600);
const after = await page.evaluate(async () => {
  const { kv } = await import('./js/db.js');
  const v = await kv.get('settings', {});
  const o = (v && v.v) ? v.v : v;
  return o && ('clockFlow' in o) ? o.clockFlow : 'missing';
});
t('关掉之后写进了设置', after === false, String(after));
// 这条正则里的 \s 曾经丢成 s（源码写成 s*），模型一输出 {"beat": "moment"}
// 带个空格就匹配不上 → 返回 null → 整条推进链无声跳过，而且不报任何错。
// 这里直接从源码里把那条正则抠出来，用带空格 / 换行的样例打一遍。
const beatRe = (() => {
  const line = fs.readFileSync(R + '/www/js/app.js', 'utf8').split('\n').find(l => l.includes('.match(/') && l.includes('beat'));
  const m = line && line.match(/\.match\(\/(.+?)\/\)/);
  return m ? new RegExp(m[1]) : null;
})();
t('beat 正则从源码里抠得出来', !!beatRe, beatRe ? String(beatRe) : 'null');
t('beat 正则能容忍空格和换行', !!beatRe && beatRe.test('{"beat": "moment"}') && beatRe.test('{"beat"\n  : "scene"}') && !beatRe.test('{"beat":"nope"}'), beatRe ? String(beatRe) : 'null');
t('没有 JS 异常', errs.length === 0, errs.slice(0,3).join(' | '));
console.log('');
console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);