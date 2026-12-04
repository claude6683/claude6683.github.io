// Cloudflare Worker: Find 탭 지갑 조회 (키는 Secret ZERION_KEY 에만 저장, 브라우저에 노출 안 됨)
//  GET /?a=<주소>[&after=<다음페이지 토큰>]
//    EVM(0x...)·솔라나 -> Zerion API (잔액·토큰·거래내역),  비트코인 -> mempool.space (키 불필요)
//  주소 형식을 정규식으로 검증한 값만 외부로 보낸다 (임의 URL 중계 없음). 허용 출처 외 CORS 거부.
const ORIGINS = ["https://claude6683.github.io"];
const RE_EVM = /^0x[0-9a-fA-F]{40}$/;
const RE_BTC = /^(bc1[02-9ac-hj-np-z]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;
const RE_SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const RE_TOKEN = /^[A-Za-z0-9_=.\-]{1,1500}$/;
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
    if (Number(r.headers.get("Retry-After") || 0) > 5) break; // 한참 막힌 경우엔 재시도 없이 바로 대체 경로로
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


// ---------- EVM 대체 경로: Blockscout 공개 API (Zerion 한도 초과·키 없음일 때) ----------
const BS = [
  ["ethereum", "eth.blockscout.com", "ETH"], ["base", "base.blockscout.com", "ETH"], ["optimism", "optimism.blockscout.com", "ETH"],
  ["arbitrum", "arbitrum.blockscout.com", "ETH"], ["polygon", "polygon.blockscout.com", "POL"],
  ["hyperevm", "hyperliquid.cloud.blockscout.com", "HYPE"],
];
// ---------- Hyperliquid (키 없는 공개 Info API) ----------
async function hlPost(body) {
  const c = new AbortController(); const tm = setTimeout(() => c.abort(), 9000);
  try {
    const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { ...UA, "content-type": "application/json" }, body: JSON.stringify(body), signal: c.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; } finally { clearTimeout(tm); }
}
async function hlMids() { const m = await hlPost({ type: "allMids" }); return m && typeof m === "object" ? m : {}; }
async function evmRpcBal(addr) {
  const c = new AbortController(); const tm = setTimeout(() => c.abort(), 8000);
  try {
    const r = await fetch("https://rpc.hyperliquid.xyz/evm", { method: "POST", headers: { ...UA, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [addr, "latest"] }), signal: c.signal });
    const j = await r.json(); return j && /^0x[0-9a-f]+$/i.test(j.result || "") ? Number(BigInt(j.result)) / 1e18 : null;
  } catch (e) { return null; } finally { clearTimeout(tm); }
}
const n0 = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
async function viaHyperCore(addr) {
  const a = addr.toLowerCase();
  const [perp, spot, meta, fills] = await Promise.all([
    hlPost({ type: "clearinghouseState", user: a }), hlPost({ type: "spotClearinghouseState", user: a }),
    hlPost({ type: "spotMetaAndAssetCtxs" }), hlPost({ type: "userFills", user: a }),
  ]);
  if (!perp && !spot) throw { code: "upstream", msg: "Hyperliquid 응답 없음" };
  const px = { 0: 1 };
  if (Array.isArray(meta) && meta[0] && Array.isArray(meta[0].universe) && Array.isArray(meta[1])) {
    meta[0].universe.forEach((u, i) => { const c = meta[1][u && u.index != null ? u.index : i]; if (u && Array.isArray(u.tokens) && u.tokens[1] === 0 && c) { const p = n0(c.markPx || c.midPx); if (p > 0 && px[u.tokens[0]] == null) px[u.tokens[0]] = p; } });
  }
  const bal = ((spot && spot.balances) || []).map((b) => {
    const q = n0(b.total), p = px[b.token] != null ? px[b.token] : null;
    return { sym: String(b.coin || "?").slice(0, 20), qty: q, price: p, value: p != null ? q * p : null };
  }).filter((b) => b.qty > 0).sort((x, y) => (y.value || 0) - (x.value || 0)).slice(0, 60);
  const ms = (perp && perp.marginSummary) || {};
  const positions = ((perp && perp.assetPositions) || []).map((x) => x.position || {}).map((p) => ({
    coin: String(p.coin || "?").slice(0, 20), size: n0(p.szi), entry: n0(p.entryPx), value: n0(p.positionValue), pnl: n0(p.unrealizedPnl),
    lev: p.leverage ? n0(p.leverage.value) : null, liq: p.liquidationPx != null ? n0(p.liquidationPx) : null,
  })).filter((p) => p.size !== 0);
  const fl = (Array.isArray(fills) ? fills : []).slice(0, 50).map((f) => ({
    t: f.time ? new Date(Number(f.time)).toISOString() : null, coin: String(f.coin || "?").slice(0, 24), dir: String(f.dir || "").slice(0, 40),
    px: n0(f.px), sz: n0(f.sz), pnl: n0(f.closedPnl), fee: n0(f.fee), hash: /^0x[0-9a-f]{64}$/i.test(f.hash || "") ? f.hash : "",
  }));
  const spotTotal = bal.reduce((s, b) => s + (b.value || 0), 0);
  return { address: addr, perp: { accountValue: n0(ms.accountValue), withdrawable: perp ? n0(perp.withdrawable) : 0, positions }, spot: bal, spotTotal, fills: fl };
}
async function bsGet(host, path, qs) {
  const c = new AbortController(); const tm = setTimeout(() => c.abort(), 9000);
  try {
    const r = await fetch("https://" + host + "/api/v2" + path + (qs ? "?" + qs : ""), { headers: { ...UA, accept: "application/json" }, signal: c.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; } finally { clearTimeout(tm); }
}
const B64 = (o) => "bs." + btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_");
const UB64 = (t) => { try { return JSON.parse(atob(t.replace(/^bs\./, "").replace(/-/g, "+").replace(/_/g, "/"))); } catch (e) { return null; } };
function bsQs(o) { return Object.keys(o || {}).filter((k) => /^[a-z_]{1,30}$/.test(k)).map((k) => k + "=" + encodeURIComponent(String(o[k]))).join("&"); }

async function viaBlockscout(addr, after) {
  const prev = after ? UB64(after) : null;
  if (after && !prev) throw { code: "bad_addr", msg: "잘못된 요청" };
  const me = addr.toLowerCase();
  const mids = prev ? {} : await hlMids();
  const res = await Promise.all(BS.map(async ([chain, host, sym]) => {
    if (prev && !prev[chain]) return { chain, txs: [], next: null, tokens: [], native: 0 };
    const [info, toks, txs] = await Promise.all([
      prev ? null : bsGet(host, "/addresses/" + addr),
      prev ? null : bsGet(host, "/addresses/" + addr + "/token-balances"),
      bsGet(host, "/addresses/" + addr + "/transactions", prev ? bsQs(prev[chain]) : ""),
    ]);
    const out = { chain, tokens: [], native: 0, txs: [], next: null, ok: !!(txs || info) };
    if (info) {
      const q = Number(info.coin_balance || 0) / 1e18, px = info.exchange_rate != null ? Number(info.exchange_rate) : (n0(mids[sym]) > 0 ? n0(mids[sym]) : null);
      out.native = px != null ? q * px : 0;
      if (q > 0) out.tokens.push({ sym, name: sym + " (native)", chain, qty: q, price: px, value: px != null ? q * px : null, ch1d: null });
    }
    if (!info && !prev && chain === "hyperevm") {
      const q = await evmRpcBal(addr), px = n0(mids[sym]) > 0 ? n0(mids[sym]) : null;
      if (q != null) { out.ok = true; out.native = px != null ? q * px : 0; if (q > 0) out.tokens.push({ sym, name: sym + " (native)", chain, qty: q, price: px, value: px != null ? q * px : null, ch1d: null }); }
    }
    (Array.isArray(toks) ? toks : []).forEach((t) => {
      const tk = t.token || {}; if (tk.type !== "ERC-20" || tk.exchange_rate == null) return;
      const q = Number(t.value || 0) / Math.pow(10, Number(tk.decimals || 0)), px = Number(tk.exchange_rate);
      if (!(q > 0) || !isFinite(q * px)) return;
      out.tokens.push({ sym: String(tk.symbol || "?").slice(0, 20), name: String(tk.name || "").slice(0, 60), chain, qty: q, price: px, value: q * px, ch1d: null });
      out.native += q * px;
    });
    ((txs && txs.items) || []).forEach((x) => {
      const f = String((x.from && x.from.hash) || "").toLowerCase(), to = String((x.to && x.to.hash) || "").toLowerCase();
      const v = Number(x.value || 0) / 1e18, dir = f === me ? "out" : "in";
      out.txs.push({
        t: x.timestamp || null, op: v > 0 ? (f === me && to === me ? "self" : f === me ? "send" : "receive") : "execute",
        status: x.status === "error" ? "failed" : "confirmed", hash: String(x.hash || ""), chain,
        from: (x.from && x.from.hash) || "", to: (x.to && x.to.hash) || "",
        moves: v > 0 ? [{ dir, sym, qty: v, usd: null }] : [], fee: null,
      });
    });
    if (txs && txs.next_page_params) out.next = txs.next_page_params;
    return out;
  }));
  const nextTok = {}; res.forEach((r) => { if (r.next) nextTok[r.chain] = r.next; });
  const txs = res.flatMap((r) => r.txs).sort((a, b) => String(b.t || "").localeCompare(String(a.t || ""))).slice(0, 150);
  const next = Object.keys(nextTok).length ? B64(nextTok) : null;
  if (after) return { kind: "evm", address: addr, txs, next, src: "blockscout" };
  if (!res.some((r) => r.ok)) throw { code: "upstream", msg: "Blockscout 응답 없음" };
  const chains = {}; res.forEach((r) => { if (r.native > 0) chains[r.chain] = r.native; });
  const tokens = res.flatMap((r) => r.tokens).sort((a, b) => (b.value || 0) - (a.value || 0));
  const total = tokens.reduce((s, t) => s + (t.value || 0), 0);
  return { kind: "evm", address: addr, total, change1d: null, chains, tokens, txs, next, src: "blockscout", failed: res.filter((r) => !r.ok).map((r) => r.chain) };
}

// ---------- EVM 1순위: Alchemy Portfolio·Transfers API (무료 키, 여러 체인 한 번에) ----------
const AL = {
  "eth-mainnet": ["ethereum", "ETH"], "base-mainnet": ["base", "ETH"], "arb-mainnet": ["arbitrum", "ETH"], "opt-mainnet": ["optimism", "ETH"],
  "matic-mainnet": ["polygon", "POL"], "bnb-mainnet": ["binance-smart-chain", "BNB"], "avax-mainnet": ["avalanche", "AVAX"],
  "gnosis-mainnet": ["gnosis", "xDAI"], "celo-mainnet": ["celo", "CELO"], "ronin-mainnet": ["ronin", "RON"],
};
const AL_IDS = Object.keys(AL);
async function alPost(key, path, body) {
  const c = new AbortController(); const tm = setTimeout(() => c.abort(), 12000);
  try {
    const r = await fetch("https://api.g.alchemy.com/data/v1/" + key + path, { method: "POST", headers: { ...UA, "content-type": "application/json" }, body: JSON.stringify(body), signal: c.signal });
    if (r.status === 429) throw { code: "rate", msg: "Alchemy 한도 초과" };
    if (r.status === 401 || r.status === 403) throw { code: "bad_key", msg: "Alchemy 키 거부됨" };
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { if (e && e.code) throw e; return null; } finally { clearTimeout(tm); }
}
const AB64 = (o) => "al." + btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_");
const AUB64 = (t) => { try { const o = JSON.parse(atob(t.replace(/^al\./, "").replace(/-/g, "+").replace(/_/g, "/"))); return o && typeof o === "object" ? o : null; } catch (e) { return null; } };
async function alTransfers(key, addr, after) {
  const prev = after ? AUB64(after) : null;
  if (after && !prev) throw { code: "bad_addr", msg: "잘못된 요청" };
  const groups = [AL_IDS.slice(0, 5), AL_IDS.slice(5, 10)];
  const me = addr.toLowerCase();
  const res = await Promise.all(groups.map(async (nets, i) => {
    if (prev && prev["g" + i] == null) return { txs: [], next: null, ok: true };
    const body = { address: addr, networks: nets, category: ["external", "erc20"], order: "desc", maxCount: 50 };
    if (prev && typeof prev["g" + i] === "string" && /^[A-Za-z0-9_=\-]{1,1500}$/.test(prev["g" + i])) body.pageKey = prev["g" + i];
    const r = await alPost(key, "/transfers/by-address", body);
    if (!r) return { txs: [], next: null, ok: false };
    const txs = (r.transfers || []).map((t) => {
      const f = String(t.from || "").toLowerCase(), to = String(t.to || "").toLowerCase(), fu = t.fungible || {};
      const net = AL[t.network] || [String(t.network || "").slice(0, 20), ""];
      const dir = f === me ? "out" : "in", q = n0(fu.value);
      return {
        t: t.blockTimestamp || null, op: f === me && to === me ? "self" : f === me ? "send" : "receive", status: "confirmed",
        hash: String(t.hash || ""), chain: net[0], from: t.from || "", to: t.to || "",
        moves: q > 0 ? [{ dir, sym: String(fu.asset || (t.category === "external" ? net[1] : "?")).slice(0, 20), qty: q, usd: null }] : [], fee: null,
      };
    });
    return { txs, next: r.pageKey || null, ok: true };
  }));
  const nextTok = {}; res.forEach((r, i) => { if (r.next) nextTok["g" + i] = r.next; });
  return { txs: res.flatMap((r) => r.txs).sort((a, b) => String(b.t || "").localeCompare(String(a.t || ""))).slice(0, 150), next: Object.keys(nextTok).length ? AB64(nextTok) : null, ok: res.some((r) => r.ok) };
}
async function viaAlchemy(addr, after, key) {
  if (!/^[A-Za-z0-9_\-]{10,80}$/.test(key)) throw { code: "bad_key", msg: "Alchemy 키 형식 이상" };
  if (after) { const t = await alTransfers(key, addr, after); return { kind: "evm", address: addr, txs: t.txs, next: t.next, src: "alchemy" }; }
  const [tk, tr, mids, hb] = await Promise.all([
    Promise.all([AL_IDS.slice(0, 5), AL_IDS.slice(5, 10)].map((nets) => alPost(key, "/assets/tokens/by-address", { addresses: [{ address: addr, networks: nets }], withMetadata: true, withPrices: true, includeNativeTokens: true, includeErc20Tokens: true }))),
    alTransfers(key, addr, ""), hlMids(), evmRpcBal(addr),
  ]);
  if (tk.every((x) => !x) && !tr.ok) throw { code: "upstream", msg: "Alchemy 응답 없음" };
  const tokens = [];
  tk.forEach((r) => ((r && r.data && r.data.tokens) || []).forEach((t) => {
    const meta = t.tokenMetadata || {}, net = AL[t.network]; if (!net || t.error) return;
    const pr = (t.tokenPrices || []).find((x) => x && x.currency === "usd"); const px = pr ? n0(pr.value) : 0;
    let raw = 0n; try { raw = BigInt(t.tokenBalance || "0x0"); } catch (e) { return; }
    const q = Number(raw) / Math.pow(10, n0(meta.decimals) || 18);
    if (!(q > 0) || !(px > 0) || !isFinite(q * px)) return;
    tokens.push({ sym: String(meta.symbol || (t.tokenAddress ? "?" : net[1])).slice(0, 20), name: String(meta.name || "").slice(0, 60), chain: net[0], qty: q, price: px, value: q * px, ch1d: null });
  }));
  const hp = n0(mids.HYPE);
  if (hb > 0) tokens.push({ sym: "HYPE", name: "HYPE (native)", chain: "hyperevm", qty: hb, price: hp > 0 ? hp : null, value: hp > 0 ? hb * hp : null, ch1d: null });
  tokens.sort((a, b) => (b.value || 0) - (a.value || 0));
  const chains = {}; tokens.forEach((t) => { chains[t.chain] = (chains[t.chain] || 0) + (t.value || 0); });
  const total = tokens.reduce((s2, t) => s2 + (t.value || 0), 0);
  return { kind: "evm", address: addr, total, change1d: null, chains, tokens, txs: tr.txs, next: tr.next, src: "alchemy", failed: tk.map((r, i) => (r ? null : "그룹" + (i + 1))).filter(Boolean) };
}

// ---------- 솔라나 1순위: Helius Wallet API (무료 키) ----------
const SOLMINT = "So11111111111111111111111111111111111111112";
async function heliusGet(key, path) {
  const c = new AbortController(); const tm = setTimeout(() => c.abort(), 12000);
  try {
    const r = await fetch("https://api.helius.xyz" + path, { headers: { ...UA, "x-api-key": key, accept: "application/json" }, signal: c.signal });
    if (r.status === 429) throw { code: "rate", msg: "Helius 한도 초과" };
    if (r.status === 401 || r.status === 403) throw { code: "bad_key", msg: "Helius 키 거부됨" };
    if (r.status === 400) throw { code: "bad_addr", msg: "주소를 확인해 줘" };
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { if (e && e.code) throw e; return null; } finally { clearTimeout(tm); }
}
async function viaHelius(addr, after, key) {
  if (!/^[A-Za-z0-9_\-]{10,80}$/.test(key)) throw { code: "bad_key", msg: "Helius 키 형식 이상" };
  const a = encodeURIComponent(addr);
  const cur = after ? after.replace(/^hl\./, "") : "";
  const hq = "/v1/wallet/" + a + "/history?limit=50&tokenAccounts=balanceChanged" + (cur ? "&before=" + encodeURIComponent(cur) : "");
  const [bal, his] = await Promise.all([after ? null : heliusGet(key, "/v1/wallet/" + a + "/balances?limit=100&showNative=true&showZeroBalance=false"), heliusGet(key, hq)]);
  if ((!after && !bal) || !his) throw { code: "upstream", msg: "Helius 응답 없음" };
  const sym = {}; sym[SOLMINT] = "SOL";
  const tokens = [];
  ((bal && bal.balances) || []).forEach((b) => {
    const mint = String(b.mint || ""); const s2 = String(b.symbol || "").slice(0, 20) || (mint === SOLMINT ? "SOL" : mint.slice(0, 4) + "…");
    sym[mint] = s2;
    const q = n0(b.balance), v = n0(b.usdValue), px = b.pricePerToken != null ? n0(b.pricePerToken) : null;
    if (!(q > 0) || !(v > 0)) return;
    tokens.push({ sym: s2, name: String(b.name || "").slice(0, 60), chain: "solana", qty: q, price: px, value: v, ch1d: null });
  });
  const txs = ((his && his.data) || []).map((t) => {
    const ch = (t.balanceChanges || []).filter((c) => c && n0(c.amount) !== 0);
    const fee = n0(t.fee);
    const mv = ch.filter((c) => !(c.mint === SOLMINT && Math.abs(Math.abs(n0(c.amount)) - fee) < 1e-9)).map((c) => ({ dir: n0(c.amount) > 0 ? "in" : "out", sym: sym[c.mint] || String(c.mint || "?").slice(0, 4) + "…", qty: Math.abs(n0(c.amount)), usd: null })).slice(0, 4);
    const hi = mv.some((m) => m.dir === "in"), ho = mv.some((m) => m.dir === "out");
    return {
      t: t.timestamp ? new Date(Number(t.timestamp) * 1000).toISOString() : null,
      op: hi && ho ? "trade" : hi ? "receive" : ho ? "send" : "execute", status: t.error ? "failed" : "confirmed",
      hash: String(t.signature || ""), chain: "solana", from: "", to: "", moves: mv, fee: fee || null,
    };
  });
  const pg = (his && his.pagination) || {};
  const next = pg.hasMore && pg.nextCursor && /^[A-Za-z0-9_=.\-]{1,1400}$/.test(String(pg.nextCursor)) ? "hl." + pg.nextCursor : null;
  if (after) return { kind: "sol", address: addr, txs, next, src: "helius" };
  tokens.sort((x, y) => (y.value || 0) - (x.value || 0));
  const total = tokens.reduce((s2, t) => s2 + (t.value || 0), 0);
  return { kind: "sol", address: addr, total, change1d: null, chains: { solana: total }, tokens, txs, next, src: "helius" };
}
async function solLookup(addr, after, env) {
  const hk = String(env.HELIUS_KEY || "").trim(), zk = String(env.ZERION_KEY || "").trim();
  if (after.startsWith("hl.")) return viaHelius(addr, after, hk);
  if (after) { if (!zk) throw { code: "no_key", msg: "솔라나 조회에는 키가 필요해" }; return viaZerion(addr, "sol", after, zk); }
  if (hk) {
    try { return await viaHelius(addr, after, hk); }
    catch (e) { if (!zk || (e && e.code === "bad_addr")) throw e; }
  }
  if (!zk) throw { code: "no_key", msg: "솔라나 조회에는 Helius 또는 Zerion 키가 필요해" };
  return viaZerion(addr, "sol", after, zk);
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


// ---------- 주소 라벨 (참고용): Blockscout 태그·ENS + CryptoLabel(이더리움·비트코인) ----------
// CryptoLabel 은 운영자 불명의 개인 프로젝트라 키·가입 없이 공개 주소만 보내고, 결과는 "참고용"으로만 표시한다.
const cut = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f\u007f<>]/g, "").slice(0, n);
async function labelOne(addr, kind) {
  const out = { name: "", tags: [], src: [] };
  const jobs = [];
  if (kind === "evm") jobs.push(bsGet("eth.blockscout.com", "/addresses/" + addr).then((d) => {
    if (!d) return;
    const nm = cut(d.ens_domain_name || d.name, 60);
    const tg = [].concat(d.public_tags || [], (d.metadata && d.metadata.tags) || []).map((t) => cut(t.display_name || t.name || t.label, 40)).filter(Boolean);
    if (nm || tg.length) { out.name = out.name || nm; out.tags = out.tags.concat(tg); out.src.push("Blockscout"); }
    if (d.is_contract && !out.tags.length) out.tags.push("컨트랙트");
  }));
  jobs.push((async () => {
    const c = new AbortController(); const tm = setTimeout(() => c.abort(), 7000);
    try {
      const r = await fetch("https://cryptolabel.io/api/v1/address/" + (kind === "btc" ? "bitcoin" : "ethereum") + "/" + addr,
        { headers: { ...UA, accept: "application/json" }, signal: c.signal });
      if (!r.ok) return;
      const d = await r.json();
      let en = d && d.entity && d.entity.name ? cut(d.entity.name, 60) : "";
      if (/^unknown$/i.test(en)) en = "";
      const lb = ((d && d.labels) || []).slice(0, 3).map((l) => cut(l.readableType || l.type, 40)).filter((x) => x && !/^unknown$/i.test(x));
      if (en || lb.some((x) => !/^high volume$/i.test(x))) { out.name = out.name || en; out.tags = out.tags.concat(lb); out.src.push("CryptoLabel"); }
    } catch (e) { /* 무시 */ } finally { clearTimeout(tm); }
  })());
  await Promise.all(jobs);
  out.tags = [...new Set(out.tags)].slice(0, 4);
  return out;
}
async function labels(list, cors) {
  const items = [];
  for (const a of list.split(",").slice(0, 12)) {
    const x = a.trim(); if (!x) continue;
    if (RE_EVM.test(x)) items.push([x.toLowerCase(), "evm"]); else if (RE_BTC.test(x)) items.push([x, "btc"]);
  }
  const res = {};
  await Promise.all(items.map(async ([a, k]) => {
    const ck = new Request("https://label.cache/v2/" + encodeURIComponent(a));
    const hit = await caches.default.match(ck);
    if (hit) { res[a] = await hit.json(); return; }
    const v = await labelOne(a, k);
    res[a] = v;
    await caches.default.put(ck, new Response(JSON.stringify(v), { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" } }));
  }));
  return j({ labels: res }, 200, cors, 600);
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
    if (url.searchParams.has("l")) return labels(url.searchParams.get("l") || "", cors);
    if (url.searchParams.has("h")) {
      const ha = (url.searchParams.get("h") || "").trim();
      if (!RE_EVM.test(ha)) return j({ error: "bad_addr", msg: "0x 주소만 가능" }, 400, cors);
      const hk = new Request(url.origin + "/?h=" + ha.toLowerCase());
      const hh = await caches.default.match(hk);
      if (hh) return new Response(hh.body, { status: 200, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60" } });
      try {
        const body = JSON.stringify(await viaHyperCore(ha));
        await caches.default.put(hk, new Response(body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=60" } }));
        return new Response(body, { headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60" } });
      } catch (e) { return j({ error: (e && e.code) || "upstream", msg: (e && e.msg) || "조회 실패" }, 502, cors); }
    }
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
          if (e && e.code === "bad_addr" && RE_SOL.test(addr)) { kind = "sol"; out = await solLookup(addr, after, env); }
          else throw e;
        }
      } else {
        if (kind === "evm") {
          const ak = String(env.ALCHEMY_KEY || "").trim();
          if (after.startsWith("al.")) out = await viaAlchemy(addr, after, ak);
          else if (after.startsWith("bs.")) out = await viaBlockscout(addr, after);
          else if (after && key) out = await viaZerion(addr, kind, after, key);
          else if (ak) {
            try { out = await viaAlchemy(addr, after, ak); }
            catch (e) {
              if (after) throw e;
              out = key ? null : await viaBlockscout(addr, after);
              if (!out) {
                try { out = await viaZerion(addr, kind, after, key); }
                catch (e2) { if (e2 && (e2.code === "rate" || e2.code === "upstream")) out = await viaBlockscout(addr, after); else throw e2; }
              }
            }
          } else if (!key) out = await viaBlockscout(addr, after);
          else {
            try { out = await viaZerion(addr, kind, after, key); }
            catch (e) { if (!after && e && (e.code === "rate" || e.code === "upstream")) out = await viaBlockscout(addr, after); else throw e; }
          }
        } else {
          out = await solLookup(addr, after, env);
        }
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
