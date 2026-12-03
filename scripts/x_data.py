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

    cfg = json.load(open(os.path.join(HERE, "x_queries.json"), encoding="utf-8"))
    per = int(cfg.get("max_per_query", 40))

    api = API("accounts.db")
    await api.pool.add_account(
        "burner", "-", "-", "-", cookies=f"auth_token={token}; ct0={ct0}"
    )

    seen = {}
    ok_queries = 0
    for qd in cfg["queries"]:
        try:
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
            ok_queries += 1
            print(f"[{qd['group']}] {qd['q']} -> {n}")
        except Exception as e:  # 한 검색어 실패가 전체를 막지 않게
            print(f"[실패] {qd['q']}: {type(e).__name__}")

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
