#!/usr/bin/env bash
# ARBP 모의 아비트라지 기록: 이전 상태 받기 → arbp.py → arbp-data 브랜치에 게시. 실패해도 호출한 워크플로를 깨지 않는다.
set -u
REPO_URL="https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
W=$(mktemp -d); cd "$W"
git init -q -b arbp-data
if git fetch -q --depth=1 "$REPO_URL" arbp-data 2>/dev/null; then git show FETCH_HEAD:arbp.json > old_arbp.json 2>/dev/null || echo '{}' > old_arbp.json; else echo '{}' > old_arbp.json; fi
python3 "$GITHUB_WORKSPACE/scripts/arbp.py" || exit 0
git config user.name "github-actions"; git config user.email "github-actions@users.noreply.github.com"
git add arbp.json && git commit -qm "arbp" || exit 0
for i in 1 2 3; do git push -qf "$REPO_URL" arbp-data && exit 0; sleep 3; done
echo "arbp push 실패" >&2; exit 1
