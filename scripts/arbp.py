#!/usr/bin/env python3
"""ARBP — BP vs BTC GAP 모의 아비트라지 기록기 (표준 라이브러리만 사용).
실행 때마다: 티커·호가 조회 → GAP(24h 수익률 차이) 계산 → 조건 성립 시 모의 체결 기록.
상태는 arbp-data 브랜치 arbp.json (old_arbp.json 으로 미리 받아 둠). 실제 주문은 하지 않는다."""
import json, os, sys, time, urllib.request, datetime

API = "https://api.backpack.exchange/api/v1"
TH = 5.0          # 하락 기준(%p): GAP ≤ -TH → BP BUY·BTC SELL
TH_UP = 7.0       # 상승 기준(%p): GAP ≥ +TH_UP → BP SELL·BTC BUY (2026-12-07 5→7)
REARM = 4.0       # 한 번 체결한 방향은 |GAP|가 이 값 아래로 내려온 뒤에야 다시 허용
SLIP = 0.01       # 슬리피지 1%
MIN_BP = 5000.0   # 호가 최소 물량 (BP 개수)
MAX_USD = 5000.0  # 1회 최대 금액
KEEP_SEC = 7 * 86400


def get(path, tries=3):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(API + path, headers={"User-Agent": "arbp/1.0"})
            with urllib.request.urlopen(req, timeout=15) as r:
                return json.load(r)
        except Exception as e:  # noqa
            last = e
            time.sleep(1.5)
    raise last


def book(sym):
    d = get("/depth?symbol=" + sym)
    asks = sorted(([float(p), float(q)] for p, q in d["asks"]), key=lambda x: x[0])
    bids = sorted(([float(p), float(q)] for p, q in d["bids"]), key=lambda x: -x[0])
    return asks, bids


def band(levels, side):
    """슬리피지 구간 안 호가만. side 'ask': 최우선+1% 이하, 'bid': 최우선-1% 이상"""
    if not levels:
        return []
    p0 = levels[0][0]
    lim = p0 * (1 + SLIP) if side == "ask" else p0 * (1 - SLIP)
    return [l for l in levels if (l[0] <= lim if side == "ask" else l[0] >= lim)]


def qty_sum(lv):
    return sum(q for _, q in lv)


def usd_sum(lv):
    return sum(p * q for p, q in lv)


def fill(lv, usd):
    """호가를 위에서부터 usd 만큼 체결 → (평균가, 수량, 금액)"""
    left, q, cost = usd, 0.0, 0.0
    for p, s in lv:
        take = min(s, left / p)
        if take <= 0:
            break
        q += take
        cost += take * p
        left -= take * p
        if left <= 1e-9:
            break
    return (cost / q if q else 0.0), q, cost


def decide(gap, st, bp_asks, bp_bids, btc_asks, btc_bids, now):
    """상태(st['armed'])를 갱신하고, 체결할 거래(dict) 또는 None 반환."""
    armed = st.setdefault("armed", {})
    if "buy" not in armed:   # 첫 실행: 이미 기준 밖이면 '진입'이 아니므로 대기
        armed["buy"] = gap > -TH
        armed["sell"] = gap < TH_UP
    if gap > -REARM:
        armed["buy"] = True
    if gap < REARM:
        armed["sell"] = True
    ba, bb = band(bp_asks, "ask"), band(bp_bids, "bid")
    ta, tb = band(btc_asks, "ask"), band(btc_bids, "bid")
    info = {"bp_ask_qty": qty_sum(ba), "bp_bid_qty": qty_sum(bb),
            "btc_ask_usd": usd_sum(ta), "btc_bid_usd": usd_sum(tb)}
    trade = None
    if gap <= -TH and armed["buy"]:            # BP 싸다 → BP BUY · BTC SELL
        if qty_sum(ba) >= MIN_BP:
            n = min(MAX_USD, usd_sum(ba), usd_sum(tb))
            if n > 0:
                bpx, bq, bc = fill(ba, n)
                tpx, tq, tc = fill(tb, n)
                trade = {"dir": "BUY_BP", "bp_px": bpx, "bp_qty": bq, "btc_px": tpx, "btc_qty": tq, "usd": n}
                armed["buy"] = False
    elif gap >= TH_UP and armed["sell"]:          # BP 비싸다 → BP SELL · BTC BUY
        if qty_sum(bb) >= MIN_BP:
            n = min(MAX_USD, usd_sum(bb), usd_sum(ta))
            if n > 0:
                bpx, bq, bc = fill(bb, n)
                tpx, tq, tc = fill(ta, n)
                trade = {"dir": "SELL_BP", "bp_px": bpx, "bp_qty": bq, "btc_px": tpx, "btc_qty": tq, "usd": n}
                armed["sell"] = False
    if trade:
        trade["ts"] = int(now)
        trade["gap"] = round(gap, 3)
    return trade, info


def selftest():
    mk = lambda p, n: [[p * (1 + i * 0.001), 2000.0] for i in range(n)]
    st = {}
    asks = mk(0.60, 20)
    bids = [[0.6 * (1 - i * 0.001), 2000.0] for i in range(20)]
    btc_a = [[90000 * (1 + i * 0.0001), 1.0] for i in range(50)]
    btc_b = [[90000 * (1 - i * 0.0001), 1.0] for i in range(50)]
    # 첫 실행 GAP 이미 -6 → 체결 없음(대기)
    t, _ = decide(-6, st, asks, bids, btc_a, btc_b, 1); assert t is None
    t, _ = decide(-3, st, asks, bids, btc_a, btc_b, 2); assert t is None and st["armed"]["buy"]
    t, _ = decide(-5.5, st, asks, bids, btc_a, btc_b, 3); assert t and t["dir"] == "BUY_BP" and t["usd"] <= 5000, t
    t, _ = decide(-6, st, asks, bids, btc_a, btc_b, 4); assert t is None          # 재진입 전엔 반복 없음
    t, _ = decide(-4.5, st, asks, bids, btc_a, btc_b, 5); assert t is None        # 4% 아래로 안 내려옴
    t, _ = decide(0, st, asks, bids, btc_a, btc_b, 6); assert t is None
    t, _ = decide(5.2, st, asks, bids, btc_a, btc_b, 7); assert t and t["dir"] == "SELL_BP", t
    thin = [[0.6, 100.0], [0.601, 100.0]]                                          # 물량 부족 → 체결 없음
    st2 = {"armed": {"buy": True, "sell": True}}
    t, _ = decide(-7, st2, thin, bids, btc_a, btc_b, 8); assert t is None and st2["armed"]["buy"]
    print("selftest ok")


def main():
    now = time.time()
    old = {}
    try:
        old = json.load(open("old_arbp.json"))
    except Exception:
        pass
    st = {"armed": old.get("armed", {}), "trades": old.get("trades", [])}
    tk = {}
    for s in ("BP_USDC", "BTC_USDC"):
        j = get("/ticker?symbol=" + s)
        tk[s] = (float(j["lastPrice"]), float(j["firstPrice"]))
    gap = ((tk["BP_USDC"][0] / tk["BP_USDC"][1] - 1) - (tk["BTC_USDC"][0] / tk["BTC_USDC"][1] - 1)) * 100
    bpa, bpb = book("BP_USDC")
    bta, btb = book("BTC_USDC")
    trade, info = decide(gap, st, bpa, bpb, bta, btb, now)
    trades = [t for t in st["trades"] if now - t["ts"] < KEEP_SEC]
    if trade:
        trades.insert(0, trade)
        print("TRADE", trade)
    out = {"v": 1, "ts": int(now), "updated": datetime.datetime.utcfromtimestamp(now).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "gap": round(gap, 3), "bp": tk["BP_USDC"][0], "btc": tk["BTC_USDC"][0], "depth": info,
           "armed": st["armed"], "trades": trades}
    json.dump(out, open("arbp.json", "w"), separators=(",", ":"))
    print("gap %.2f depth %s trades %d" % (gap, info, len(trades)))


if __name__ == "__main__":
    selftest() if "--selftest" in sys.argv else main()
