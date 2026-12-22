// sdkChangeWatch.js — AN SDK CLIENT READS ITS SPACES AS THE APP DOES (the owner, 2026-12-19: "First we need the sdk and its tests to match
// the app" → the relay socket "Exactly like the app"). ONE change inbox per client (changeInbox.js makeChangeInbox — the app's rules):
// while a Space is quiet it is not read on a timer — the client asks "what changed?" every CHANGES_EVERY (every CHANGES_PUSHED_EVERY
// while the push socket is up, changePush.js) and reads only the Spaces named, those of an inbox the server forgot, and all of them when
// the question could not be answered; each Space still reads itself every CHANGES_SAFETY_MS (witbitz-sdk.js Space._interval). A push hint
// for a Space reads it at once. The space.js twin is changesTick / ensureChangePush / onChangeHint.
import { makeChangeInbox, newInboxId, CHANGES_EVERY, CHANGES_PUSHED_EVERY } from './changeInbox.js'
import { startChangePush } from './changePush.js'

/** One client's watch. `client`: the room client (its `changes`); `WebSocketImpl` (none: no push socket — the 2 s question alone). */
export function makeChangeWatch ({ client, WebSocketImpl = null, relay, every = CHANGES_EVERY, pushedEvery = CHANGES_PUSHED_EVERY, push: startPush = startChangePush } = {}) {
  const inbox = makeChangeInbox({ id: newInboxId() })
  const spaces = new Map() // room → Set of open Spaces (one client may open a room twice)
  let timer = null, push = null, stopped = false, asking = false, hints = 0
  const kick = (room, hint = null) => { for (const sp of spaces.get(room) || []) { try { sp._inboxKick(hint) } catch { /* one Space never stops the others */ } } } // a push hint goes with it: the Space's stream may already explain it (streamHint.js)
  const kickAll = () => { for (const room of [...spaces.keys()]) kick(room) }
  const ensurePush = () => {
    if (push || !WebSocketImpl || !inbox.id()) return
    push = startPush({ inbox: inbox.id(), path: 's', WebSocketImpl, ...(relay ? { relay } : {}), onHint: (h) => { hints++; if (h && h.room) kick(h.room, h) } })
  }
  const schedule = () => {
    if (timer || stopped || !spaces.size || !inbox.enabled()) return
    timer = setTimeout(tick, push && push.up() ? pushedEvery : every)
  }
  async function tick () {
    timer = null
    if (stopped || !spaces.size || asking) return
    ensurePush()
    asking = true
    let c = null
    try { c = await inbox.check(client) } finally { asking = false }
    if (stopped) return
    if (!c) kickAll() // could not answer (or a server without the inbox — then each Space goes back to its own timer): read them all
    else if (c.reset) kickAll() // the server forgot this inbox: every Space's next read registers it again
    else for (const room of c.changed) kick(room)
    schedule()
  }
  return {
    inbox,
    /** Is the push socket up? (the question is then asked every CHANGES_PUSHED_EVERY) */
    _pushUp: () => !!(push && push.up()),
    _hints: () => hints, // hints received (diagnostics)
    /** Is the inbox in use? (false: a server without it — each Space reads on its own timer) */
    enabled: () => !stopped && inbox.enabled(),
    add (sp) { if (!sp || !sp.room) return; let set = spaces.get(sp.room); if (!set) spaces.set(sp.room, (set = new Set())); set.add(sp); schedule() },
    remove (sp) {
      const set = sp && spaces.get(sp.room)
      if (set) { set.delete(sp); if (!set.size) spaces.delete(sp.room) }
      if (!spaces.size) { clearTimeout(timer); timer = null; if (push) { push.stop(); push = null } }
    },
    stop () { stopped = true; clearTimeout(timer); timer = null; if (push) { push.stop(); push = null } spaces.clear() },
  }
}
