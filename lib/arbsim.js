/* Arbitrage 2 갭 갈아타기 모의 계산 — back 탭·ONE 탭 공용
   규칙: 갭 = 시작 시점 이후 누적 수익률 차이. BP가 낀 쌍 ±5%, 나머지 ±2%.
   더 오른 종목 보유량 50% 매도 → 기준 넘은 쌍 중 갭 최대 종목 매수, 그 쌍 갭 ≤ 0%면 전량 되돌림. 종목당 1건, 수수료 0. */
(function () {
  function th(a, b) { return (a === 'BP' || b === 'BP') ? 5 : 2; }
  // o: {ids:[...], grid:[t...], px:function(id,t,isLast){}, base:{id:p0}, pot:금액}
  function run(o) {
    var ids = o.ids, pot = o.pot || 20000000, u = {}, pots = {}, trades = [], eq = [], rp = {};
    ids.forEach(function (id) { u[id] = pot / o.base[id]; var h = {}; h[id] = u[id]; pots[id] = { u: h, tr: null }; rp[id] = []; });
    o.grid.forEach(function (t, gi) {
      var last = gi === o.grid.length - 1, p = {}, r = {}, ok = true;
      ids.forEach(function (id) { var v = o.px(id, t, last); if (!(v > 0)) ok = false; p[id] = v; r[id] = v > 0 ? (v / o.base[id] - 1) * 100 : null; });
      if (!ok) return;
      ids.forEach(function (id) { rp[id].push({ t: t, v: r[id] }); });
      ids.forEach(function (id) {   // 정리
        var P = pots[id], x = P.tr; if (!x) return; var g = r[id] - r[x.o];
        if (g <= 0) { var back = P.u[x.o] * p[x.o] / p[id]; P.u[id] += back; delete P.u[x.o];
          x.exitT = t; x.exitG = g; x.back = back; x.pnl = (back - x.sellU) * p[id]; P.tr = null; }
      });
      ids.forEach(function (id) {   // 진입
        var P = pots[id]; if (P.tr) return; var best = null, bg = -1e9;
        ids.forEach(function (k) { if (k === id) return; var g = r[id] - r[k]; if (g >= th(id, k) && g > bg) { bg = g; best = k; } });
        if (!best) return; var sellU = P.u[id] * 0.5, val = sellU * p[id]; P.u[id] -= sellU; P.u[best] = (P.u[best] || 0) + val / p[best];
        var x = { b: id, o: best, t: t, g: bg, th: th(id, best), sellU: sellU, val: val, buyU: val / p[best] }; P.tr = x; trades.push(x);
      });
      var hv = 0, av = 0; ids.forEach(function (id) { hv += u[id] * p[id]; var P = pots[id]; Object.keys(P.u).forEach(function (k) { av += P.u[k] * p[k]; }); });
      eq.push({ t: t, h: hv, a: av, p: p, r: r });
    });
    if (!eq.length) return null;
    var L = eq[eq.length - 1], potRes = ids.map(function (id) { var P = pots[id], a = 0; Object.keys(P.u).forEach(function (k) { a += P.u[k] * L.p[k]; });
      return { id: id, h: u[id] * L.p[id], a: a, u: P.u, tr: P.tr }; });
    return { eq: eq, trades: trades, pots: potRes, rp: rp, last: L };
  }
  // 차트 마커: 산 종목 선에 진입(▲ 빨강)·정리(▼ 파랑)
  function markers(R, shift, UP, DN) {
    var mk = {}; Object.keys(R.rp).forEach(function (id) { mk[id] = []; });
    R.trades.forEach(function (x) {
      mk[x.o].push({ time: x.t + shift, position: 'belowBar', color: UP, shape: 'arrowUp', text: x.b + '→' + x.o });
      if (x.exitT != null) mk[x.o].push({ time: x.exitT + shift, position: 'aboveBar', color: DN, shape: 'arrowDown', text: x.o + '→' + x.b });
    });
    Object.keys(mk).forEach(function (id) { mk[id].sort(function (a, b) { return a.time - b.time; }); });
    return mk;
  }
  window.ArbSim = { run: run, th: th, markers: markers };
})();
