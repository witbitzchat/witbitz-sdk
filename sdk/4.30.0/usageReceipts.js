// usageReceipts.js — the DEVICE half of usage receipts (docs/usage-receipts.md). The account's USAGE KEY (a P-256 box pair
// + a secret) rides the account like the invite key; a turn this device sends carries `receipt: { drop, pub }`, where the
// drop is HMAC(secret, room) — a different opaque id in every room, so the server cannot link this account's rooms. The
// collector reads each room's receipts, opens them, and folds them into the SIDECAR: one doc per month in the account's
// index room, `usage-YYYY-MM`, holding every receipt by id (so two devices folding the same receipt count it once).
// Settings → Usage reads only the sidecar.
import { genRecipientKey, openBox } from './e2ee.js'
import { vaultHolds, askVault } from './acctHeld.js' // the hosted app: these keys are the vault's (vaultIdKeys.js)
import { pubKeep, privKeep, pqUpgradePair, pqPublic, mergePqKey } from './pqBox.js' // post-quantum, phase 2 (docs/pq-remaining-plan.md): the usage key's ML-KEM half — the same specifier as e2ee.js, so ONE switch

export const USAGE_KEY = 'space:usagekey'
export const PAYERS = ['you', 'admin', 'app', 'witbitz']
const enc = new TextEncoder()
const b64u = (u8) => { let x = ''; for (const b of u8) x += String.fromCharCode(b); return btoa(x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const ub64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const B43 = /^[A-Za-z0-9_-]{43}$/

/** A well-formed usage key, or null. { id, pub:{x,y}, priv:jwk, secret } — `id` picks one key when two devices made one.
 *  POST-QUANTUM (phase 2, docs/pq-remaining-plan.md): a key that carries an ML-KEM half keeps it (pub `mlk`, priv `mlkd` /
 *  `mlkdPrev` — pqBox.pubKeep / privKeep) and `pqConfirmed` once that half was read back from the account's index (pqConfirmedBy).
 *  A public `mlk` is kept only beside a private seed. A key with none is byte for byte what it was. */
export function normUsageKey (k) {
  if (!k || typeof k !== 'object' || typeof k.id !== 'string' || !k.id || !k.pub || !B43.test(String(k.pub.x)) || !B43.test(String(k.pub.y)) || !k.priv || typeof k.priv.d !== 'string' || !B43.test(String(k.secret || ''))) return null
  const priv = privKeep(k.priv, { ext: true })
  const p = pubKeep(k.pub)
  const pub = priv.mlkd ? p : { x: p.x, y: p.y }
  return { id: k.id.slice(0, 32), pub, priv, secret: k.secret, ...(k.pqConfirmed === true && priv.mlkd ? { pqConfirmed: true } : {}) }
}
/** IN THE HOSTED APP the page holds a STUB: `{ id, pub, held: 1 }` — the private half and the secret are the vault's (vaultIdKeys.js).
 *  Only this page's own copies may be stubs: normUsageKey, which every document and the SDK go through, never takes one. */
const heldUsage = (k) => (k && typeof k === 'object' && k.held && typeof k.id === 'string' && k.id && k.pub && B43.test(String(k.pub.x)) && B43.test(String(k.pub.y))
  ? { id: k.id.slice(0, 32), pub: pubKeep(k.pub), held: 1, ...(k.pqConfirmed === true && k.pub.mlk ? { pqConfirmed: true } : {}) } : null)
const kept = (k) => normUsageKey(k) || heldUsage(k)
export const loadUsageKey = (ls = globalThis.localStorage) => { try { return kept(JSON.parse(ls.getItem(USAGE_KEY) || 'null')) } catch { return null } }
// ⛔ A KEY REPLACED IS KEPT AS RETIRED, always (the owner's iPhone, 2026-12-06: a brand-new account's first Space could not be deleted —
//   its delete secret came from a key a second mint then overwrote, and nothing kept it). Rooms were created and receipts sealed with it.
export const saveUsageKey = (k, ls = globalThis.localStorage) => {
  const n = kept(k)
  if (n) {
    const prev = loadUsageKey(ls)
    if (prev && prev.id !== n.id) { try { const old = loadOldUsageKeys(ls).filter((x) => x.id !== prev.id && x.id !== n.id); ls.setItem(USAGE_KEYS_OLD, JSON.stringify([...old, prev].slice(-8))) } catch { /* private mode */ } }
    try { ls.setItem(USAGE_KEY, JSON.stringify(n)) } catch { /* private mode */ }
  }
  return n
}
/** Two copies of ONE key (the same id) that may disagree on their ML-KEM half → the copy both converge to (pqBox.mergePqKey: the
 *  lower ML-KEM key wins, the other seed kept in `mlkdPrev`). `remote` is the copy the account's index holds: a seed it carries has
 *  left this device, so the half is confirmed (pqConfirmedBy); a confirmation `local` already had stays with its own seed. */
function convergeSame (local, remote) {
  const m = mergePqKey({ publicJwk: local.pub, privateJwk: local.priv }, { publicJwk: remote.pub, privateJwk: remote.priv })
  const pub = m.changed ? m.publicJwk : local.pub, priv = m.changed ? m.privateJwk : local.priv
  const seed = priv.mlkd
  const confirmed = !!seed && ((local.pqConfirmed === true && local.priv.mlkd === seed) || remote.priv.mlkd === seed)
  const { pqConfirmed: _c, ...rest } = local
  return normUsageKey({ ...rest, pub, priv, ...(confirmed ? { pqConfirmed: true } : {}) })
}
/** The index's copy, taken as it is: a seed it carries is held by the account, so its half is confirmed. */
const fromIndex = (y) => (y && y.priv && y.priv.mlkd && !y.pqConfirmed ? normUsageKey({ ...y, pqConfirmed: true }) : y)
/** Two devices that each made a key converge on one: the smaller id wins, the same choice on both sides. The same key twice (one id)
 *  converges on one ML-KEM half (convergeSame). `b` is ALWAYS the copy the account's sync gave (the index) — every caller's order. */
export const pickUsageKey = (a, b) => { const x = normUsageKey(a), y = normUsageKey(b); return pick(x, y) }
const pick = (x, y) => { return !x ? fromIndex(y) : !y ? x : x.id === y.id ? (x.held || y.held ? y : convergeSame(x, y)) : (x.id <= y.id ? x : fromIndex(y)) }
/** POST-QUANTUM (phase 2): the account's usage key, upgraded ONCE when the switch is on (pqBox.pqUpgradePair — the same P-256 key and
 *  id, plus an ML-KEM half, not yet confirmed). → { key, changed }. The caller SAVES a changed key before anything is sent; the
 *  half is sent only once confirmed (receiptFor). Off, or already upgraded: { key: the same, changed: false }. */
export function upgradeUsageKey (k) {
  const n = normUsageKey(k); if (!n) return { key: null, changed: false }
  const up = pqUpgradePair({ publicJwk: n.pub, privateJwk: n.priv })
  if (!up.changed) return { key: n, changed: false }
  const sameSeed = !!n.priv.mlkd && n.priv.mlkd === up.privateJwk.mlkd // a public copy that only lost its `mlk`: the confirmation stays
  const { pqConfirmed: _c, ...rest } = n
  return { key: normUsageKey({ ...rest, pub: up.publicJwk, priv: up.privateJwk, ...(sameSeed && n.pqConfirmed ? { pqConfirmed: true } : {}) }), changed: true }
}

export const USAGE_KEYS_OLD = 'space:usagekey:old'
export const loadOldUsageKeys = (ls = globalThis.localStorage) => { try { const a = JSON.parse(ls.getItem(USAGE_KEYS_OLD) || '[]'); return Array.isArray(a) ? a.map(kept).filter(Boolean) : [] } catch { return [] } }
/**
 * Converge this device's usage key with the one the account's index carries. The smaller id wins on every device; the
 * LOSER is kept as a retired key (receipts already sealed to it, at drops derived from it, are still collected — a key
 * that lost a race must not lose its receipts). → { key, old, push? } after saving both (push: true when the index should be written — the
 * key gained or changed its ML-KEM half here).
 */
export function mergeUsageKeys (remote, { ls = globalThis.localStorage } = {}) {
  const local = loadUsageKey(ls), rk = kept(remote && remote.usageKey)
  const won = pick(local, rk)
  const up = won && won.held ? { key: won, changed: false } : upgradeUsageKey(won) // post-quantum (phase 2): once, with the switch on — saved below, before any send
  const key = up.key
  const theirs = (remote && Array.isArray(remote.usageKeysOld)) ? remote.usageKeysOld.map(kept).filter(Boolean) : []
  const fresh = new Map([...theirs, rk].filter((k) => k && k.held).map((k) => [k.id, k])) // a stub just read says what the vault holds NOW: it replaces this page's older one
  const all = [...loadOldUsageKeys(ls), ...theirs, local, rk].filter(Boolean).map((k) => fresh.get(k.id) || k)
  const seen = new Set(key ? [key.id] : []), old = []
  for (const k of all) if (!seen.has(k.id)) { seen.add(k.id); old.push(k) }
  const keep = old.slice(-4)
  if (key) saveUsageKey(key, ls)
  try { ls.setItem(USAGE_KEYS_OLD, JSON.stringify(keep)) } catch { /* private mode */ }
  // push: the index should carry this device's copy — an upgrade made here, or a half the index does not hold yet
  const behind = !!(remote && remote.usageKey && remote.usageKey.behind) // the vault's word that the index lacks what it holds (a stub shows no seed)
  const push = key && key.held ? !!key.pub.mlk && (!rk || rk.id !== key.id || behind) : !!(key && key.priv.mlkd && (up.changed || !rk || rk.id !== key.id || rk.priv.mlkd !== key.priv.mlkd))
  return { key, old: keep, ...(push ? { push: true } : {}) } // a key with no half: the answer as before
}

/** This account's usage key — MADE at most once at a time (the owner's iPhone, 2026-12-06): a new account's first Space (roomDelete.js
 *  delCommitFor) and its first sync (roomSync.js) both found none and each made one; the slower save overwrote the first. Every caller that
 *  finds none waits for the one mint; a key that appeared meanwhile (the index's, merged in) is the one used. */
let _minting = null
export function ensureUsageKey (ls = globalThis.localStorage) {
  const have = loadUsageKey(ls)
  if (have) return Promise.resolve(have)
  if (!_minting) _minting = (async () => { try { const k = vaultHolds('usage') ? (await askVault('usageMint')).key : await newUsageKey(); return loadUsageKey(ls) || saveUsageKey(k, ls) } finally { _minting = null } })()
  return _minting
}
/** THE READ-THROUGH MOVE (the hosted app; siriHeld.js holdSiriInVault): this page's whole usage keys are asked into the vault, and each is
 *  replaced by a stub only when the vault answers it holds THAT one. No vault, or an older one: whole, as before. → how many were stubbed */
export async function holdUsageInVault ({ ls = globalThis.localStorage, ms = 8000 } = {}) {
  if (!vaultHolds('usage')) return 0
  const whole = [loadUsageKey(ls), ...loadOldUsageKeys(ls)].filter((k) => k && !k.held); if (!whole.length) return 0
  let r; try { r = await askVault('idHold', { usage: whole, current: (loadUsageKey(ls) || {}).id || '' }, ms) } catch { return 0 }
  const held = new Map((Array.isArray(r.usage) ? r.usage : []).map(heldUsage).filter(Boolean).map((k) => [k.id, k])); let n = 0
  const swap = (k) => { const h = k && !k.held && held.get(k.id); if (!h || h.pub.x !== k.pub.x || h.pub.y !== k.pub.y) return k; n++; return h }
  const cur = swap(loadUsageKey(ls)), old = loadOldUsageKeys(ls).map(swap) // read again: a key that arrived meanwhile stays as it is
  if (n) { try { if (cur) ls.setItem(USAGE_KEY, JSON.stringify(cur)); ls.setItem(USAGE_KEYS_OLD, JSON.stringify(old)) } catch { return 0 } }
  return n
}
export async function newUsageKey () {
  const kp = await genRecipientKey() // post-quantum (phase 2): follows the switch — with it on, the key carries an ML-KEM half, sent once confirmed
  return normUsageKey({ id: b64u(crypto.getRandomValues(new Uint8Array(12))), pub: kp.publicJwk, priv: kp.privateJwk, secret: b64u(crypto.getRandomValues(new Uint8Array(32))) })
}

// WHAT THE PAGE ASKS OF A KEY THE VAULT HOLDS: one value per room, the rooms asked for in the same moment in one message (Your usage
// reads hundreds of Spaces). A drop is remembered — it is sent to the server with every turn anyway; a delete secret never is.
const _drops = new Map(), _waiting = new Map(), ASK_MAX = 500
export function heldUsageFor (key, what, room) {
  const at = key.id + '|' + what, memo = at + '|' + room
  if (what === 'drop' && _drops.has(memo)) return Promise.resolve(_drops.get(memo))
  return new Promise((res, rej) => {
    if (!_waiting.has(at)) {
      _waiting.set(at, [])
      setTimeout(() => {
        const all = _waiting.get(at); _waiting.delete(at)
        for (let i = 0; i < all.length; i += ASK_MAX) {
          const part = all.slice(i, i + ASK_MAX)
          askVault('usageFor', { usageId: key.id, what, rooms: part.map((p) => p.room) }, 15000).then((r) => part.forEach((p, n) => {
            const v = Array.isArray(r.values) ? r.values[n] : null
            if (typeof v !== 'string' || !B43.test(v)) return p.rej(new Error('the vault gave no answer for this Space'))
            if (what === 'drop') { if (_drops.size > 5000) _drops.clear(); _drops.set(p.memo, v) }
            p.res(v)
          }), (e) => part.forEach((p) => p.rej(e)))
        }
      }, 0)
    }
    _waiting.get(at).push({ room, memo, res, rej })
  })
}
const OPEN_AT_ONCE = 200
/** A room's receipt boxes (JSON strings) opened with `key` → [text | null], null = not sealed to it. A held key: opened in the vault — and
 *  no answer THROWS, never null: what does not open is cleared from the room with its neighbours. */
async function openReceipts (key, boxes) {
  if (!key.held) return Promise.all(boxes.map(async (b) => { try { return await openBox(JSON.parse(b), key.priv) } catch { return null } }))
  const out = []
  for (let i = 0; i < boxes.length; i += OPEN_AT_ONCE) {
    const part = boxes.slice(i, i + OPEN_AT_ONCE), r = await askVault('usageOpen', { usageId: key.id, boxes: part }, 20000)
    if (!Array.isArray(r.texts) || r.texts.length !== part.length) throw new Error('the vault did not open the receipts')
    out.push(...r.texts)
  }
  return out
}

/** This account's drop in `room`: HMAC-SHA256(secret, room). */
export async function dropFor (key, room) {
  if (key.held) return heldUsageFor(key, 'drop', room)
  const k = await crypto.subtle.importKey('raw', ub64u(key.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode('witbitz-usage-drop:' + room))))
}
/** The receipt address a turn in `room` carries. Its ML-KEM half only once confirmed (pqBox.pqPublic): a half whose seed lived on
 *  this device alone would name a key nobody holds if it were lost. */
export async function receiptFor (key, room) { return key ? { drop: await dropFor(key, room), pub: pqPublic(key.pub, key.pqConfirmed === true) } : null }

// ── the sidecar: `usage-YYYY-MM` = { v:1, r: { <receipt id>: [day, payer, costMicros, in, out] } } ──
export const monthOf = (ts) => { const d = new Date(ts); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') }
export const docNameFor = (month) => 'usage-' + month
// A sixth field, 1, when the reply's total counts only its priced calls (receipt `source` 'provider-partial' or 'none'): ADDITIVE —
// a reader that knows five fields reads the first five (side sweep: account-usage-drops-partial-price)
const unpricedSource = (s) => s === 'provider-partial' || s === 'none'
const row = (b) => [new Date(b.ts).getUTCDate(), Math.max(0, PAYERS.indexOf(b.payer)), Math.max(0, Math.round(Number(b.costMicros) || 0)), Math.max(0, Math.round(Number(b.in) || 0)), Math.max(0, Math.round(Number(b.out) || 0)), ...(unpricedSource(b.source) ? [1] : [])]

/** Merge receipts into a month doc (idempotent by receipt id). */
export function foldInto (doc, bodies) {
  const r = { ...((doc && doc.r) || {}) }
  for (const b of bodies) if (b && typeof b.id === 'string' && Number.isFinite(b.ts)) r[b.id] = row(b)
  return { v: 1, r }
}
/** A month doc → totals: costMicros overall and by payer, replies, tokens, and per day. */
export function usageTotals (doc) {
  // unpriced: replies whose cost counts only their priced calls — the total is then a floor, as the room's Usage says
  const t = { costMicros: 0, replies: 0, in: 0, out: 0, unpriced: 0, byPayer: Object.fromEntries(PAYERS.map((p) => [p, 0])), byDay: {} }
  for (const v of Object.values((doc && doc.r) || {})) {
    if (!Array.isArray(v)) continue
    const [day, pi, cost, i, o, partial] = v
    const payer = PAYERS[pi] || 'witbitz'
    t.costMicros += cost; t.replies++; t.in += i; t.out += o; t.byPayer[payer] += cost
    if (partial === 1) t.unpriced++
    t.byDay[day] = (t.byDay[day] || 0) + cost
  }
  return t
}

export const HOLD_MS = 30 * 86400000 // receipts stay in their room this long after folding — the sidecar can be rebuilt from them
/** This device's read positions (device-local, safe to lose: re-reading is idempotent). `${keyId}|${room}` →
 *  { pos: next absolute position to read, pend: [[pos, ts], …] folded but not yet cleared }. */
export function cursorStore (ls = globalThis.localStorage, KEY = 'space:usagecur') {
  const all = () => { try { return JSON.parse(ls.getItem(KEY) || '{}') || {} } catch { return {} } }
  return {
    get: (k) => { const c = all()[k]; return c && Number.isInteger(c.pos) ? { pos: c.pos, pend: Array.isArray(c.pend) ? c.pend : [] } : null },
    set: (k, v) => { try { const a = all(); a[k] = v; ls.setItem(KEY, JSON.stringify(a)) } catch { /* private mode: we re-read next time */ } },
  }
}

/**
 * Collect: for each room, read this account's receipts from where this device stopped, open them, fold them into the
 * month docs, write, READ BACK, and move on only once the read-back shows every receipt. Receipts are CLEARED from the
 * room only HOLD_MS after they were sent, so the sidecar can be rebuilt from them for a month.
 * deps: { key, rooms, read(room, drop, since), ack(room, drop, upTo), readDoc(name) → doc | null when absent, THROWS when
 * unknown; writeDoc(name, doc), cursor (cursorStore()), now } → { folded, rooms, cleared }
 */
const READS_AT_ONCE = 8
// `pace` (optional, MUTABLE — read before every read): { atOnce, gapMs }. A run in the background reads a few at a time with a gap
// (e2e 2026-11-24: a fresh restore's first run read 400 Spaces × 5 usage keys, 8 at a time, and with the rest of the restore met the
// API route's shared limit — 429s, and a Space's first read held back); Your usage's open raises it to READS_AT_ONCE, no gap, even
// for a run already going.
export const PACE_FAST = Object.freeze({ atOnce: READS_AT_ONCE, gapMs: 0 })

export async function collectUsage ({ key, rooms, read, ack, readDoc, writeDoc, cursor = cursorStore(), now = Date.now(), holdMs = HOLD_MS, pace = PACE_FAST }) {
  if (!key || !Array.isArray(rooms)) return { folded: 0, rooms: 0, cleared: 0 }
  const perRoom = [] // { room, drop, ck, c, end, items:[{id,pos,ts}] }
  const byMonth = new Map()
  // The reads go out CONCURRENTLY (READS_AT_ONCE at a time): one at a time, ~200 Spaces kept "Your usage" on "Updating…"
  // for tens of seconds (the owner, 2026-10-09: "Your usage take too long. Why?"). They are then handled in the rooms'
  // order, exactly as before.
  const fetched = new Array(rooms.length)
  let next = 0
  const nap = (ms) => new Promise((res) => setTimeout(res, ms))
  const worker = async (w) => {
    while (next < rooms.length) {
      if (w >= Math.max(1, Number(pace.atOnce) || 1)) { await nap(200); continue } // a worker the pace does not use waits for it to rise
      const i = next++, room = rooms[i]
      const ck = key.id + '|' + room
      const c = cursor.get(ck) || { pos: 0, pend: [] }
      let r = null, drop = null
      try { drop = await dropFor(key, room); r = await read(room, drop, c.pos) } catch { r = null }
      fetched[i] = { room, drop, ck, c, r }
      if (pace.gapMs > 0 && next < rooms.length) await nap(pace.gapMs)
    }
  }
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, rooms.length) }, (_, w) => worker(w)))
  let unread = 0 // Spaces whose receipts could not be read now (no answer, a server error, a limit) — said to the reader, not passed over (side sweep: account-usage-unread-room-looks-current)
  for (const f of fetched) {
    if (!f) continue
    const { room, drop, ck, c, r } = f
    if (!r || r.status >= 500 || r.status === 429) { unread++; continue }
    if (r.status !== 200 || !Array.isArray(r.boxes)) continue
    const items = []
    let texts = null
    try { texts = await openReceipts(key, r.boxes) } catch { unread++; continue } // the vault did not answer: nothing is folded, moved on from or cleared
    for (let i = 0; i < r.boxes.length; i++) {
      let b = null
      try { b = JSON.parse(texts[i]) } catch { b = null }
      if (!b || typeof b.id !== 'string' || !Number.isFinite(b.ts)) continue // not ours (or garbage): cleared with its neighbours, never counted
      items.push({ id: b.id, pos: (r.base || 0) + i, ts: b.ts })
      const m = monthOf(b.ts)
      if (!byMonth.has(m)) byMonth.set(m, [])
      byMonth.get(m).push(b)
    }
    perRoom.push({ room, drop, ck, c, end: r.end, items })
  }
  const confirmed = new Set()
  for (const [m, bodies] of byMonth) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let cur
      try { cur = await readDoc(docNameFor(m)) } catch { break } // UNKNOWN, not empty: a write REPLACES the doc, so writing now could erase the month — skip it; nothing moves on
      await writeDoc(docNameFor(m), foldInto(cur, bodies)).catch(() => null)
      const back = await readDoc(docNameFor(m)).catch(() => null)
      for (const b of bodies) if (back && back.r && back.r[b.id]) confirmed.add(b.id)
      if (bodies.every((b) => confirmed.has(b.id))) break
    }
  }
  let folded = 0, cleared = 0
  for (const p of perRoom) {
    if (!p.items.every((it) => confirmed.has(it.id))) continue // the next run reads them again from the same place
    folded += p.items.length
    const pend = [...p.c.pend, ...p.items.map((it) => [it.pos, it.ts])].sort((a, b) => a[0] - b[0]).slice(-1000)
    // Clear the OLD prefix only: everything up to the last receipt sent before the hold, with nothing newer before it.
    let upTo = 0, keep = pend
    for (let i = 0; i < pend.length && pend[i][1] <= now - holdMs; i++) { upTo = pend[i][0] + 1; keep = pend.slice(i + 1) }
    if (upTo) {
      try {
        const r = await ack(p.room, p.drop, upTo)
        if (r && r.status === 200) cleared += pend.length - keep.length
        else keep = pend // an HTTP refusal resolves normally; keep it pending just like a transport failure
      } catch { keep = pend }
    }
    const pos = Number.isInteger(p.end) ? p.end : p.c.pos
    if (pos !== p.c.pos || keep.length !== p.c.pend.length) cursor.set(p.ck, { pos, pend: keep }) // a quiet room costs no write
  }
  return { folded, rooms: perRoom.filter((p) => p.items.length).length, cleared, unread }
}
