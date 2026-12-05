"""UPT 탭용 데이터 수집 → upt.json (upt-data 브랜치로 게시).
- 고정 10종목(WANT) 시총 순위: CoinGecko(실패 시 CoinPaprika, 그것도 실패 시 이전 upt.json의 명단)
- 업비트 원화(KRW) 마켓에 상장된 것만 남김
- 업비트 시세·캔들로 현재가 / 1일·1주·1달 변화 / 52주 고점·저점 / 1M 저점 대비 계산 (모두 원화 기준)
외부 값은 숫자·짧은 문자열로만 검증해서 저장한다."""
import json, os, re, sys, time, urllib.request, urllib.parse
from datetime import datetime, timezone, timedelta

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36",
      "Accept": "application/json"}
UPBIT = "https://api.upbit.com/v1"
STABLE = {"USDT", "USDC", "DAI", "USDE", "FDUSD", "PYUSD", "USD1", "USDS", "TUSD", "USDD", "BUSD", "USDG", "RLUSD", "FRAX", "LUSD", "GUSD"}
WANT = ["LIT", "UNI", "XAUT", "XRP", "HYPE", "SOL", "AVAX", "AAVE", "BTC", "ETH"]  # 표시할 종목(고정)
NOW = datetime.now(timezone.utc)


def get(url, timeout=25, tries=4):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8", "replace"))
        except Exception as e:  # 429 등은 잠깐 쉬고 재시도
            last = e
            time.sleep(1.5 * (i + 1))
    raise last


def top100():
    """[(심볼, 시총순위, 달러가격)] 시총순위 오름차순"""
    try:
        d = get("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false")
        out = [(str(c["symbol"]).upper(), int(c["market_cap_rank"]), c.get("current_price")) for c in d if c.get("symbol") and c.get("market_cap_rank")]
        if len(out) >= 50:
            return out, "coingecko"
    except Exception as e:
        print("coingecko fail:", e, file=sys.stderr)
    try:
        d = get("https://api.coinpaprika.com/v1/tickers?quotes=USD", timeout=60)
        d = [c for c in d if c.get("rank") and c["rank"] <= 300]
        d.sort(key=lambda c: c["rank"])
        out = [(str(c["symbol"]).upper(), int(c["rank"]), ((c.get("quotes") or {}).get("USD") or {}).get("price")) for c in d]
        if len(out) >= 50:
            return out, "coinpaprika"
    except Exception as e:
        print("coinpaprika fail:", e, file=sys.stderr)
    try:
        old = json.load(open("old_upt.json"))
        return [(r["sym"], r["rank"], None) for r in old["rows"]], "previous"
    except Exception as e:
        print("previous fail:", e, file=sys.stderr)
    return [], "none"


def ts(s):  # "2026-12-05T01:00:00" (UTC) -> datetime
    return datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)


def candles(kind, market, count, to=None):
    q = {"market": market, "count": count}
    if to:
        q["to"] = to
    time.sleep(0.13)  # 업비트 캔들 초당 10회 제한
    d = get(UPBIT + "/candles/" + kind + "?" + urllib.parse.urlencode(q))
    return d if isinstance(d, list) else []


def price_at(c4, t):
    """4시간봉(오름차순 [(시작, 시가, 종가)])에서 시각 t 의 가격(봉 안에서 시가→종가 선형 보간)"""
    prev = None
    for st, o, c in c4:
        if st <= t < st + timedelta(hours=4):
            f = (t - st).total_seconds() / 14400
            return o + (c - o) * f
        if st <= t:
            prev = c
    return prev  # 빈 구간이면 직전 봉 종가, 그보다 앞이면 None


def price_1h(mk, price):
    """1시간 전 가격: 1분봉(최근 ~70분)에서 NOW-1h 를 덮는 봉의 종가"""
    t = NOW - timedelta(hours=1)
    best = None
    for c in candles("minutes/1", mk, 75):
        st = ts(c["candle_date_time_utc"])
        if st <= t and (best is None or st > best[0]):
            best = (st, float(c["trade_price"]))
    return best[1] if best else None


def pct(a, b):
    return None if not b else round((a / b - 1) * 100, 2)


def main():
    markets = get(UPBIT + "/market/all?is_details=false")
    krw = {}
    for m in markets:
        mk = str(m.get("market", ""))
        if mk.startswith("KRW-"):
            krw[mk[4:].upper()] = (mk, str(m.get("korean_name", ""))[:30], str(m.get("english_name", ""))[:40])
    tops, src = top100()
    print("top100 source:", src, "count:", len(tops), "upbit krw:", len(krw), file=sys.stderr)

    picked, seen, usd = [], set(), {}
    for sym, rank, up in tops:
        if sym in WANT and sym in krw and sym not in seen and re.fullmatch(r"[A-Z0-9]{1,12}", sym):
            seen.add(sym)
            picked.append((sym, rank))
            usd[sym] = up
    if not picked:
        print("no coins picked — keep old data", file=sys.stderr)
        sys.exit(1)

    tick = {}
    mks = [krw[s][0] for s, _ in picked]
    if "KRW-USDT" not in mks:
        mks.append("KRW-USDT")
    for i in range(0, len(mks), 40):
        for t in get(UPBIT + "/ticker?markets=" + ",".join(mks[i:i + 40])):
            tick[t["market"]] = t
    fx = float(tick["KRW-USDT"]["trade_price"]) if "KRW-USDT" in tick else None  # 원/달러 대용

    rows = []
    for sym, rank in picked:
        mk, kname, ename = krw[sym]
        try:
            price = float(tick[mk]["trade_price"])
            # 심볼만 같은 다른 코인(예: 업비트 USDS ≠ 시총 순위의 USDS) 거르기: 달러가격×환율과 크게 다르면 제외
            u = usd.get(sym)
            if fx and isinstance(u, (int, float)) and u > 0 and not 0.6 < price / (u * fx) < 1.6:
                print("skip (symbol mismatch)", sym, price, u * fx, file=sys.stderr)
                continue
            # 4시간봉 200개 ≈ 33일 → 1일·1주·1달 기준가, 1M 저점
            c4d = candles("minutes/240", mk, 200)
            c4 = sorted(((ts(c["candle_date_time_utc"]), float(c["opening_price"]), float(c["trade_price"]), float(c["low_price"])) for c in c4d), key=lambda x: x[0])
            c4p = [(a, b, c) for a, b, c, _ in c4]
            low1m = min([l for st, _, _, l in c4 if st >= NOW - timedelta(days=30)] + [price])
            # 일봉 2번(200+200) ≈ 400일 → 52주 고점·저점
            d1 = candles("days", mk, 200)
            d2 = candles("days", mk, 200, d1[-1]["candle_date_time_utc"]) if len(d1) == 200 else []
            allc = d1 + d2
            win = [c for c in allc if ts(c["candle_date_time_utc"]) >= NOW - timedelta(days=365)]
            hi = max([float(c["high_price"]) for c in win] + [price])
            lo = min([float(c["low_price"]) for c in win] + [price])
            short = len(allc) < 365  # 상장 1년 미만 → 있는 기간만으로 계산
            r = {
                "sym": sym, "rank": rank, "name": kname or ename, "en": ename,
                "price": price,
                "h1": pct(price, price_1h(mk, price)),
                "d1": pct(price, price_at(c4p, NOW - timedelta(days=1))),
                "w1": pct(price, price_at(c4p, NOW - timedelta(days=7))),
                "m1": pct(price, price_at(c4p, NOW - timedelta(days=30))),
                "hi": pct(price, hi), "lo": pct(price, lo), "lo1m": pct(price, low1m),
                "stable": sym in STABLE, "short": short,
            }
            rows.append(r)
        except Exception as e:
            print("skip", sym, e, file=sys.stderr)

    if len(rows) < max(1, len(WANT) - 2) or len(rows) < len(picked) - 2:  # 호출 실패로 많이 빠지면 이전 데이터 유지
        print("too few rows (%d/%d) — keep old data" % (len(rows), len(picked)), file=sys.stderr)
        sys.exit(1)
    rows.sort(key=lambda r: r["rank"])
    out = {"updated": NOW.strftime("%Y-%m-%dT%H:%M:%SZ"), "mcap_source": src, "n": len(rows), "rows": rows}
    with open("upt.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("ok rows:", len(rows), file=sys.stderr)


if __name__ == "__main__":
    main()
