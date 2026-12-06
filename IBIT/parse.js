/* IBIT 옵션 요약 파서 — optioncharts.io/options/IBIT 의 HTML 또는 복사한 텍스트 → 숫자 객체.
   브라우저(페이지)와 Node(scripts/ibit_data.js) 양쪽에서 같은 코드를 쓴다. 외부 값은 숫자로만 변환해서 돌려준다. */
(function (root) {
  var MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

  function decode(s) {
    return s.replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#(x?)([0-9a-f]+);/gi, function (m, x, n) {
        var c = parseInt(n, x ? 16 : 10); return c > 0 && c < 65536 ? String.fromCharCode(c) : ' ';
      }).replace(/&amp;/g, '&');
  }

  // HTML 문자열 → 줄 단위 텍스트 (스크립트·스타일·SVG 제거, 태그 경계마다 줄바꿈)
  function htmlToText(h) {
    h = String(h);
    h = h.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, '\n').replace(/<!--[\s\S]*?-->/g, '\n');
    h = h.replace(/<[^>]*>/g, '\n');
    return decode(h).split(/\n/).map(function (s) { return s.replace(/[​ \s]+/g, ' ').trim(); })
      .filter(Boolean).join('\n');
  }

  function toLines(text) {
    return String(text).split(/[\r\n\t]+/).map(function (s) { return s.replace(/[​ ]/g, ' ').replace(/\s+/g, ' ').trim(); })
      .filter(Boolean);
  }

  // "1,644,187" "97.64%" "$29.71" "66.0M" "−2.12" → 숫자 (실패 시 null)
  function num(s) {
    if (s == null) return null;
    s = String(s).replace(/−/g, '-').replace(/[,$%+±\s]/g, '');
    var m = /^(-?\d*\.?\d+)([KMB])?$/i.exec(s);
    if (!m) return null;
    var v = parseFloat(m[1]);
    if (m[2]) v *= { K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()];
    return isFinite(v) ? v : null;
  }
  function chg(s) { // "-2.12 (-7.15%)"
    var m = /^([+\-−]?[\d.,]+)\s*\(\s*([+\-−]?[\d.,]+)%\s*\)$/.exec(String(s || ''));
    return m ? { c: num(m[1]), p: num(m[2]) } : null;
  }
  function iso(mon, d, y) { return y + '-' + ('0' + MON[mon]).slice(-2) + '-' + ('0' + d).slice(-2); }

  function parse(input) {
    var L = toLines(input);
    var out = { rows: [] };
    function at(label, from) { // 라벨 줄 다음 줄의 값
      for (var i = from || 0; i < L.length; i++) if (L[i] === label) return { i: i, v: L[i + 1] };
      return { i: -1, v: null };
    }
    function numAt(label, from) { var r = at(label, from); return r.i < 0 ? null : num(r.v); }

    // 가격: "27.55 / USD / -2.12 (-7.15%) / At close: Dec 04, 4:00 PM EST"
    var iAC = -1, iAH = -1;
    for (var k = 0; k < L.length; k++) {
      if (iAC < 0 && /^At close/i.test(L[k])) iAC = k;
      if (iAH < 0 && /^After hours|^Pre-?market/i.test(L[k])) iAH = k;
    }
    function quote(i) {
      if (i < 3) return null;
      var p = num(L[i - 3]), c = chg(L[i - 1]);
      return p == null ? null : { p: p, c: c ? c.c : null, pct: c ? c.p : null, label: L[i] };
    }
    var q = quote(iAC), ah = quote(iAH);
    if (q) { out.price = q.p; out.chg = q.c; out.chgPct = q.pct; out.closeLabel = q.label; }
    if (ah) out.ah = { p: ah.p, c: ah.c, pct: ah.pct, label: ah.label };
    if (!(out.price > 0)) { // 서버가 받는 정적 HTML에는 헤더 시세가 없다 → FAQ 문장 "...above the $27.55 close"
      var pm = /\$([\d,]+\.?\d*) close/.exec(L.join(' '));
      if (pm) { out.price = num(pm[1]); out.chg = null; out.chgPct = null; }
    }

    // 기준일: "... traded 1.64M contracts on Dec 4, 2026 ..."
    var full = L.join(' ');
    var m = /contracts on ([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/.exec(full);
    if (m && MON[m[1]]) out.asOf = iso(m[1], m[2], m[3]);

    // 주가 요약
    var iOpen = at('Open Price').i;
    out.open = numAt('Open Price'); out.high = numAt('High Today'); out.low = numAt('Low Today');
    out.vol = iOpen >= 0 ? numAt('Volume', iOpen) : null;
    out.avgVol = numAt('Average Volume'); out.hi52 = numAt('52 Week High'); out.lo52 = numAt('52 Week Low');

    // 변동성
    out.iv = numAt('Implied Volatility (30d)'); out.ivRank = numAt('IV Rank'); out.ivPct = numAt('IV Percentile');
    out.hv = numAt('Historical Volatility');
    function ivext(label) {
      var r = at(label), mm = r.v && /^([\d.]+)%\s+on\s+(\d{2})\/(\d{2})\/(\d{2})$/.exec(r.v);
      return mm ? { v: parseFloat(mm[1]), d: '20' + mm[4] + '-' + mm[2] + '-' + mm[3] } : null;
    }
    out.ivLow = ivext('IV Low'); out.ivHigh = ivext('IV High');

    // 미결제약정 / 거래량
    var iOI = at("Today's Open Interest").i, iV = at("Today's Volume").i;
    out.oi = {
      total: numAt("Today's Open Interest"), put: iOI >= 0 ? numAt('Put Open Interest', iOI) : null,
      call: iOI >= 0 ? numAt('Call Open Interest', iOI) : null, avg: numAt('Open Interest Avg (30-day)'),
      vsAvg: numAt('Today vs Open Interest Avg (30-day)')
    };
    out.v = {
      total: numAt("Today's Volume"), put: iV >= 0 ? numAt('Put Volume', iV) : null,
      call: iV >= 0 ? numAt('Call Volume', iV) : null, avg: numAt('Volume Avg (30-day)'),
      vsAvg: numAt('Today vs Volume Avg (30-day)')
    };

    // 만기별 표: 날짜 / "N DTE" / weekly|monthly / 거래량 / 거래량P/C / OI / OI P/C / IV / ±기대변동 (%) / MaxPain +x%
    for (var i = 0; i < L.length; i++) {
      if (/^Totals/i.test(L[i])) break;
      var dm = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(L[i]);
      if (!dm || !MON[dm[1]]) continue;
      var dte = /^(\d+) DTE$/.exec(L[i + 1] || '');
      if (!dte) continue;
      var j = i + 2, type = '';
      if (/^(weekly|monthly|quarterly|daily)$/i.test(L[j] || '')) { type = L[j].toLowerCase(); j++; }
      while (/^\d{1,2}\/\d{1,2}\/\d{2} \(\w\)$/.test(L[j] || '') || /^\d+ DTE$/.test(L[j] || '')) j++; // 서버 HTML 전용 중복 칸
      var em = /^[±+\-]?\s*([\d.,]+)\s*\(\s*([\d.,]+)%\s*\)$/.exec(L[j + 5] || '');
      var mp = /^([\d.,]+)\s+([+\-\u2212][\d.,]+)%$/.exec(L[j + 6] || ''), used = 6;
      if (!mp && /^[\d.,]+$/.test(L[j + 6] || '') && /^[+\-\u2212][\d.,]+%$/.test(L[j + 7] || '')) { mp = [0, L[j + 6], L[j + 7]]; used = 7; }
      var row = {
        exp: iso(dm[1], dm[2], dm[3]), dte: +dte[1], type: type, vol: num(L[j]), vpc: num(L[j + 1]),
        oi: num(L[j + 2]), opc: num(L[j + 3]), iv: num(L[j + 4]),
        em: em ? num(em[1]) : null, emPct: em ? num(em[2]) : null, mp: mp ? num(mp[1]) : null, mpPct: mp ? num(mp[2]) : null
      };
      if (row.vol == null || row.oi == null || row.iv == null) continue;
      out.rows.push(row);
      i = j + used;
    }

    // 최소한의 검증 — 페이지 모양이 바뀌면 여기서 걸러 이전 값을 유지한다
    var ok = out.price > 0 && out.iv > 0 && out.oi.total > 0 && out.v.total > 0 && out.rows.length >= 5;
    if (!ok) { var e = new Error('IBIT 페이지 형식을 읽지 못함 (가격·IV·OI·거래량·만기표 중 일부 없음)'); e.partial = out; throw e; }
    if (!out.asOf) out.asOf = new Date().toISOString().slice(0, 10);
    return out;
  }

  // 야후 차트 JSON(일봉 range=5d, 5분봉 range=1d&includePrePost)으로 전일비·시간외 보강 (실패해도 무시)
  function nyDate(ts) { return new Date(ts * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  function nyHour(ts) { return +new Date(ts * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }) % 24; }
  function series(j) {
    var r = j && j.chart && j.chart.result && j.chart.result[0]; if (!r) return [];
    var ts = r.timestamp || [], cl = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [], o = [];
    for (var i = 0; i < ts.length; i++) if (cl[i] != null && isFinite(cl[i])) o.push({ t: ts[i], c: cl[i] });
    return o;
  }
  function enrichYahoo(d, daily, intra) {
    try {
      var D = series(daily), prev = null;
      for (var i = D.length - 1; i >= 0; i--) if (nyDate(D[i].t) < d.asOf) { prev = D[i].c; break; }
      if (prev && d.price > 0 && d.chg == null) { d.chg = Math.round((d.price - prev) * 100) / 100; d.chgPct = Math.round((d.price / prev - 1) * 10000) / 100; }
      var I = series(intra), last = I[I.length - 1];
      if (last && d.price > 0 && !d.ah && nyDate(last.t) === d.asOf && nyHour(last.t) >= 16 && Math.abs(last.c - d.price) > 0.004) {
        d.ah = { p: Math.round(last.c * 100) / 100, c: Math.round((last.c - d.price) * 100) / 100, pct: Math.round((last.c / d.price - 1) * 10000) / 100, label: 'After hours' };
      }
    } catch (e) {}
    return d;
  }

  // optioncharts.io/options/IBIT/open-interest?expiration_dates=all 의 HTML → { '2026-12-18': [[행사가, 콜OI, 풋OI], ...] }
  function parseStrikes(html) {
    var m = /var chart_data = (\{[\s\S]*?\});\s*\n/.exec(String(html));
    if (!m) return null;
    var o; try { o = JSON.parse(m[1]); } catch (e) { return null; }
    var map = {}, out = {}, n = 0;
    Object.keys(o).forEach(function (k) {
      var km = /^(\d{4}-\d{2}-\d{2}):\w+:(calls|puts)$/.exec(k);
      if (!km || !Array.isArray(o[k])) return;
      var ex = map[km[1]] || (map[km[1]] = {}), col = km[2] === 'calls' ? 0 : 1;
      o[k].forEach(function (e) {
        var st = Number(e && e.strike), oi = Number(e && e.open_interest);
        if (!(st > 0 && st < 100000) || !(oi >= 0 && oi < 1e9)) return;
        var c = ex[st] || (ex[st] = [0, 0]); c[col] += oi;
      });
    });
    Object.keys(map).sort().forEach(function (ex) {
      var rows = Object.keys(map[ex]).map(Number).sort(function (a, b) { return a - b; })
        .map(function (st) { return [st, map[ex][st][0], map[ex][st][1]]; }).filter(function (r) { return r[1] + r[2] > 0; });
      if (rows.length) { out[ex] = rows; n++; }
    });
    return n ? out : null;
  }

  var api = { parse: parse, htmlToText: htmlToText, enrichYahoo: enrichYahoo, parseStrikes: parseStrikes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.IBITParse = api;
})(typeof window !== 'undefined' ? window : globalThis);
