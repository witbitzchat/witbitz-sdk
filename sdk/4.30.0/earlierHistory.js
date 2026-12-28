// earlierHistory.js — a linked continuation's EARLIER VERSIONS in an export (side sweep: room-export-omits-linked-earlier-history).
// The conversation draws the parent chain's messages when this device holds their keys (space.js loadEpochChainHistory), but both
// exports read the selected room's record alone and finished as if that were all of it. The portable file now carries the earlier
// versions' messages beside its own (`earlier`, additive — a recreate replays `entries` as before), and when they cannot be read, or
// the export cannot carry them (the sealed download: one Space's record), it SAYS so. Pure — the caller passes the reader.

/** This device's keys for a room's earlier versions ({ parentRoom: mk, … }), or null (not a linked continuation here). */
export function epochKeysOf(room, storage = globalThis.localStorage) {
  try { const s = storage && storage.getItem('space:epoch:' + room); const o = s ? JSON.parse(s) : null; return o && typeof o === 'object' && Object.keys(o).length ? o : null } catch { return null }
}

/** → { earlier: { from, count, entries } | null, note: '' | a sentence for the toast }.
 *  `parent` is the room's config's parent; `readChain(parent, mk, epochKeys)` reads the chain (spaceFork readEpochChain).
 *  `configRead: false` = the room's settings (where the parent is named) could not be read: a room this device follows earlier
 *  versions of then says they are left out, not nothing (side sweep: room-export-omits-linked-earlier-history, reopened). */
const UNREAD = ' Its earlier versions’ messages couldn’t be read just now, so they are not in the file — export again to try once more.'
export async function earlierForExport({ parent, epochKeys, readChain, configRead = true }) {
  if (!parent && epochKeys && configRead === false) return { earlier: null, note: UNREAD }
  if (!parent || !epochKeys) return { earlier: null, note: '' } // not a continuation of an earlier version this device follows
  if (!epochKeys[parent] || typeof readChain !== 'function') return { earlier: null, note: ' Its earlier versions’ messages aren’t on this device, so they are not in the file.' }
  try {
    const entries = await readChain(parent, epochKeys[parent], epochKeys)
    if (!Array.isArray(entries)) throw new Error('no_history')
    // the note counts MESSAGES as drawn: a photo's Safe media copy (`kind: 'safe'`) is its own entry, drawn in the photo's place — as
    // spaceExport.js messageCount (side sweep: room-export-counts-hidden-records-as-messages); the file keeps both, `count` = entries
    const shown = entries.filter((e) => !(e && e.kind === 'safe')).length
    return { earlier: { from: parent, count: entries.length, entries }, note: shown ? ' Its earlier versions’ ' + shown + ' message' + (shown === 1 ? ' is' : 's are') + ' included too.' : '' }
  } catch { return { earlier: null, note: UNREAD } }
}

/** The sealed download holds ONE version's record: a continuation says its earlier versions are not in it. */
export const sealedEarlierNote = (epochKeys) => (epochKeys ? 'This file holds this version of the Space only — its earlier versions’ messages are not in it.' : '')
