// 옵션 요약 탭용 데이터 수집 → <ticker>.json (<ticker>-data 브랜치로 게시).
//   node scripts/ibit_data.js            → IBIT (IBIT 탭)
//   node scripts/ibit_data.js QQQ QQQM   → QQQ 옵션 + QQQM 종가(가격 환산용) (QQQ 탭)
// optioncharts.io/options/<ticker> 의 HTML을 받아 IBIT/parse.js 로 숫자만 뽑는다. 실패하면 파일을 만들지 않아 이전 값이 유지된다.
const fs = require('fs');
const path = require('path');
const { parse, htmlToText, enrichYahoo, parseStrikes } = require(path.join(__dirname, '..', 'IBIT', 'parse.js'));

const T = /^[A-Z]{1,6}$/.test(process.argv[2] || '') ? process.argv[2] : 'IBIT';
const SUB = /^[A-Z]{1,6}$/.test(process.argv[3] || '') ? process.argv[3] : null; // 화면에 보여줄 가격 종목
const URL_ = 'https://optioncharts.io/options/' + T;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

async function get(url = URL_) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'error', signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      if (t.length < 50000) throw new Error('짧은 응답 ' + t.length);
      return t;
    } catch (e) { last = e; console.error('try', i + 1, String(e)); await new Promise(s => setTimeout(s, 3000 * (i + 1))); }
  }
  throw last;
}

const WORKER = 'https://live-quotes.nikemix99.workers.dev'; // 야후가 GitHub IP를 막으면 Live Show 중계를 통해 받는다
async function yahoo(q, sym = T) { // 전일비·시간외·환산 보강용 (실패해도 무시)
  const y = 'https://query1.finance.yahoo.com/v8/finance/chart/' + sym + '?' + q;
  for (const url of [y, WORKER + '?u=' + encodeURIComponent(y)]) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) { console.error('yahoo', sym, url.slice(0, 30), 'HTTP', r.status); continue; }
      const j = await r.json();
      if (j && j.chart && j.chart.result) return j;
    } catch (e) { console.error('yahoo', sym, url.slice(0, 30), String(e)); }
  }
  return null;
}
function closeOn(j, iso) { // 일봉 JSON에서 미국 동부 날짜 iso의 종가
  try {
    const r = j.chart.result[0], ts = r.timestamp || [], cl = r.indicators.quote[0].close || [];
    for (let i = ts.length - 1; i >= 0; i--) {
      if (cl[i] == null) continue;
      if (new Date(ts[i] * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) === iso) return Math.round(cl[i] * 100) / 100;
    }
  } catch (e) {}
  return null;
}

(async () => {
  const html = await get();
  const d = parse(htmlToText(html));
  enrichYahoo(d, await yahoo('range=10d&interval=1d'), await yahoo('range=1d&interval=5m&includePrePost=true'));
  if (SUB) { const c = closeOn(await yahoo('range=10d&interval=1d', SUB), d.asOf); if (c > 0) { d.sub = SUB; d.subClose = c; } else console.error('sub close 못 구함'); }
  try { // 행사가(가격대)별 미결제약정 — 실패해도 요약은 저장
    let st = parseStrikes(await get(URL_ + '/open-interest?expiration_dates=all'));
    if (st && T !== 'IBIT') { // 큰 종목은 현재가 0.5~2배만 남겨 파일 크기 줄임
      Object.keys(st).forEach(k => { st[k] = st[k].filter(r => r[0] >= d.price * 0.5 && r[0] <= d.price * 2); if (!st[k].length) delete st[k]; });
    }
    if (st) d.strikes = st; else console.error('strikes: 형식 못 읽음');
  } catch (e) { console.error('strikes', String(e)); }
  d.ts = new Date().toISOString();
  d.src = 'server';
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync('out/' + T.toLowerCase() + '.json', JSON.stringify(d));
  console.log('ok', T, d.asOf, d.price, 'chg', d.chgPct, 'ah', d.ah && d.ah.p, 'iv', d.iv, 'rows', d.rows.length, 'strikes', d.strikes ? Object.keys(d.strikes).length : 0, 'sub', d.sub, d.subClose);
})().catch(e => { console.error('FAIL', String(e)); process.exit(1); });
