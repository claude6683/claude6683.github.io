"""Dashboard 용 데이터: 12종목 52주 최저가(종가 기준) + 뉴스(Flow 속보 4·미증시 3·한국증시 3·코인 3)를 dash.json 으로 저장 (GitHub Actions)."""
import datetime
import json
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

import pandas as pd
import yfinance as yf

# 시세코드(시트의 '시세코드' 열) -> 야후 티커
YF = {
    "CURRENCY:BTCUSD": "BTC-USD", "CURRENCY:ETHUSD": "ETH-USD", "FUT:NQ=F": "NQ=F", "FUT:ES=F": "ES=F", "FUT:GC=F": "GC=F",
    "FUT:CL=F": "CL=F", "KRX:KOSPI": "^KS11", "KRX:005930": "005930.KS", "KRX:035420": "035420.KS",
    "CURRENCY:USDKRW": "KRW=X", "NYSEARCA:SCHD": "SCHD", "NYSEARCA:SCHG": "SCHG",
}
UA = {"user-agent": "Mozilla/5.0"}


def lows():
    out = {}
    for code, tk in YF.items():
        try:
            df = yf.download(tk, period="1y", interval="1d", auto_adjust=False, progress=False)
            if isinstance(df.columns, pd.MultiIndex):
                df.columns = df.columns.get_level_values(0)
            c = df["Close"].dropna()
            if len(c):
                out[code] = round(float(c.min()), 4)
        except Exception as e:
            print("low fail", code, e)
    try:  # Backpack(BP) = 코인게코
        u = "https://api.coingecko.com/api/v3/coins/backpack/market_chart?vs_currency=usd&days=365&interval=daily"
        j = json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30))
        out["COINGECKO:backpack"] = round(min(p[1] for p in j["prices"]), 6)
    except Exception as e:
        print("low fail backpack", e)
    return out


NEWS = [  # (분류, 검색어, 개수)
    ("미증시", "(뉴욕증시 OR 나스닥 OR 미국증시) -비트코인 -코인 -이더리움 -가상자산", 3),
    ("한국증시", "코스피 OR 코스닥", 3),
    ("코인", "비트코인 OR 가상자산", 3),
]


def flow_news(n=4):
    """Followin 텔레그램 공개 채널(t.me/s/followin_ko)의 최신 헤드라인 n건. 링크는 쓰지 않는다."""
    import html
    import re
    raw, last = None, None
    for k in range(3):
        try:
            raw = urllib.request.urlopen(urllib.request.Request("https://t.me/s/followin_ko", headers=UA), timeout=30).read().decode("utf-8", "replace")
            break
        except Exception as e:
            last = e
            time.sleep(2 * (k + 1))
    if raw is None:
        print("flow news fail", last)
        return []
    rows, seen = [], set()
    for blk in raw.split('tgme_widget_message_wrap')[1:]:
        m = re.search(r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>', blk, re.S)
        tm = re.search(r'<time[^>]*datetime="([^"]+)"', blk)
        if not m or not tm:
            continue
        txt = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", "\n", m.group(1))))
        lines = [x.strip() for x in txt.split("\n") if x.strip()]
        if not lines:
            continue
        t = re.sub(r"\s*[—–-]*\s*🔗.*$", "", lines[0]).strip()   # 끝의 "—🔗link" 제거
        if not t:
            continue
        if len(t) > 140:
            t = t[:139] + "…"
        try:
            at = int(datetime.datetime.fromisoformat(tm.group(1)).timestamp())
        except Exception:
            continue
        if t in seen:
            continue
        seen.add(t)
        rows.append({"cat": "Flow 속보", "at": at, "t": t, "src": "Followin", "l": ""})
    rows.sort(key=lambda r: -r["at"])
    return rows[:n]


def save_news(n=4):
    """세이브티커 SAVE PICK 속보 최신 n건."""
    u = "https://www.saveticker.com/api/news/list?page=1&page_size=40&sort=created_at_desc&label_group=2&label_name=1"
    try:
        j = json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30))
    except Exception as e:
        print("save news fail", e)
        return []
    rows = []
    for x in j.get("news_list", []):
        if x.get("channel") != "save-pick" or not any(l.get("name") == "속보" for l in x.get("content_labels", [])):
            continue
        try:
            at = int(datetime.datetime.fromisoformat(x["created_at"].replace("Z", "+00:00")).timestamp())
        except Exception:
            at = 0
        rows.append({"cat": "Save", "at": at, "t": (x.get("title") or "").strip(), "src": x.get("source") or "SAVE PICK",
                     "l": "https://www.saveticker.com/news?label_group=2"})
    rows.sort(key=lambda r: -r["at"])
    return rows[:n]


def news():
    items = flow_news(4)
    for cat, q, n in NEWS:
        u = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
            {"q": q + " when:1d", "hl": "ko", "gl": "KR", "ceid": "KR:ko"})
        try:
            root = ET.fromstring(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30).read())
        except Exception as e:
            print("news fail", cat, e)
            continue
        rows, seen = [], set()
        for it in root.iter("item"):
            title = (it.findtext("title") or "").strip()
            src = (it.findtext("source") or "").strip()
            if src and title.endswith(" - " + src):
                title = title[: -len(" - " + src)]
            key = title[:18]
            if not title or key in seen:
                continue
            seen.add(key)
            try:
                at = parsedate_to_datetime(it.findtext("pubDate")).timestamp()
            except Exception:
                at = 0
            rows.append({"cat": cat, "at": int(at), "t": title, "src": src, "l": it.findtext("link") or ""})
        rows.sort(key=lambda r: -r["at"])
        items += rows[:n]
    return items


MON = {"NASDAQ": "NQ=F", "S&P": "ES=F", "KOSPI": "^KS11", "US10Y": "^TNX", "BTC": "BTC-USD",
       "USDKRW": "KRW=X", "GOLD": "GC=F", "WTI": "CL=F"}


def mon():
    """시트(Apps Script) 시세가 비었을 때 쓰는 예비 시세: 현재가 + 전일 대비 비율."""
    res = []
    for name, tk in MON.items():
        try:
            df = yf.download(tk, period="5d", interval="1d", auto_adjust=False, progress=False)
            if isinstance(df.columns, pd.MultiIndex):
                df.columns = df.columns.get_level_values(0)
            c = df["Close"].dropna()
            if len(c) >= 2:
                res.append({"t": name, "p": round(float(c.iloc[-1]), 4), "c": float(c.iloc[-1] / c.iloc[-2] - 1)})
        except Exception as e:
            print("mon fail", name, e)
    return res


def ko(text):
    """영어 제목을 한글로 번역 (한글이 이미 있으면 그대로, 실패하면 원문)."""
    if not text or any("\uac00" <= ch <= "\ud7a3" for ch in text):
        return text
    try:
        u = "https://translate.googleapis.com/translate_a/single?" + urllib.parse.urlencode(
            {"client": "gtx", "sl": "auto", "tl": "ko", "dt": "t", "q": text})
        j = json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=20))
        out = "".join(seg[0] for seg in j[0] if seg and seg[0])
        return out.strip() or text
    except Exception as e:
        print("translate fail", e)
        return text


def spcx_news():
    """SPCX(SpaceX) 관련 뉴스만: 핫이슈 10(관련도순) + 속보 20(최신순)."""
    rows, seen = [], set()
    for q, hl, gl, ceid in [("SPCX OR SpaceX 상장 OR 스페이스X when:2d", "ko", "KR", "KR:ko"), ("SPCX OR SpaceX IPO when:2d", "en-US", "US", "US:en")]:
        u = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": q, "hl": hl, "gl": gl, "ceid": ceid})
        try:
            root = ET.fromstring(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30).read())
        except Exception as e:
            print("spcx news fail", e)
            continue
        for rank, it in enumerate(root.iter("item")):
            title = (it.findtext("title") or "").strip()
            src = (it.findtext("source") or "").strip()
            if src and title.endswith(" - " + src):
                title = title[: -len(" - " + src)]
            key = title[:18].lower()
            if not title or key in seen:
                continue
            seen.add(key)
            try:
                at = int(parsedate_to_datetime(it.findtext("pubDate")).timestamp())
            except Exception:
                at = 0
            rows.append({"at": at, "t": title, "src": src, "l": it.findtext("link") or "", "rank": rank})
    issues = sorted(rows, key=lambda r: r["rank"])[:10]
    latest = sorted(rows, key=lambda r: -r["at"])[:20]
    cache = {}
    for r in issues + latest:   # 같은 기사는 한 번만 번역
        if r["t"] not in cache:
            cache[r["t"]] = ko(r["t"])
        r["o"] = r["t"]
        r["t"] = cache[r["t"]]
    return {"at": int(time.time()), "issues": issues, "list": latest}


out = {"updated": int(time.time()), "lows": lows(), "news": news(), "mon": mon(), "spcx": spcx_news()}
try:
    import dash_extra
    out.update(dash_extra.build())
except Exception as e:  # 추가 데이터 실패해도 기존 데이터는 유지
    print("extra fail", e)
if not out["lows"] and not out["news"]:
    raise SystemExit("no data")
json.dump(out, open("dash.json", "w"), ensure_ascii=False, separators=(",", ":"))
print({"lows": len(out["lows"]), "news": len(out["news"])})
