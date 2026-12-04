"""X(트위터) 조회수 높은 글 수집 → x.json (GitHub Actions, 부계정 쿠키 사용, 무료).

- 쿠키는 환경변수(Secrets)로만 받는다: X_AUTH_TOKEN, X_CT0  (코드·로그에 출력 금지)
- 검색어는 scripts/x_queries.json
- twscrape 는 로그인된 X 계정이 있어야 동작한다(비공식, 깨질 수 있음). 실패해도 기존 x.json 을 지우지 않는다.
"""
import asyncio
import datetime
import json
import os
import sys

from twscrape import API

KST = datetime.timezone(datetime.timedelta(hours=9))
HERE = os.path.dirname(os.path.abspath(__file__))


async def main():
    token = os.environ.get("X_AUTH_TOKEN", "").strip()
    ct0 = os.environ.get("X_CT0", "").strip()
    if not token or not ct0:
        print("X_AUTH_TOKEN / X_CT0 시크릿이 없음 — 건너뜀")
        sys.exit(0)

    # 값 자체는 출력하지 않고 길이·동일 여부만 확인(붙여넣기 실수 진단용)
    print("쿠키 점검: auth_token 길이=%d, ct0 길이=%d, 서로 같음=%s" % (len(token), len(ct0), token == ct0))

    cfg = json.load(open(os.path.join(HERE, "x_queries.json"), encoding="utf-8"))
    per = int(cfg.get("max_per_query", 40))

    api = API("accounts.db")
    await api.pool.add_account(
        "burner", "-", "-", "-", cookies=f"auth_token={token}; ct0={ct0}"
    )

    try:
        for a in await api.pool.accounts_info():
            print("계정 상태: active=%s locks=%s error=%s" % (a["active"], a.get("locks"), a.get("error_msg")))
    except Exception as e:
        print("계정 상태 조회 실패:", type(e).__name__)

    seen = {}
    ok_queries = 0

    async def run_query(qd):
        n = 0
        async for t in api.search(qd["q"], limit=per):
            n += 1
            if t.id in seen:
                continue
            seen[t.id] = {
                "id": str(t.id),
                "group": qd["group"],
                "user": t.user.username,
                "name": t.user.displayname,
                "text": t.rawContent,
                "created": t.date.astimezone(datetime.timezone.utc).isoformat(),
                "views": int(t.viewCount or 0),
                "likes": int(t.likeCount or 0),
                "rts": int(t.retweetCount or 0),
                "replies": int(t.replyCount or 0),
                "url": t.url,
            }
        return n

    for qd in cfg["queries"]:
        try:
            n = await asyncio.wait_for(run_query(qd), timeout=30)  # 계정 대기로 무한 정지 방지
            ok_queries += 1
            print(f"[{qd['group']}] {qd['q']} -> {n}")
        except asyncio.TimeoutError:
            print(f"[시간초과] {qd['q']} — 계정이 잠겼을 가능성이 커서 중단")
            break
        except Exception as e:  # 한 검색어 실패가 전체를 막지 않게
            print(f"[실패] {qd['q']}: {type(e).__name__}: {str(e)[:150]}")

    if ok_queries == 0 or not seen:
        print("수집 결과 없음 — x.json 갱신 안 함")
        sys.exit(1)

    items = sorted(seen.values(), key=lambda x: x["views"], reverse=True)
    out = {
        "updated": datetime.datetime.now(KST).strftime("%Y-%m-%d %H:%M KST"),
        "items": items,
    }
    with open("x.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print(f"저장: {len(items)}개")


asyncio.run(main())
