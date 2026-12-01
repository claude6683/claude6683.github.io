/* 진입·청산 알림: 저장소에 이슈를 만들면 GitHub이 계정 이메일로 알림 메일을 보낸다 (Claude·비밀번호 불필요).
 * 같은 이벤트는 제목 키로 중복 생성하지 않고, 만든 이슈는 바로 닫아 목록을 깨끗하게 유지한다. */
'use strict';
const fs = require('fs');
const REPO = process.env.GITHUB_REPOSITORY, TOKEN = process.env.GH_TOKEN, OWNER = (REPO || '').split('/')[0];
const f0 = v => Math.round(v * 100) / 100;
const kst = t => new Date((t + 32400) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const API = 'https://api.github.com/repos/' + REPO;
async function gh(path, opt) {
  const r = await fetch(API + path, Object.assign({ signal: AbortSignal.timeout(30000), headers: { authorization: 'Bearer ' + TOKEN, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'x-github-api-version': '2022-11-28' } }, opt || {}));
  if (!r.ok) throw new Error(path + ' http ' + r.status);
  return r.json();
}
(async () => {
  const file = process.argv[2] || 'ai_notify.json';
  if (!fs.existsSync(file)) return;
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!list.length) { console.log('no events to notify'); return; }
  const have = (await gh('/issues?state=all&labels=ai-trade&per_page=100')).map(i => i.title);
  for (const { sym, ev, equity } of list) {
    const key = `AI-${sym}-${ev.t}-${ev.type}`;
    if (have.some(t => t.includes(key))) { console.log('skip dup', key); continue; }
    let head, body;
    if (ev.type === 'CLOSE') {
      const p = ev.pnl || 0;
      head = `${sym} ${ev.side === 'L' ? '롱' : '숏'} 청산 ${p >= 0 ? '+' : ''}${Math.round(p)}$ (${ev.why})`;
      body = `**${sym} ${ev.side === 'L' ? '롱' : '숏'} 포지션 청산** (${ev.why})\n\n- 시각: ${kst(ev.t)} (KST)\n- 청산가: ${f0(ev.price)}\n- 손익: ${p >= 0 ? '+' : ''}${Math.round(p)}$\n- 현재 계좌 자산: ${Math.round(equity)}$\n\n**근거**\n${ev.reason}`;
    } else {
      const buy = ev.type === 'BUY';
      head = `${sym} ${buy ? 'BUY 롱 진입' : 'SELL 숏 진입'} @ ${f0(ev.price)}`;
      body = `**${sym} ${buy ? 'BUY (롱 진입)' : 'SELL (숏 진입)'}**\n\n- 시각: ${kst(ev.t)} (KST)\n- 진입가: ${f0(ev.price)}\n- 손절: ${f0(ev.stop)} / 목표: ${f0(ev.target)}\n- 수량: ${ev.qty.toFixed(4)}\n\n**근거**\n${ev.reason}`;
    }
    body += `\n\n— 모의거래 알림입니다. 실제 주문이 아닙니다. 차트: https://claude6683.github.io/ai/\n\n@${OWNER}`;
    const is = await gh('/issues', { method: 'POST', body: JSON.stringify({ title: `[${key}] ${head}`, body, labels: ['ai-trade'], assignees: [OWNER] }) });
    await gh('/issues/' + is.number, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
    console.log('notified', key);
  }
})().catch(e => { console.error('NOTIFY FAILED', e.message); process.exit(1); });
