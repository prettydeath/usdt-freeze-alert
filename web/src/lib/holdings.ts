// Current coin & token balances per chain for the opt-in live check (same public providers as the freeze check).
import { b58dec, isEvmKey } from "./address"
import type { Data } from "./types"
import { solAccounts, solEndpoint, TOKEN, TOKEN22 } from "./solana"
import { tronGet } from "./tronq"

export interface Asset { sym: string; amount: number; stable?: boolean }
export interface Holding { chain: string; label: string; assets: Asset[]; other?: number; error?: string; source: string; note?: string }

const STABLE = new Set(["USDT", "USDT0", "USDt", "USD₮", "jUSDT", "jUSDC", "USDC", "DAI", "USDD", "TUSD", "PYUSD", "gUSDT"])
const ast = (sym: string, amount: number): Asset => ({ sym, amount, stable: STABLE.has(sym) })
const hostOf = (u: string) => { try { return new URL(u).host } catch { return u } }

async function post(url: string, body: unknown, ms: number): Promise<any> {
  const c = new AbortController(), tm = setTimeout(() => c.abort(), ms)
  try { return await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: c.signal })).json() } finally { clearTimeout(tm) }
}
async function get(url: string, ms: number): Promise<any> {
  const c = new AbortController(), tm = setTimeout(() => c.abort(), ms)
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json() } finally { clearTimeout(tm) }
}
const units = (raw: string | number | bigint | null | undefined, dec: number) => {
  if (raw == null || raw === "") return 0
  const b = BigInt(raw), p = 10n ** BigInt(dec)
  return Number(b / p) + Number(b % p) / Number(p)
}

// ---------- EVM ----------
// native coin per live-check chain id (all 18 decimals)
const NATIVE: Record<string, string> = {
  eth_usdt: "ETH", avax: "AVAX", celo: "CELO", kaia: "KAIA", kava: "KAVA", arb1: "ETH", pol: "POL", plasma: "XPL", mantle: "MNT",
  oeth: "ETH", monad: "MON", unichain: "ETH", stable: "gUSDT", morph: "ETH", ink: "ETH", hyper: "HYPE", berachain: "BERA",
  xlayer: "OKB", flare: "FLR", conflux: "CFX", sei: "SEI", megaeth: "ETH", rootstock: "RBTC",
}
// extra well-known ERC-20s per chain: [symbol, contract, decimals]
const EXTRA: Record<string, [string, string, number][]> = {
  eth_usdt: [["USDC", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 6], ["DAI", "0x6B175474E89094C44Da98b954EedeAC495271d0F", 18],
    ["WETH", "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", 18], ["WBTC", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", 8]],
  arb1: [["USDC", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", 6]],
  oeth: [["USDC", "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", 6]],
  pol: [["USDC", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", 6]],
  avax: [["USDC", "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", 6]],
}
const tokSym = (label: string) => (/USDT0/.test(label) ? "USDT0" : /USDt/.test(label) ? "USDt" : "USDT")
const chainName = (label: string) => label.replace(/^(USDT0|USDt|USDT|USDC)\s+/, "").replace(/\s+(USDT0|USDt|USDT|USDC)$/, "")

async function evmHoldings(d: Data, h20: string): Promise<Holding[]> {
  const ms = d.live.timeout, bal = "0x70a08231" + "0".repeat(24) + h20
  return Promise.all(d.live.evm.filter((t) => t.id !== "eth_usdc").map(async (t): Promise<Holding> => {
    const chain = t.id === "eth_usdt" ? "eth" : t.id, label = t.id === "eth_usdt" ? "Ethereum" : chainName(t.label)
    const toks: [string, string, number][] = [[tokSym(t.label), t.contract, 6], ...(EXTRA[t.id] || [])]
    for (const url of t.rpcs) {
      try {
        const batch = [{ jsonrpc: "2.0", id: 0, method: "eth_getBalance", params: ["0x" + h20, "latest"] },
          ...toks.map(([, c], i) => ({ jsonrpc: "2.0", id: i + 1, method: "eth_call", params: [{ to: c, data: bal }, "latest"] }))]
        let res: any[] = await post(url, batch, ms).catch(() => null)
        if (!Array.isArray(res)) res = await Promise.all(batch.map((b) => post(url, b, ms))) // RPC without batch support
        const by = new Map(res.map((x) => [x.id, x.result]))
        const nat = by.get(0)
        if (typeof nat !== "string") throw new Error("bad result")
        const assets = [ast(NATIVE[t.id] || "native", units(nat, 18))]
        toks.forEach(([s, , dec], i) => { const v = by.get(i + 1); if (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v)) assets.push(ast(s, units(v.slice(0, 66), dec))) })
        return { chain, label, assets, source: hostOf(url) }
      } catch { /* next RPC */ }
    }
    return { chain, label, assets: [], error: "unavailable", source: t.rpcs.map(hostOf).join(", ") }
  }))
}

// ---------- TRON ----------
const TRC20: Record<string, [string, number]> = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: ["USDT", 6], TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8: ["USDC", 6], TPYmHEhy5n8TCEfYGqW2rPxsghSfzghPDn: ["USDD", 18],
  TXDk8mbtRbXeYuMNS83CfKPaYYT8XWv9Hz: ["USDD", 18], TUpMhErZL2fhh4sVNULAbNKLokS4GjC1F4: ["TUSD", 18], TNUC9Qb1rRpS5CbWLmNMxXBjyFoydXjWFR: ["WTRX", 6],
  TAFjULxiVgT4qWk6UZwjqwZXTSaGaqnVp4: ["BTT", 18], TCFLL5dx5ZJdKnWuesXxi1VPwjLVmWZZy9: ["JST", 18], TSSMHYeV2uE9qYH95DqyoCuNCzEL1NvU3S: ["SUN", 18],
  TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7: ["WIN", 6], TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9: ["BTC", 8], THb4CqiFdwNHsWsQCs4JhzwjMWys4aqCbF: ["ETH", 18],
}
const B58A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
async function tronB58(h20: string): Promise<string> {
  const raw = new Uint8Array([0x41, ...(h20.match(/../g) || []).map((x) => parseInt(x, 16))])
  const h1 = new Uint8Array(await crypto.subtle.digest("SHA-256", raw)), h2 = new Uint8Array(await crypto.subtle.digest("SHA-256", h1))
  const all = [...raw, ...h2.slice(0, 4)]
  let n = BigInt("0x" + all.map((x) => x.toString(16).padStart(2, "0")).join("")), s = ""
  while (n > 0n) { s = B58A[Number(n % 58n)] + s; n /= 58n }
  return s
}
async function tronHoldings(d: Data, input: string, h20: string): Promise<Holding> {
  const ep = d.live.tron?.endpoint || "https://api.trongrid.io"
  try {
    const addr = /^T/.test(input) && b58dec(input) ? input : await tronB58(h20)
    const url = ep + "/v1/accounts/" + addr, ms = d.live.timeout + 3000
    const j = await tronGet(url, ms)
    const a = (j.data || [])[0]
    if (!a) return { chain: "tron", label: "TRON", assets: [ast("TRX", 0)], source: hostOf(ep) } // account never activated
    const assets = [ast("TRX", units(a.balance || 0, 6))]
    let other = 0
    for (const o of a.trc20 || []) for (const [c, v] of Object.entries(o as Record<string, string>)) {
      const k = TRC20[c]
      if (k) assets.push(ast(k[0], units(v, k[1]))); else if (v !== "0") other++
    }
    return { chain: "tron", label: "TRON", assets, other, source: hostOf(ep) }
  } catch { return { chain: "tron", label: "TRON", assets: [], error: "unavailable", source: hostOf(ep) } }
}

// ---------- Solana ----------
const SPL: [string, string, string][] = [["USDT", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", TOKEN], ["USDC", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", TOKEN],
  ["wSOL", "So11111111111111111111111111111111111111112", TOKEN], ["PYUSD", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", TOKEN22]]
async function solHoldings(d: Data, owner: string): Promise<Holding> {
  const ep = solEndpoint(d.live.solana?.endpoint)
  try {
    const { sol, accts } = await solAccounts(ep, owner, SPL.map(([, m, p]) => [m, p]), d.live.timeout + 3000)
    return { chain: "solana", label: "Solana", assets: [ast("SOL", sol), ...accts.map((a, i) => ast(SPL[i][0], a.amount))], source: hostOf(ep), note: "associated token accounts only" }
  } catch { return { chain: "solana", label: "Solana", assets: [], error: "unavailable", source: hostOf(ep) } }
}

// ---------- TON ----------
const TON_KNOWN = new Set(["USD₮", "USDT", "jUSDT", "jUSDC", "USDe", "tsTON", "stTON", "hTON", "NOT", "DOGS", "HMSTR", "CATI", "STON", "tgBTC"])
async function tonHoldings(d: Data, owner: string): Promise<Holding> {
  const ep = d.live.ton?.endpoint || "https://tonapi.io/v2", ms = d.live.timeout + 3000
  try {
    const [a, j] = await Promise.all([get(ep + "/accounts/" + encodeURIComponent(owner), ms), get(ep + "/accounts/" + encodeURIComponent(owner) + "/jettons", ms)])
    const assets = [ast("TON", units(a.balance || 0, 9))]
    let other = 0
    for (const b of j.balances || []) {
      const jt = b.jetton || {}
      if (jt.verification === "whitelist" && TON_KNOWN.has(jt.symbol)) assets.push(ast(jt.symbol || "?", units(b.balance, jt.decimals ?? 9)))
      else if (b.balance !== "0") other++
    }
    return { chain: "ton", label: "TON", assets, other, source: hostOf(ep) }
  } catch { return { chain: "ton", label: "TON", assets: [], error: "unavailable", source: hostOf(ep) } }
}

// ---------- NEAR ----------
async function nearHoldings(d: Data, acct: string): Promise<Holding> {
  const N = d.live.near, ep = N?.endpoint || "https://rpc.mainnet.near.org", ms = d.live.timeout
  try {
    const q = (params: unknown) => post(ep, { jsonrpc: "2.0", id: 1, method: "query", params }, ms)
    const [va, ft] = await Promise.all([q({ request_type: "view_account", finality: "final", account_id: acct }),
      q({ request_type: "call_function", finality: "final", account_id: N?.contract || "usdt.tether-token.near", method_name: "ft_balance_of", args_base64: btoa(JSON.stringify({ account_id: acct })) })])
    if (va.error && !/UNKNOWN_ACCOUNT|does not exist/i.test(JSON.stringify(va.error))) throw new Error("rpc")
    const near = va.result?.amount ? units(va.result.amount, 24) : 0
    const raw = ft.result?.result
    const usdt = raw ? units(JSON.parse(String.fromCharCode(...raw)), 6) : 0
    return { chain: "near", label: "NEAR", assets: [ast("NEAR", near), ast("USDt", usdt)], source: hostOf(ep) }
  } catch { return { chain: "near", label: "NEAR", assets: [], error: "unavailable", source: hostOf(ep) } }
}

// ---------- Aptos ----------
const APT_USDT_META = "0x357b0b74bc833e95a115ad22604854d6b0fca151cecd94111770e5d6ffc9dc2b"
async function aptosHoldings(d: Data, addr: string): Promise<Holding> {
  const ep = d.live.aptos?.endpoint || "https://api.mainnet.aptoslabs.com/v1/view", ms = d.live.timeout
  try {
    const [a, u] = await Promise.all([
      post(ep, { function: "0x1::coin::balance", type_arguments: ["0x1::aptos_coin::AptosCoin"], arguments: [addr] }, ms),
      post(ep, { function: "0x1::primary_fungible_store::balance", type_arguments: ["0x1::fungible_asset::Metadata"], arguments: [addr, APT_USDT_META] }, ms)])
    const apt = Array.isArray(a) ? units(a[0], 8) : 0, usdt = Array.isArray(u) ? units(u[0], 6) : 0
    if (!Array.isArray(a) && !Array.isArray(u)) throw new Error("bad result")
    return { chain: "aptos", label: "Aptos", assets: [ast("APT", apt), ast("USDt", usdt)], source: hostOf(ep) }
  } catch { return { chain: "aptos", label: "Aptos", assets: [], error: "unavailable", source: hostOf(ep) } }
}

/** Balances for the same chain set the live freeze check covers for this key. */
export async function fetchHoldings(d: Data, input: string, key: string, other: boolean): Promise<Holding[]> {
  if (isEvmKey(key)) {
    const h20 = key.slice(2), nativeTron = /^T/.test(input), jobs: Promise<Holding | Holding[]>[] = []
    if (!nativeTron || other) jobs.push(evmHoldings(d, h20))
    if (nativeTron || other) jobs.push(tronHoldings(d, input, h20))
    if (other) jobs.push(nearHoldings(d, key))
    return (await Promise.all(jobs)).flat()
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) return [await solHoldings(d, key)]
  if (/^0x[0-9a-f]{64}$/.test(key)) return [await aptosHoldings(d, key)]
  if (/^0:[0-9a-f]{64}$/.test(key)) return [await tonHoldings(d, key)]
  if (/^[0-9a-f]{64}$/.test(key) || /^[a-z0-9][a-z0-9._-]{1,63}$/.test(key)) return [await nearHoldings(d, key)]
  return []
}
