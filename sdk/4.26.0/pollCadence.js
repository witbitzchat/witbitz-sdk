// pollCadence.js — HOW OFTEN THE OPEN ROOM IS ASKED, AND ITS APPROVALS (space.js pollTick). Pure: the page passes what it knows.
//
// ★ THE ROOM'S STREAM CARRIES THE NEWS (the owner, 2026-12-15, the 5xx alarm: 7,900 calls in 5 minutes, a third through the one
//   confidential enclave): every write is announced on the room's stream ({k:'entries'} → a poll at once, agent/spaceService.mjs
//   announceWrite; a turn's own frames too — the enclave publishes them as well). Yet for 12 s after any message the page asked every
//   0.6 s anyway — ~20 reads per message, most of the enclave's load. With the stream PROVEN for this room (frames have arrived), the
//   burst becomes the stream's safety net (3 s). A message this device just sent still waits at the fast rate until it is confirmed;
//   no stream (Hide my IP opens none, a relay down, a socket that never spoke): exactly as before.
// ★ APPROVALS: a card was looked for every 4 s while a room is open. With the stream proven, every 15 s — and at once whenever the
//   stream says the room changed or a turn ended (space.js clears the clock on those frames), which is when a card can appear.
export const POLL_FAST = 600, POLL_STREAM = 350, POLL_WATCH = 1000, POLL_MAX = 15000
export const STREAM_SAFETY_MS = 3000
export const PENDING_EVERY = 4000, PENDING_EVERY_STREAMED = 15000

/** The next wait before polling the open room again. */
export function nextPollInterval ({ readRefused = false, partial = false, streamFeeding = false, streamProven = false, active = false, awaitingDelivery = false, turnLive = false, watching = false, prev = POLL_FAST } = {}) {
  if (readRefused) return POLL_MAX // a read this device cannot open: the slow rate
  if (partial) return streamFeeding ? STREAM_SAFETY_MS : POLL_STREAM // a reply being written
  if (active) return streamProven && !awaitingDelivery ? STREAM_SAFETY_MS : POLL_FAST // a live exchange: the stream brings it, else the fast rate
  if (turnLive || awaitingDelivery || watching) return POLL_WATCH
  return Math.min(Math.round(prev * 1.7), POLL_MAX)
}

/** How often the open room's waiting approvals are read. */
export const pendingEvery = (streamProven) => (streamProven ? PENDING_EVERY_STREAMED : PENDING_EVERY)
