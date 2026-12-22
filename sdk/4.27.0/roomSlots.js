// roomSlots.js — AT MOST n AT ONCE PER ROOM (2026-12-04). A confidential Space's requests each need an enclave worker; its own warm
// worker takes one at a time, and every request past it starts a fresh worker on the enclave's 2 CPUs (1–1.5 s each) — a Space
// opening with all its photos at once waited 2–2.4 s per photo and slowed every other request (production's slow lines, 12-04).
//   const slots = makeRoomSlots(2); const done = await slots.take(room); try { … } finally { done() }
export function makeRoomSlots (n = 2) {
  const lanes = new Map() // room → { busy, wait: [resolve…] }
  return {
    async take (room) {
      let lane = lanes.get(room)
      if (!lane) lanes.set(room, (lane = { busy: 0, wait: [] }))
      if (lane.busy >= n) await new Promise((res) => lane.wait.push(res)) // woken holding the slot the last one gave up
      else lane.busy++
      let freed = false
      return () => {
        if (freed) return
        freed = true
        const next = lane.wait.shift()
        if (next) next() // the slot passes straight on
        else if (--lane.busy <= 0) lanes.delete(room)
      }
    },
    busy: (room) => (lanes.get(room) || { busy: 0 }).busy,
  }
}

/** Run `reads` one after another for `room`, stopping when `current()` is another room; a second call for the same room while one
 *  runs shares it. → run(room). For a room's settings (space.js readRoomSettings): in turn they reuse the room's warm worker. */
export function makeInTurn (reads, current) {
  let run = null
  return async function inTurn (room) {
    if (!room) return
    if (run && run.room === room) return run.p
    const p = (async () => {
      for (const read of reads(room)) {
        if (current() !== room) return
        try { await read() } catch { /* each read says its own failure */ }
      }
    })()
    run = { room, p }
    try { await p } finally { if (run && run.p === p) run = null }
  }
}
