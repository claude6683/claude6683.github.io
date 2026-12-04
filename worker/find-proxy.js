// Cloudflare Worker: Find 탭 지갑 조회 (키는 Secret ZERION_KEY 에만 저장, 브라우저에 노출 안 됨)
//  GET /?a=<주소>[&after=<다음페이지 토큰>]
//    EVM(0x...)·솔라나 -> Zerion API (잔액·토큰·거래내역),  비트코인 -> mempool.space (키 불필요)
//  주소 형식을 정규식으로 검증한 값만 외부로 보낸다 (임의 URL 중계 없음). 허용 출처 외 CORS 거부.
const ORIGINS = ["https://claude6683.github.io"];
const RE_EVM = /^0x[0-9a-fA-F]{40}$/;
const RE_BTC = /^(bc1[02-9ac-hj-np-z]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;
const RE_SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const RE_TOKEN = /^[A-Za-z0-9_=.\-]{1,400}$/;
const UA = { "user-agent": "Mozilla/5.0 (compatible; FindTab/1.0)" };

function j(body, status, cors, ttl) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": ttl ? "public, max-age=" + ttl : "no-store" },
  });
}
const num = (x) => (typeof x === "number" && isFinite(x) ? x : null);

// ---------- Zerion (EVM · Solana) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function zerion(path, key) {
  let r;
  for (let i = 0; i < 4; i++) {
    r = await fetch("https://api.zerion.io" + path, {
      headers: { ...UA, accept: "application/json", authorization: "Basic " + btoa(key + ":") },
    });
    if (r.status !== 429) break;
    await sleep(700 + i * 400); // 무료 플랜 초당 요청 제한 -> 잠깐 쉬고 재시도
  }
  if (r.status === 401 || r.status === 403) throw { code: "bad_key", msg: "Zerion 키가 거부됨(만료·오타 확인)" };
  if (r.status === 429) { const hd = ["RateLimit-Org-Second-Limit", "RateLimit-Org-Second-Remaining", "RateLimit-Org-Day-Limit", "RateLimit-Org-Day-Remaining", "Retry-After"].map((k) => k.replace("RateLimit-Org-", "") + "=" + (r.headers.get(k) || "-")).join(" "); let b = ""; try { b = (await r.text()).slice(0, 120); } catch (e) { b = ""; } throw { code: "rate", msg: "Zerion 요청 한도 초과 [" + path.split("?")[0].split("/").slice(-2).join("/") + "] " + hd + " " + b }; }
  if (r.status === 400) throw { code: "bad_addr", msg: "주소를 확인해 줘" };
  if (!r.ok) throw { code: "upstream", msg: "Zerion 응답 오류 " + r.status };
  return r.json();
}
const chainOf = (o) => (o && o.relationships && o.relationships.chain && o.relationships.chain.data && o.relationships.chain.data.id) || "";

async function viaZerion(addr, kind, after, key) {
  const a = encodeURIComponent(addr);
  const txq = "/v1/wallets/" + a + "/transactions/?currency=usd&page%5Bsize%5D=100&filter%5Btrash%5D=only_non_trash" +
    (after ? "&page%5Bafter%5D=" + encodeURIComponent(after) : "");
  if (after) {
    const t = await zerion(txq, key);
    return { kind, address: addr, ...normTx(t) };
  }
  // 무료 플랜(초당 3건)이라 순차 호출
  const pf = await zerion("/v1/wallets/" + a + "/portfolio?currency=usd", key);
  await sleep(350);
  const ps = await zerion("/v1/wallets/" + a + "/positions/?currency=usd&filter%5Bpositions%5D=only_simple&filter%5Btrash%5D=only_non_trash", key);
  await sleep(350);
  const tx = await zerion(txq, key);
  const at = (pf && pf.data && pf.data.attributes) || {};
  const chains = at.positions_distribution_by_chain || {};
  const tokens = ((ps && ps.data) || []).map((p) => {
    const x = p.attributes || {}, f = x.fungible_info || {};
    return {
      sym: String(f.symbol || "?").slice(0, 20), name: String(f.name || "").slice(0, 60), chain: chainOf(p),
      qty: num(x.quantity && x.quantity.float), price: num(x.price), value: num(x.value),
      ch1d: x.changes ? num(x.changes.percent_1d) : null,
    };
  }).sort((p, q) => (q.value || 0) - (p.value || 0));
  return {
    kind, address: addr,
    total: num(at.total && at.total.positions),
    change1d: at.changes ? { abs: num(at.changes.absolute_1d), pct: num(at.changes.percent_1d) } : null,
    chains, tokens, ...normTx(tx),
  };
}

function normTx(t) {
  const txs = ((t && t.data) || []).map((d) => {
    const x = d.attributes || {};
    return {
      t: x.mined_at || null, op: String(x.operation_type || ""), status: String(x.status || ""),
      hash: String(x.hash || ""), chain: chainOf(d), from: String(x.sent_from || ""), to: String(x.sent_to || ""),
      moves: (x.transfers || []).slice(0, 6).map((m) => {
        const f = m.fungible_info || {}, n = m.nft_info || {};
        return { dir: String(m.direction || ""), sym: String(f.symbol || n.name || "?").slice(0, 24),
          qty: num(m.quantity && m.quantity.float), usd: num(m.value) };
      }),
      fee: x.fee ? num(x.fee.value) : null,
    };
  });
  let next = null;
  const ln = t && t.links && t.links.next;
  if (ln) { try { next = new URL(ln).searchParams.get("page[after]"); } catch (e) { next = null; } }
  return { txs, next };
}

// ---------- Bitcoin (mempool.space) ----------
async function viaBtc(addr, after) {
  const base = "https://mempool.space/api";
  const a = encodeURIComponent(addr);
  const txUrl = base + "/address/" + a + (after ? "/txs/chain/" + encodeURIComponent(after) : "/txs");
  const calls = [fetch(txUrl, { headers: UA })];
  if (!after) { calls.push(fetch(base + "/address/" + a, { headers: UA })); calls.push(fetch(base + "/v1/prices", { headers: UA })); }
  const rs = await Promise.all(calls);
  if (rs[0].status === 400) throw { code: "bad_addr", msg: "주소를 확인해 줘" };
  if (!rs[0].ok) throw { code: "upstream", msg: "mempool.space 응답 오류 " + rs[0].status };
  const list = await rs[0].json();
  const txs = (list || []).map((tx) => {
    let inn = 0, out = 0; const ins = new Set(), outs = new Set();
    (tx.vin || []).forEach((v) => { const p = v.prevout || {}; if (p.scriptpubkey_address === addr) inn += p.value || 0; else if (p.scriptpubkey_address) ins.add(p.scriptpubkey_address); });
    (tx.vout || []).forEach((v) => { if (v.scriptpubkey_address === addr) out += v.value || 0; else if (v.scriptpubkey_address) outs.add(v.scriptpubkey_address); });
    const net = (out - inn) / 1e8;
    // 받음: 보낸 쪽(입력) 주소 / 보냄: 입력에 없던 출력 주소(거스름돈 제외)
    let o = net > 0 ? [...ins] : [...outs].filter((x) => !ins.has(x));
    if (!o.length) o = net > 0 ? [...outs] : [...ins];
    const op = net > 0 ? "receive" : net < 0 ? "send" : "self";
    return {
      t: tx.status && tx.status.block_time ? new Date(tx.status.block_time * 1000).toISOString() : null,
      op, status: tx.status && tx.status.confirmed ? "confirmed" : "pending",
      hash: String(tx.txid || ""), chain: "bitcoin", from: net > 0 ? (o[0] || "") : addr, to: net > 0 ? addr : (o[0] || ""),
      moves: [{ dir: net > 0 ? "in" : net < 0 ? "out" : "", sym: "BTC", qty: Math.abs(net), usd: null }],
      fee: null, cp: o.slice(0, 8),
    };
  });
  const conf = (list || []).filter((x) => x.status && x.status.confirmed);
  const next = conf.length >= 25 ? conf[conf.length - 1].txid : null;
  if (after) return { kind: "btc", address: addr, txs, next };
  if (!rs[1].ok) throw { code: "upstream", msg: "mempool.space 응답 오류 " + rs[1].status };
  const info = await rs[1].json();
  let usd = null; try { const pr = await rs[2].json(); usd = num(pr && pr.USD); } catch (e) { usd = null; }
  const cs = info.chain_stats || {}, ms = info.mempool_stats || {};
  const bal = ((cs.funded_txo_sum || 0) - (cs.spent_txo_sum || 0) + (ms.funded_txo_sum || 0) - (ms.spent_txo_sum || 0)) / 1e8;
  return {
    kind: "btc", address: addr, total: usd != null ? bal * usd : null, change1d: null, chains: { bitcoin: usd != null ? bal * usd : 0 },
    tokens: [{ sym: "BTC", name: "Bitcoin", chain: "bitcoin", qty: bal, price: usd, value: usd != null ? bal * usd : null, ch1d: null }],
    txCount: (cs.tx_count || 0) + (ms.tx_count || 0), txs, next,
  };
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("origin") || "";
    const cors = {
      "access-control-allow-methods": "GET, OPTIONS", "access-control-max-age": "86400", "vary": "origin",
    };
    if (ORIGINS.indexOf(origin) >= 0) cors["access-control-allow-origin"] = origin;
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "GET") return j({ error: "method" }, 405, cors);
    if (ORIGINS.indexOf(origin) < 0) return j({ error: "origin", msg: "허용되지 않은 출처" }, 403, cors);

    const url = new URL(req.url);
    const addr = (url.searchParams.get("a") || "").trim();
    const after = (url.searchParams.get("after") || "").trim();
    if (after && !RE_TOKEN.test(after)) return j({ error: "bad_addr", msg: "잘못된 요청" }, 400, cors);

    let kind = null;
    if (RE_EVM.test(addr)) kind = "evm";
    else if (RE_BTC.test(addr)) kind = "btc";
    else if (RE_SOL.test(addr)) kind = "sol";
    if (!kind) return j({ error: "bad_addr", msg: "지원하지 않는 주소 형식 (EVM 0x…, 비트코인, 솔라나)" }, 400, cors);

    const cache = caches.default;
    const ck = new Request(url.origin + "/?a=" + encodeURIComponent(addr) + "&after=" + encodeURIComponent(after));
    const hit = await cache.match(ck);
    if (hit) return new Response(hit.body, { status: 200, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60", "x-cache": "hit" } });

    try {
      let out;
      const key = String(env.ZERION_KEY || "").trim();
      if (key && !/^[\x21-\x7e]+$/.test(key)) {
        let pos = -1, cp = 0; for (let i = 0; i < key.length; i++) { const c = key.charCodeAt(i); if (c < 0x21 || c > 0x7e) { pos = i; cp = c; break; } }
        throw { code: "bad_key", msg: "저장된 Zerion 키 형식 이상 (길이 " + key.length + ", " + (pos + 1) + "번째 문자 U+" + cp.toString(16).toUpperCase() + ") — GitHub Secret을 다시 저장해줘" };
      }
      if (kind === "btc") {
        try { out = await viaBtc(addr, after); }
        catch (e) {
          // 1/3 로 시작하는 32~35자 솔라나 주소와 겹칠 때는 솔라나로 재시도
          if (e && e.code === "bad_addr" && RE_SOL.test(addr)) { kind = "sol"; if (!key) throw { code: "no_key", msg: "Zerion 키가 아직 설정되지 않음" }; out = await viaZerion(addr, "sol", after, key); }
          else throw e;
        }
      } else {
        if (!key) throw { code: "no_key", msg: "Zerion 키가 아직 설정되지 않음 (비트코인 주소는 키 없이 조회 가능)" };
        out = await viaZerion(addr, kind, after, key);
      }
      const body = JSON.stringify(out);
      await cache.put(ck, new Response(body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=120" } }));
      return new Response(body, { headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60" } });
    } catch (e) {
      const st = e && e.code === "rate" ? 429 : e && e.code === "bad_addr" ? 400 : e && e.code === "no_key" ? 503 : 502;
      return j({ error: (e && e.code) || "upstream", msg: (e && e.msg) || "조회 실패" }, st, cors);
    }
  },
};
