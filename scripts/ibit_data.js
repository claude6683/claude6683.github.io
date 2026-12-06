// IBIT 탭용 데이터 수집 → ibit.json (ibit-data 브랜치로 게시).
// optioncharts.io/options/IBIT 의 HTML을 받아 ibit/parse.js 로 숫자만 뽑는다. 실패하면 파일을 만들지 않아 이전 값이 유지된다.
const fs = require('fs');
const path = require('path');
const { parse, htmlToText, enrichYahoo, parseStrikes } = require(path.join(__dirname, '..', 'IBIT', 'parse.js'));

const URL_ = 'https://optioncharts.io/options/IBIT';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

async function get(url = URL_) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      if (t.length < 50000) throw new Error('짧은 응답 ' + t.length);
      return t;
    } catch (e) { last = e; console.error('try', i + 1, String(e)); await new Promise(s => setTimeout(s, 3000 * (i + 1))); }
  }
  throw last;
}

const WORKER = 'https://live-quotes.nikemix99.workers.dev'; // 야후가 GitHub IP를 막으면 Live Show 중계를 통해 받는다
async function yahoo(q) { // 전일비·시간외 보강용 (실패해도 무시)
  const y = 'https://query1.finance.yahoo.com/v8/finance/chart/IBIT?' + q;
  for (const url of [y, WORKER + '?u=' + encodeURIComponent(y)]) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) { console.error('yahoo', url.slice(0, 40), 'HTTP', r.status); continue; }
      const j = await r.json();
      if (j && j.chart && j.chart.result) return j;
      console.error('yahoo', url.slice(0, 40), 'no result');
    } catch (e) { console.error('yahoo', url.slice(0, 40), String(e)); }
  }
  return null;
}

(async () => {
  const html = await get();
  const d = parse(htmlToText(html));
  enrichYahoo(d, await yahoo('range=10d&interval=1d'), await yahoo('range=1d&interval=5m&includePrePost=true'));
  try { // 행사가(가격대)별 미결제약정 — 실패해도 요약은 저장
    const st = parseStrikes(await get(URL_ + '/open-interest?expiration_dates=all'));
    if (st) d.strikes = st; else console.error('strikes: 형식 못 읽음');
  } catch (e) { console.error('strikes', String(e)); }
  d.ts = new Date().toISOString();
  d.src = 'server';
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync('out/ibit.json', JSON.stringify(d));
  console.log('ok', d.asOf, d.price, 'chg', d.chgPct, 'ah', d.ah && d.ah.p, 'iv', d.iv, 'rows', d.rows.length, 'strikes', d.strikes ? Object.keys(d.strikes).length : 0);
})().catch(e => { console.error('FAIL', String(e)); process.exit(1); });
