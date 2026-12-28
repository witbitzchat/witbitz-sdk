// pipesAbsorb.js — which rooms of the private-assistant list (the pipes doc) the key store takes keys from.
// ⛔ A DELETED SPACE'S KEY IS NOT TAKEN BACK FROM THE PIPES EITHER (the owner's log, 2026-12-13: 4 deleted Spaces and their 4 assistant
//   rooms were "removed … deleted on another device · held by key store" twice a minute). The index read never takes a deleted Space's
//   key back (2026-11-12), but every sync pass also reads the pipes doc, which still names each Space with its assistant room — and
//   their keys — so the key store took them back, the index pass found a deleted Space with a key and forgot it, and the next pass
//   took it back again. `gone` = the rooms the account's index marks deleted (and the ones forgotten here): never taken from a pipe.
// → [[room, mk], …] — what to keep from this pipe.
export function pipeKeysToKeep (pp, gone = new Set()) {
  const out = []
  if (!pp || typeof pp !== 'object') return out
  for (const k of ['shared', 'lane', 'laneA', 'laneB']) {
    const ep = pp[k]
    if (ep && typeof ep.room === 'string' && ep.room && typeof ep.mk === 'string' && ep.mk && !gone.has(ep.room)) out.push([ep.room, ep.mk])
  }
  return out
}
