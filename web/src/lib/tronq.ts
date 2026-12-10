// Keyless TronGrid allows about one request per second per visitor: queue every call and retry a 429.
const GAP = 1100
let next = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function tronFetch(url: string, init: RequestInit, ms: number): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(next, Date.now())
    next = at + GAP
    await sleep(at - Date.now())
    const c = new AbortController(), tm = setTimeout(() => c.abort(), ms)
    try {
      const r = await fetch(url, { ...init, signal: c.signal })
      if (r.status === 429 && attempt < 2) { next = Math.max(next, Date.now() + 1500); continue }
      if (!r.ok) throw new Error("HTTP " + r.status)
      return await r.json()
    } finally { clearTimeout(tm) }
  }
}
export const tronGet = (url: string, ms: number) => tronFetch(url, {}, ms)
export const tronPost = (url: string, body: unknown, ms: number) =>
  tronFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, ms)
