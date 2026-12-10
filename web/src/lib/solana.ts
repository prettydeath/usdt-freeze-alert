// Solana without indexed RPC methods: public browser-reachable RPCs refuse getTokenAccountsByOwner, so derive the owner's
// associated token accounts (PDA) locally and read them with getMultipleAccounts. Token accounts that are not ATAs are missed.
import { b58dec } from "./address"

const B58A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
export const SOL_RPC = "https://solana-rpc.publicnode.com"
// api.mainnet-beta.solana.com answers 403 to any browser Origin
export const solEndpoint = (ep?: string) => (!ep || /mainnet-beta\.solana\.com/.test(ep) ? SOL_RPC : ep)
export const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
export const TOKEN22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"

export function b58enc(bytes: Uint8Array): string {
  let n = 0n
  for (const b of bytes) n = n * 256n + BigInt(b)
  let s = ""
  while (n > 0n) { s = B58A[Number(n % 58n)] + s; n /= 58n }
  for (const b of bytes) { if (b !== 0) break; s = "1" + s }
  return s
}
const key32 = (a: string) => { const b = b58dec(a); if (!b) throw new Error("bad key"); const p = b.slice(-32); return new Uint8Array([...Array(32 - p.length).fill(0), ...p]) }

// ed25519: is this 32-byte string a valid compressed point? PDAs must be off the curve.
const P = 2n ** 255n - 19n
const mod = (a: bigint) => ((a % P) + P) % P
const pow = (b: bigint, e: bigint) => { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n } return r }
const D = mod(-121665n * pow(121666n, P - 2n))
function onCurve(bytes: Uint8Array): boolean {
  let y = 0n
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i])
  if (y >= P) return false
  const y2 = (y * y) % P, u = mod(y2 - 1n), v = mod(D * y2 + 1n)
  const x2 = (u * pow(v, P - 2n)) % P
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n
}

export async function ata(owner: string, mint: string, program = TOKEN): Promise<string> {
  const seeds = [key32(owner), key32(program), key32(mint)], pid = key32(ATA_PROGRAM), tag = new TextEncoder().encode("ProgramDerivedAddress")
  for (let bump = 255; bump >= 0; bump--) {
    const buf = new Uint8Array([...seeds.flatMap((s) => [...s]), bump, ...pid, ...tag])
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf))
    if (!onCurve(h)) return b58enc(h)
  }
  throw new Error("no PDA")
}

async function rpc(ep: string, method: string, params: unknown[], ms: number): Promise<any> {
  const c = new AbortController(), tm = setTimeout(() => c.abort(), ms)
  try {
    const j = await (await fetch(ep, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: c.signal })).json()
    if (j.error) throw new Error(j.error.message || "rpc error")
    return j.result
  } finally { clearTimeout(tm) }
}

export interface SplAcct { mint: string; amount: number; frozen: boolean; exists: boolean }
/** SOL balance plus the owner's ATA for each mint ([mint, token program]). */
export async function solAccounts(ep: string, owner: string, mints: [string, string][], ms: number): Promise<{ sol: number; accts: SplAcct[] }> {
  const addrs = await Promise.all(mints.map(([m, p]) => ata(owner, m, p)))
  const [b, m] = await Promise.all([rpc(ep, "getBalance", [owner], ms), rpc(ep, "getMultipleAccounts", [addrs, { encoding: "jsonParsed" }], ms)])
  const accts = (m.value as any[]).map((v, i): SplAcct => {
    const info = v?.data?.parsed?.info
    return { mint: mints[i][0], exists: !!info, amount: info ? Number(info.tokenAmount?.uiAmount) || 0 : 0, frozen: info?.state === "frozen" }
  })
  return { sol: Number(b.value) / 1e9, accts }
}
