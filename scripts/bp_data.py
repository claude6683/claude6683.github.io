"""BP(백팩 토큰) 리포트용 데이터 수집 → bp.json (bp-data 브랜치로 게시).
- backpack.exchange/bp 에서 유통량·스테이킹량·총공급 (실패하면 이전 값 유지)
- 구글뉴스 RSS 에서 백팩 관련 헤드라인 (제목·링크·날짜만)
외부 입력은 숫자 파싱·링크 http(s) 검증만 거치고 그대로 저장한다."""
import json, re, sys, urllib.request, html
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import xml.etree.ElementTree as ET

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36"}

def get(url, timeout=25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")

def num(s):
    s = s.replace(",", "").strip()
    m = re.match(r"^([\d.]+)\s*([MBK]?)", s, re.I)
    if not m:
        return None
    v = float(m.group(1)); u = m.group(2).upper()
    return v * {"": 1, "K": 1e3, "M": 1e6, "B": 1e9}[u]

def scrape():
    out = {}
    try:
        t = html.unescape(re.sub(r"<[^>]+>", " ", get("https://backpack.exchange/bp")))
        t = re.sub(r"\s+", " ", t)
        for key, pat in (("circ", r"Circulating Supply[^\d]{0,20}([\d.,]+\s*[MBK]?)"),
                         ("total", r"Total Supply[^\d]{0,20}([\d.,]+\s*[MBK]?)"),
                         ("staked", r"Total Staked[^\d]{0,20}([\d.,]+\s*[MBK]?)")):
            m = re.search(pat, t, re.I)
            v = num(m.group(1)) if m else None
            if v and 1e6 <= v <= 5e9:
                out[key] = v
        if "circ" not in out:
            m = re.search(r"Circulat\w*(?:\s*Supply)?[^\d]{0,25}([\d.,]+\s*[MBK])", t, re.I) or \
                re.search(r"([\d.,]+\s*[MBK])\s*(?:BP)?\s*Circulat", t, re.I)
            v = num(m.group(1)) if m else None
            if v and 1e6 <= v <= 5e9:
                out["circ"] = v
        if "circ" not in out and "staked" in out:
            m = re.search(r"([\d.]+)\s*%\s*of\s*circulating", t, re.I)
            if m and 1 < float(m.group(1)) <= 100:
                out["circ"] = round(out["staked"] / (float(m.group(1)) / 100), -4)
        if "circ" not in out and "total" in out:
            mc = re.search(r"Market\s*Cap[^\d$]{0,25}\$\s*([\d.,]+\s*[MBK])", t, re.I)
            fv = re.search(r"FDV[^\d$]{0,25}\$\s*([\d.,]+\s*[MBK])", t, re.I)
            a = num(mc.group(1)) if mc else None
            b = num(fv.group(1)) if fv else None
            if a and b and 0.01 < a / b <= 1:
                out["circ"] = round(out["total"] * a / b, -4)
        if "circ" not in out:
            i = t.lower().find("market cap")
            print("circ not found; snippet:", t[max(0, i - 80):i + 200] if i >= 0 else "(no 'market cap')", file=sys.stderr)
    except Exception as e:
        print("scrape fail:", e, file=sys.stderr)
    return out

def news():
    items = []
    for q, hl, gl, ce in (("Backpack exchange BP token", "en-US", "US", "US:en"),
                          ("백팩 거래소 BP", "ko", "KR", "KR:ko")):
        try:
            url = "https://news.google.com/rss/search?q=%s&hl=%s&gl=%s&ceid=%s" % (
                urllib.request.quote(q), hl, gl, ce)
            root = ET.fromstring(get(url))
            for it in root.iter("item"):
                title = (it.findtext("title") or "").strip()
                link = (it.findtext("link") or "").strip()
                if not title or not link.startswith(("http://", "https://")):
                    continue
                if not re.search(r"backpack|백팩", title, re.I):
                    continue
                if re.search(r"statistics|price prediction|trust score|how to buy|가격 전망", title, re.I):
                    continue
                try:
                    dt = parsedate_to_datetime(it.findtext("pubDate")).astimezone(timezone.utc)
                except Exception:
                    continue
                src = (it.findtext("source") or "").strip()
                items.append({"t": title[:200], "u": link, "d": dt.strftime("%Y-%m-%dT%H:%M:%SZ"), "s": src[:60]})
        except Exception as e:
            print("news fail:", q, e, file=sys.stderr)
    seen, out = set(), []
    for x in sorted(items, key=lambda x: x["d"], reverse=True):
        k = re.sub(r"\W+", "", x["t"].lower())[:60]
        if k in seen:
            continue
        seen.add(k); out.append(x)
    return out[:20]

def main():
    old = {}
    try:
        old = json.load(open("old_bp.json", encoding="utf-8"))
    except Exception:
        pass
    sc = scrape()
    res = {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "circ": sc.get("circ", old.get("circ")),
        "total": sc.get("total", old.get("total")),
        "staked": sc.get("staked", old.get("staked")),
        "supply_ok": bool(sc.get("circ") and sc.get("staked")),
        "supply_updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if sc.get("circ") and sc.get("staked") else old.get("supply_updated"),
        "news": news() or old.get("news", []),
    }
    json.dump(res, open("bp.json", "w", encoding="utf-8"), ensure_ascii=False)
    print({k: (v if k != "news" else len(v)) for k, v in res.items()})

main()
