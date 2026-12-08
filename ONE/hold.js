/* ONE 탭 최상단 보유량 카드 4개 (BTC · ETH · SOL · BP)
   back 탭 매매 기록 기준(같은 계산: lib/arbsim.js, 5분봉·12/5~, 14일 넘으면 1시간봉)으로 "진행 중" 매매만 반영한다.
   각 종목은 처음에 1 Unit. 진행 중 매매 1건 = 판 종목 −0.5 Unit(−0.5_산종목), 산 종목 +0.5 Unit(+0.5_판종목).
   이 줄의 카드 7개(보유량 4개 + fx.js의 USD/KRW·업비트 USDT·KIMP 3개)는 한 줄로 합쳐 마우스로 끌어(터치는 0.35초 길게 눌러) 순서를 바꿀  수 있고
   순서는 이 브라우저에 저장(one-hold-order, id 7개: BTC ETH SOL BP fx ut kp). */
(function () {
  'use strict';
  var slot = document.getElementById('holdSlot'); if (!slot || !window.ArbSim) return;
  var WORKER = 'https://live-quotes.nikemix99.workers.dev', API = 'https://api.backpack.exchange/api/v1', SH = 9 * 3600;
  var SY = [
    { id: 'BTC', k: 'BTC_USDC', ea: '0.3', col: '#ff8a3d' }, { id: 'ETH', k: 'ETH_USDC', ea: '10', col: '#a08bff' },
    { id: 'SOL', k: 'SOL_USDC', ea: '250', col: '#2fd3c6' }, { id: 'BP', k: 'BP_USDC', ea: '25,000', col: '#f2b84b' }
  ];
  var BY = {}; SY.forEach(function (s) { BY[s.id] = s; s.t = []; s.c = []; s.o0f = null; s.first = 0; });
  var KEY = 'one-hold-order';
  function $(i) { return document.getElementById(i); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ld(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function sv(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  function nowS() { return Math.floor(Date.now() / 1000); }
  function d2t(d) { return Date.parse(d + 'T00:00:00Z') / 1000 - SH; }

  /* ---------- 기간·간격: back 탭과 같은 값 (back-range 시작일, 없으면 12/5 / back-iv) ---------- */
  var T0, IV, ST;
  function setRange() {
    var r = ld('back-range'), f = r && /^\d{4}-\d\d-\d\d$/.test(r.f || '') && r.q !== '1203' ? r.f : '2026-12-05';
    var minT = Math.max(d2t('2026-03-23'), nowS() - 366 * 86400); minT -= minT % 3600;
    var td = d2t(new Date((nowS() + SH) * 1000).toISOString().slice(0, 10));
    T0 = Math.max(minT, Math.min(d2t(f), td));
    IV = (nowS() - T0 > 14 * 86400) ? '1h' : (ld('back-iv') === '1h' ? '1h' : '5m'); ST = IV === '1h' ? 3600 : 300;
  }
  function getJ(url) {
    return fetch(WORKER + '/?u=' + encodeURIComponent(url)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function () { return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); });
  }
  function parseK(j, out) { if (!Array.isArray(j)) throw new Error('bad'); j.forEach(function (x) { var t = Math.floor(Date.parse(String(x.start).replace(' ', 'T') + 'Z') / 1000); if (isFinite(t) && +x.close > 0) out.push([t, +x.close, +x.open]); }); }
  /* 봉 900개 단위로 나눠 받기(백팩은 긴 구간을 한 번에 거절) */
  function loadK(s, from, merge) {
    var CH = 900 * ST, end = nowS() + ST, out = [], chunks = [];
    for (var a = from; a < end; a += CH) chunks.push([a, Math.min(a + CH, end)]);
    return chunks.reduce(function (pr, c) {
      return pr.then(function () { return getJ(API + '/klines?symbol=' + s.k + '&interval=' + IV + '&startTime=' + c[0] + '&endTime=' + c[1]).then(function (j) { parseK(j, out); }); });
    }, Promise.resolve()).then(function () {
      if (merge && s.t.length) { var keep = []; for (var i = 0; i < s.t.length; i++) if (s.t[i] < from) keep.push([s.t[i], s.c[i], 0]); out = keep.concat(out); }
      out = out.filter(function (x) { return x[0] >= T0; }).sort(function (a, b) { return a[0] - b[0]; });
      var t = [], c = [], o0 = merge ? s.o0f : null;
      out.forEach(function (x) { if (!o0 && x[2] > 0 && x[0] < T0 + 3600) o0 = x[2]; if (t.length && t[t.length - 1] === x[0]) c[c.length - 1] = x[1]; else { t.push(x[0]); c.push(x[1]); } });
      if (!t.length) throw new Error('empty');
      s.t = t; s.c = c; s.o0f = o0; s.first = t[0];
    });
  }
  function valAt(s, t) { var a = s.t; if (!a.length || t < a[0]) return null; var lo = 0, hi = a.length - 1; while (lo < hi) { var m = (lo + hi + 1) >> 1; if (a[m] <= t) lo = m; else hi = m - 1; } return s.c[lo]; }
  function live(id) { try { var v = window.ONE_PX && window.ONE_PX(id); return v > 0 ? v : null; } catch (e) { return null; } }

  /* ---------- back 탭과 같은 계산 → 진행 중 매매만 추려 Unit 집계 ---------- */
  var U = null;   // {BTC:{u:0.5,f:['−0.5_BP']},...} / 계산 불가면 null
  function bucket(t) { return t - t % ST; }
  function calc() {
    if (SY.some(function (s) { return !s.t.length; })) return;
    var allT0 = SY.every(function (s) { return s.o0f > 0; });
    var S0 = allT0 ? T0 : bucket(Math.max.apply(null, SY.map(function (s) { return s.first; })));
    var base = {}; SY.forEach(function (s) { base[s.id] = allT0 ? s.o0f : valAt(s, S0); });
    if (SY.some(function (s) { return !(base[s.id] > 0); })) return;
    var tEnd = Math.max.apply(null, SY.map(function (s) { return s.t[s.t.length - 1]; })), grid = [];
    for (var t = S0; t <= tEnd; t += ST) grid.push(t);
    var tl = bucket(nowS()); if (tl > tEnd && SY.every(function (s) { return live(s.id); })) grid.push(tl);
    var lastT = grid[grid.length - 1];
    var R = ArbSim.run({ ids: SY.map(function (s) { return s.id; }), grid: grid, base: base, pot: 20000000,
      px: function (id, t) { if (t === lastT) { var v = live(id); if (v) return v; } return valAt(BY[id], t); } });
    if (!R) return;
    var res = {}; SY.forEach(function (s) { res[s.id] = { u: 1, f: [] }; });
    R.trades.filter(function (x) { return x.exitT == null; }).forEach(function (x) {   // 진행 중만: 판 종목 −0.5, 산 종목 +0.5
      res[x.b].u -= 0.5; res[x.b].f.push('−0.5_' + x.o);
      res[x.o].u += 0.5; res[x.o].f.push('+0.5_' + x.b);
    });
    U = res;
  }

  /* ---------- 카드 ---------- */
  var css = '.hds{display:inline-flex;gap:8px;flex:0 1 auto;min-width:0}#fxSlot{display:none}'
    + '.hds .fxc{width:200px;flex:0 1 200px;min-width:96px;cursor:grab;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}'
    + '.hdc{position:relative;width:170px;height:54px;background:#141a24;border:1px solid #2a3342;border-radius:8px;padding:3px 9px;overflow:hidden;flex:0 1 170px;min-width:96px;cursor:grab;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}'
    + '.hdc .ht{font-size:12px;line-height:16px;font-weight:700white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.hdc .ht span{font-weight:400;color:#8793a6;font-size:11px}'
    + '.hdc .hv{white-space:nowrap;font-variant-numeric:tabular-nums;line-height:30px;overflow:hidden;text-overflow:ellipsis}'
    + '.hdc .hv b{font-size:26px;font-weight:700}.hdc .hv i{font-style:normal;font-size:13px;color:#cfd6e4;margin-left:4px}.hdc .hv u{text-decoration:none;font-size:12.5px;margin-left:6px}'
    + '.hds .dg{cursor:grabbing;z-index:20;opacity:.92;box-shadow:0 8px 22px rgba(0,0,0,.6);border-color:#f2b84b;transition:none}'
    + '@media(max-width:1500px){.hds .fxc{width:170px;flex-basis:170px}.hdc{width:145px;flex-basis:145px}.hdc .hv b{font-size:22px}.hdc .hv u{font-size:11px}}'
    + '@media(max-width:1300px){.hds .fxc{width:150px;flex-basis:150px;padding:3px 6px}.hdc{width:128px;flex-basis:128px;padding:3px 6px}.hdc .hv b{font-size:19px}.hdc .hv i{font-size:11px}.hdc .hv u{font-size:10px;margin-left:3px}}'
    + '@media(max-width:1000px){.hds{order:8;width:100%;margin:2px 0 2px;flex-wrap:wrap}.hdc,.hds .fxc{flex:1 1 22%;width:auto;min-width:110px}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  SY.forEach(function (s) {
    var d = document.createElement('div'); d.className = 'hdc'; d.setAttribute('data-id', s.id);
    d.innerHTML = '<div class="ht" style="color:' + s.col + '">' + esc(s.id) + ' <span>( ' + esc(s.ea) + ' ea - 1 unit )</span></div><div class="hv"><b>-</b><i>Unit</i><u></u></div>';
    d.title = 'back 탭 매매 기록 기준 보유량 (끌어서 순서 변경)'; slot.appendChild(d);
  });
  var fxs = document.getElementById('fxSlot');   // fx.js가 먼저 만들어 둔 박스 3개를 같은 줄로 옮김(요소 그대로 옮기므로 fx.js 갱신은 계속 동작)
  if (fxs) [].slice.call(fxs.querySelectorAll('.fxc')).forEach(function (e) { e.setAttribute('data-id', e.id.replace(/^fx-/, '')); slot.appendChild(e); });
  var DEF = ['BTC', 'ETH', 'SOL', 'BP', 'fx', 'ut', 'kp'];
  (function applySaved() {
    var o = ld(KEY); o = Array.isArray(o) ? o.filter(function (id) { return DEF.indexOf(id) >= 0; }) : [];
    o = o.concat(DEF.filter(function (id) { return o.indexOf(id) < 0; }));   // 저장에 없는 카드는 기본 순서로 뒤에
    o.forEach(function (id) { var e = slot.querySelector('[data-id="' + id + '"]'); if (e) slot.appendChild(e); });
  })();
  function fmt(v) { return String(+v.toFixed(2)); }
  function paint() {
    SY.forEach(function (s) {
      var el = slot.querySelector('.hdc[data-id="' + s.id + '"]'); if (!el) return;
      var b = el.querySelector('b'), u = el.querySelector('u'), x = U && U[s.id];
      if (!x) { b.textContent = '-'; b.style.color = ''; u.textContent = ''; return; }
      b.textContent = fmt(x.u); b.style.color = x.u > 1 ? '#e5484d' : x.u < 1 ? '#4c8dff' : '';   // 늘면 빨강 / 줄면 파랑
      if (!x.f.length) { u.textContent = '(0)'; u.style.color = '#8793a6'; }
      else { u.textContent = '(' + x.f.join(', ') + ')'; u.style.color = x.f[0].charAt(0) === '+' ? '#e5484d' : '#4c8dff'; }
    });
  }

  /* ---------- 순서 드래그 (Arbitrage 1 카드와 같은 방식) ---------- */
  var drag = null, tm = 0;
  function ids() { return [].map.call(slot.querySelectorAll('.hdc,.fxc'), function (c) { return c.getAttribute('data-id'); }); }
  function follow(e) { var c = drag.el; c.style.transform = 'none'; var r = c.getBoundingClientRect(); c.style.transform = 'translate(' + (e.clientX - drag.gx - r.left) + 'px,' + (e.clientY - drag.gy - r.top) + 'px)'; }
  function start(e) { var c = drag.el, r = c.getBoundingClientRect(); drag.on = true; drag.gx = e.clientX - r.left; drag.gy = e.clientY - r.top; c.classList.add('dg'); try { c.setPointerCapture(drag.pid); } catch (_) { } if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) { } }
  slot.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var c = e.target.closest('.hdc,.fxc'); if (!c) return;
    drag = { el: c, pid: e.pointerId, x0: e.clientX, y0: e.clientY, on: false, touch: e.pointerType !== 'mouse', last: e };
    if (drag.touch) { var d = drag; clearTimeout(tm); tm = setTimeout(function () { if (drag === d && !d.on) start(d.last); }, 350); }
  });
  slot.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.pid) return; drag.last = e;
    if (!drag.on) {
      var mv = Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0);
      if (drag.touch) { if (mv > 8) { clearTimeout(tm); drag = null; } return; }
      if (mv < 5) return; start(e);
    }
    var list = [].slice.call(slot.querySelectorAll('.hdc,.fxc')), me = drag.el;
    for (var i = 0; i < list.length; i++) {
      var o = list[i]; if (o === me) continue; var r = o.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { var before = list.indexOf(me) > i; slot.insertBefore(me, before ? o : o.nextSibling); break; }
    }
    follow(e); e.preventDefault();
  });
  function end() {
    clearTimeout(tm); if (!drag) return; var d = drag; drag = null; if (!d.on) return;
    d.el.classList.remove('dg'); d.el.style.transform = ''; try { d.el.releasePointerCapture(d.pid); } catch (_) { }
    sv(KEY, ids());
  }
  slot.addEventListener('pointerup', end); slot.addEventListener('pointercancel', end);
  slot.addEventListener('contextmenu', function (e) { if (drag && drag.touch) e.preventDefault(); });
  slot.addEventListener('touchmove', function (e) { if (drag && drag.on) e.preventDefault(); }, { passive: false });
  slot.addEventListener('dragstart', function (e) { e.preventDefault(); });

  /* ---------- 데이터: 처음 전체, 이후 2분마다 끝부분만 다시 받기 / 화면은 5초마다 다시 계산 ---------- */
  var busy = false;
  var lastLoad = 0;
  function loadAll(tail) {
    if (busy || Date.now() - lastLoad < 20000) return; lastLoad = Date.now(); busy = true; setRange();
    var jobs = SY.map(function (s) { var from = tail && s.t.length ? Math.max(T0, s.t[s.t.length - 1] - 3 * ST) : T0; return loadK(s, from, !!(tail && s.t.length)).catch(function () { }); });
    Promise.all(jobs).then(function () { busy = false; try { calc(); paint(); } catch (e) { } }, function () { busy = false; });
  }
  loadAll(false);
  setInterval(function () { if (!document.hidden) loadAll(true); }, 120000);
  setInterval(function () { if (!document.hidden && SY.every(function (s) { return s.t.length; })) { try { calc(); paint(); } catch (e) { } } }, 5000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) loadAll(true); });
})();
