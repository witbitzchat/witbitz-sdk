// ledgerView.js — merging a poll's entries into a room's list, one way for the Spaces app and the SDK (docs/sdk-convergence.md,
// phase 4d). The server REWRITES entries in place under the same id (a reaction: spaceService op 'react'; an image's
// caption and a reply's widgets: asyncTurn rewriteLedgerEntries). The app applied those; the SDK skipped any id it had seen,
// so a builder's `space.messages` kept the first version and never saw a reaction. Pure — no DOM, no network.
//
// canonId: a mirrored/relinked copy of an entry ('sh:<room>:<id>') is the SAME entry wherever it was mirrored from.
export const canonId = (id) => { const s = String(id == null ? '' : id); const m = /^sh:sp-[^:]+:(.+)$/.exec(s); return m ? 'sh:' + m[1] : s }
/** A message's key — what a reaction targets and a reply quotes (= agent/spaceService.mjs entryKey). One rule for the app and the SDK. */
export const entryKeyOf = (e) => `${canonId(e && e.id)}|${e && e.ts != null ? e.ts : ''}`

// An in-place change moves the etag but pages as NOTHING (the server returns the slice after what you hold), so "changed
// with no new entries" means: re-read a short tail — never adopting its etag, or a reply landing in between is swallowed.
export const REACTION_RESYNC_TAIL = 50
export const needsTailResync = (r, held) => !!(r && r.status === 200 && r.changed && Array.isArray(r.entries) && !r.entries.length && held > 0)
// …and a changed poll that ALSO brought new entries may carry an in-place edit as well: a reaction and a message landing between two polls
// come back as the message only — the server lists no edited ids (side sweep: reaction-refresh-misses-edited-history). The tail is re-read
// for it too, but at most every TAIL_RESYNC_WITH_NEW_MS: a busy room must not pay a second read for every message.
export const TAIL_RESYNC_WITH_NEW_MS = 10_000
export const mayHideEdit = (r, held) => !!(r && r.status === 200 && r.changed && Array.isArray(r.entries) && r.entries.length && held > 0)

const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b) } catch { return false } }

export function makeLedgerView () {
  const list = []; const at = new Map() // canonId → index in list
  return {
    list,
    has: (id) => at.has(canonId(id)),
    /** → { added: [entry], updated: [{ id, entry, prev, fields }] } — entries without an id are always added. */
    apply (entries) {
      const added = []; const updated = []
      for (const e of Array.isArray(entries) ? entries : []) {
        if (!e) continue
        const cid = e.id != null ? canonId(e.id) : null
        if (cid == null || !at.has(cid)) { if (cid != null) at.set(cid, list.length); list.push(e); added.push(e); continue }
        const i = at.get(cid); const prev = list[i]
        if (same(prev, e)) continue
        const fields = [...new Set([...Object.keys(prev), ...Object.keys(e)])].filter((k) => !same(prev[k], e[k]))
        list[i] = e
        updated.push({ id: e.id, entry: e, prev, fields })
      }
      return { added, updated }
    },
    /** Drop the held entry with this id (and ts, when both carry one) from the list, in place → whether one was dropped. A
     *  deleted mail's place (agent/mailPurge.mjs) leaves nothing of the mail (side sweep: sdk-purged-mail-retains-original-entry). */
    remove (id, ts) {
      const cid = id != null ? canonId(id) : null
      if (cid == null || !at.has(cid)) return false
      const i = at.get(cid)
      if (ts != null && list[i] && list[i].ts != null && list[i].ts !== ts) return false
      list.splice(i, 1); at.delete(cid)
      for (const [k, j] of at) if (j > i) at.set(k, j - 1)
      return true
    },
  }
}

/** Read a room's WHOLE history across the server's pages (sync sweep, 2026-10-10): a poll answers at most ~4.5 MB and
 *  says `more: true` with `version` = where the next page starts. One read was all the mirror, export and the device carry
 *  ever did, so a long room's later history never crossed. `read(sinceCount)` → a poll answer. Returns the FIRST answer
 *  with every page's entries; a page that fails stops the walk and marks the result `incomplete` (not `partial`, which
 *  on a poll is the reply being written). */
export async function readAllPages (read, { maxPages = 400 } = {}) {
  let first = await read(0).catch(() => null)
  // an EMPTY room answers 200 changed:false with no entries — a whole, empty history, not a failed read (sync sweep,
  // 2026-10-10: a move of an empty room failed as history_incomplete)
  if (first && first.status === 200 && first.changed === false && !Array.isArray(first.entries)) first = { ...first, entries: [] }
  // a FIRST read that failed is not an empty room: say so, as a later page's failure does (sync sweep, 2026-10-10)
  if (!first || !Array.isArray(first.entries) || (first.status && first.status !== 200)) return { ...(first || {}), entries: (first && Array.isArray(first.entries)) ? first.entries : [], incomplete: true }
  const entries = [...first.entries]
  // `refused`: entries a page could not open (an earlier room key out of reach just now) — summed over EVERY page, so a reader
  // that needs the whole history (export) can tell a partly readable one from it (side sweep 2026-11-28)
  let refused = Number(first.refused) || 0
  const refusedAt = [...(Array.isArray(first.refusedAt) ? first.refusedAt : [])] // which places, where every page said (openedAll)
  // `mixed`: a later page came from ANOTHER revision of the room (its etag, less the page's `#<end>`, differs from the first
  // page's) — a reaction or a new message landed between the reads, so the pages do not make one snapshot. Said, additively; a
  // reader that needs one snapshot (export) reads again (side sweep: portable-export-mixes-history-revisions)
  let mixed = false
  const revision = (etag) => (typeof etag === 'string' && etag ? etag.replace(/#\d+$/, '') : '')
  const out = (o) => ({ ...o, ...(refused ? { refused, ...(refusedAt.length === refused ? { refusedAt: refusedAt.slice(-500) } : {}) } : {}), ...(mixed ? { mixed: true } : {}) })
  let p = first
  for (let i = 1; i < maxPages && p && p.more; i++) {
    const since = Number(p.version)
    if (!Number.isFinite(since) || since <= 0) break
    const next = await read(since).catch(() => null)
    if (!next || !Array.isArray(next.entries) || (next.status && next.status !== 200)) return out({ ...first, entries, incomplete: true })
    if (revision(first.etag) && revision(next.etag) && revision(next.etag) !== revision(first.etag)) mixed = true
    entries.push(...next.entries); p = next; refused += Number(next.refused) || 0; if (Array.isArray(next.refusedAt)) refusedAt.push(...next.refusedAt)
  }
  if (p && p.more) return out({ ...first, entries, incomplete: true }) // stopped at maxPages with pages still to come: not the whole history (sync sweep, 2026-10-10)
  return out({ ...first, entries, more: false })
}

/** DID A READ OPEN THESE PLACES? (sync sweep 2026-12-12 P4, still open 12-13): a re-read for an edit the poll could not carry answered
 *  200 while a box it was asked for stayed sealed (an earlier room key out of reach just now) — and the reader took the new edit record,
 *  so the edit was skipped for good. `places`: the ledger indexes that must have opened; none given = every box of the read. A read that
 *  refused boxes without saying which (`refusedAt`) opened none of them for certain. */
export function openedAll (r, places = null) {
  const refused = Number(r && r.refused) || 0
  if (!refused) return true
  if (!Array.isArray(places) || !Array.isArray(r.refusedAt) || r.refusedAt.length !== refused) return false
  return places.every((i) => !r.refusedAt.includes(i))
}
