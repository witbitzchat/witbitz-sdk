// sdkPersonalAgent.js — wb.personalAgent: THE PERSONAL AGENT (docs/personal-agent.md). An always-on agent on the account's cloud device
// that reads the person's solo Spaces and private lanes (never a shared Space directly) and keeps their PROFILE in a home Space of its
// own. In production (PERSONAL_AGENT=1 on the Space service and in the turn enclave's policy; the cloud device takes handed keys) and on the
// dev server (startDevServer({ personalAgent: true }), docs/personal-agent.md § 9) — from a client that holds its own keys, never a vault.
//   enable({ tier, every, hours, tz })   find (or make) the home Space, hand the cloud device its key, tell it the home and timing
//   setSources(spaces, { exclude })      which solo Spaces and private lanes it reads — a shared Space is refused by name
//   checkNow()                           one check-in now (the device decides: nothing new → no model call)
//   status()                             { home, every, hours, tz, paused, lastBeat, sources, excluded }
//   profile() / editProfile(change)      read the profile; the person's own edits (add / change / remove), compare-and-set
//   inbox()                              what the agent told the person
//   rules({ text }) / checklist({ text }) read or replace the instructions the agent follows at each check-in
//   contextFor()                         the profile as text for a turn's `context` (the assistant in solo Spaces and lanes)
import { applyUpdate, entriesOf, profileForMessage, PROFILE_DOC, INBOX_DOC, RULES_DOC, CHECKLIST_DOC, DEFAULT_RULES, DEFAULT_CHECKLIST, RULES_MAX } from './profileDoc.js'
import { sourceKind } from './profileDoc.js'
import { readAllPages } from './ledgerView.js'

const fail = (code, text) => Object.assign(new Error('witbitz: ' + text), { code })
const lower = (s) => String(s || '').trim().toLowerCase()
// TALK TO STAR (talkMode.js; the owner, 2026-12-29: "Can star know he is a conversation so he should give much shorter answers"): a message
// spoken in the app's voice conversation starts with TALK_MARK, and Star's instructions say how to answer one — it is read aloud.
export const TALK_MARK = '🗣 '
// SPOKEN TURNS ANSWER AT ONCE (the owner, 2026-12-29: "We need to make the delay much better" → "The biggest is the turn itself"): a
// lookup before the first words cost 2–3 s, measured in production. The rule as it was is VOICE_RULES_BEFORE: a home that has it gets this one in
// its place (compass.js ensureVoiceRule).
export const VOICE_RULES_BEFORE = Object.freeze(['VOICE CONVERSATION — this comes before every other instruction about length and form: a message that starts with 🗣 was SPOKEN to you, and your answer is READ ALOUD. Answer it in at most three short sentences, about 60 words, the way a person talks: the most important thing first, then stop. No lists, bullets, headings, bold, links, tables or emoji — not for advice, a summary or a plan either. Add nothing that was not asked: no extra tips, reasons or background. If there is more, offer it in a few words ("Want the rest?") instead of saying it.'])
export const VOICE_RULE = 'VOICE CONVERSATION — this comes before every other instruction about length and form: a message that starts with 🗣 was SPOKEN to you, and your answer is READ ALOUD. Answer it in at most three short sentences, about 60 words, the way a person talks: the most important thing first, then stop. No lists, bullets, headings, bold, links, tables or emoji — not for advice, a summary or a plan either. Add nothing that was not asked: no extra tips, reasons or background. If there is more, offer it in a few words ("Want the rest?") instead of saying it. Answer at once from what you know and the profile that comes with the question. Look something up only when the answer needs it, and then first say, in one short sentence, what you will check ("Let me look at your calendar.") — the person hears that while you look.'
export const AGENT_PERSONA = VOICE_RULE + ' ' + 'You are the person\'s own agent. You know their profile (it comes with each question) and can search everything said in their Spaces (memory_search) and read around what you find (list_sources, read_source). Look in the profile FIRST: it holds what you learned from their mail, calendar and Spaces; then memory_search, with several wordings and in each language they write in. Both cover only their Spaces — something not there may still be in the profile or in their mail and calendar (use those tools), so never say a thing does not exist because one Space search found nothing. Mail is not copied anywhere: search it where it is (Gmail\'s search query, Outlook\'s $search) and read the few messages that match. Your daily notes (daily_notes) say what happened on which day. Asked for ADVICE, suggestions or recommendations (only then): first look up what you know about THAT topic (profile_search, then memory_search) — what they already do, tried, liked, their goals and the people or pets involved — and build the answer on it, by name: build on what they already do before offering anything new, and leave out generic options that ignore it. Asked a QUESTION OF FACT: give the answer and where it came from in a sentence or two — do not list what you searched or checked, what you did not find, or the background around it. Answer what was asked, briefly and plainly — no headings for a short answer. Never guess what was not said: a person\'s gender (use their name), a reason, a time. State a date or a time exactly as you read it; do not work out weekdays, which came first, or how far apart things are unless asked. Do not add guesses about how the person felt or what they will do. If you do not know, say so.' // the real-model runs, 2026-12-24: right answers marked down for unasked, wrong reasoning around them
export const HOME_NAME = 'Star' // the owner, 2026-12-25: "Let's go with sidekick" → "too weird" → Compass → "I want it to be short" → Star — the person may rename it
// THE HOME'S PLATFORM TOOLS: reading, searching, files and connections — not the ones that draw into the chat (a photo, a chart, a place,
// an itinerary, a mini-app). The real-model runs, 2026-12-24: answers about facts said "I tried to pull up a picture of Rome… it came
// back empty", unasked, and the judge failed them for it.
// A HOME MADE A MOMENT AGO IS NOT ALWAYS READY (sync sweep 2026-12-27 #14) — the app's numbers (compass.js writeStartingDocs, homeSet;
// held equal by sdkPersonalAgentSetup.test.mjs): its starting documents are tried HOME_WRITE_TRIES times, 2.5, 5, 7.5, 10, 12.5 s apart,
// and a device that could not read or write it yet (HOME_NOT_YET) is asked again after each of HOME_SET_WAITS_MS.
export const HOME_WRITE_TRIES = 6, HOME_WRITE_WAIT_MS = 2500
export const HOME_NOT_YET = new Set(['config_unavailable', 'home_unwritable']), HOME_SET_WAITS_MS = [2500, 5000, 10_000]
// THE SCHEDULE A STAR FIRST TURNED ON STARTS WITH (sync sweep 2026-12-27 #15) — the app's (compass.js CHECK_EVERY_MIN, WAKING_HOURS,
// CONNECTORS_EVERY_MIN; held equal by sdkPersonalAgentSetup.test.mjs): a check-in every 30 minutes between 07:00 and 23:00 in the person's
// own time zone, the home's connected services looked at hourly. The device's own fallback (08:00–22:00 UTC, services never) was what an
// SDK setup got. Only for a Star the device does not run yet, and only what enable()'s caller did not name.
export const STAR_START = Object.freeze({ every: 30, hours: Object.freeze([7, 23]), connEvery: 60 })
const zoneHere = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }
export const HOME_PLATFORM_TOOLS = ['read_url', 'fetch_url', 'web_search', 'look_at_image', 'read_file', 'write_pdf', 'write_document', 'write_spreadsheet', 'connection_call', 'schedule_task', 'list_schedules', 'cancel_schedule']

export class PersonalAgent {
  constructor(wb) { this._wb = wb; this._home = null; this._homeLink = null }
  _noVault() { if (this._wb.vault) throw fail('vault_unsupported', 'the personal agent is not in a vault yet'); this._mine() }
  /** INTERNAL — STAR IS ONE ACCOUNT'S (sync sweep, open since 2026-12-26): the client outlives a sign-in, and this handle kept the first
   *  account's home and the profile read from it — the next account's solo Space got that profile with its turns. `_owner` is the address
   *  enable() ran for; another address signed in → everything of the first is dropped here (they turn Star on again themselves).
   *  Signed out: nothing is dropped (the same person may sign in again) and nothing is attached. → is the signed-in account its owner? */
  _mine() {
    const me = lower(this._wb._session && this._wb._session.email)
    if (this._owner && me && me !== this._owner) { this._home = null; this._homeLink = null; this._ctx = null; this._attach = undefined; this._owner = null; this._lookDue = false }
    return !this._owner || me === this._owner
  }
  /** The home Space handle (null before enable). */
  get home() { this._mine(); return this._home }
  async enable({ tier, every, hours, tz, home, connEvery, maxRuns, firstCheck } = {}) { // connEvery: minutes between checks of the home Space's connected services (0 = never); maxRuns: check-ins a day that may use the model (default 60); firstCheck: false — no check-in of its own after the first setSources()
    this._noVault()
    const w = this._wb
    const me = w._session && w._session.email
    if (!me) throw fail('sign_in_required', 'the personal agent belongs to an account')
    this._owner = lower(me)
    if (home) this._home = home
    // THE PREREQUISITES FIRST (sync sweep 2026-12-25 #13): the account backup's key and a cloud device that takes it — a client that
    // cannot finish makes no home Space (it left one behind, with its three documents, and every retry made another).
    await w.cloudDevice.handKey()
    // THE HOME THE ACCOUNT ALREADY HAS (sync sweep 2026-12-27 #3; the app's compass.js ensureHome): a client whose handle is empty — a
    // reload, another device — made a NEW home here and pointed the device's check-ins at it, leaving the profile behind in the old one.
    const had = ((await w.cloudDevice._ask('agentget')) || {}).agent || null
    if (!this._home && had && had.home) this._home = await this._homeOf(String(had.home), me)
    if (!this._home) this._home = await w.createSpace({ agent: { name: HOME_NAME, persona: AGENT_PERSONA }, admission: { emails: [me] }, personalAgent: true, platformTools: HOME_PLATFORM_TOOLS, ...((tier || !w._devRoot) ? { tier: tier || 'enclave' } : {}) }) // CONFIDENTIAL outside the dev server (§ 10.8 step 2): the read token in its pa-device doc must reach no server
    // Each starting document only where it is missing: a setup cut short is finished by the next enable(), and a home in use keeps its own.
    await this._seed(RULES_DOC, { text: DEFAULT_RULES }, 'the agent\'s rules')
    await this._seed(CHECKLIST_DOC, { text: DEFAULT_CHECKLIST }, 'the check-in list')
    await this._seed(PROFILE_DOC, { entries: [] }, 'nothing yet')
    this._homeLink = this._home.shareLink
    const start = had ? {} : { every: STAR_START.every, hours: [...STAR_START.hours], tz: zoneHere(), connEvery: STAR_START.connEvery } // a Star the device runs already keeps its own
    const set = await this._homeSet(() => w.cloudDevice._ask('agent', { home: this._homeLink, ...start, ...(every ? { every } : {}), ...(hours ? { hours } : {}), ...(tz ? { tz } : {}), ...(connEvery !== undefined ? { connEvery } : {}), ...(maxRuns ? { maxRuns } : {}) }))
    if (firstCheck === false) this._lookDue = false; else if (!had) this._lookDue = true // …and it looks once as soon as it knows what to read (setSources), as the app's first look
    return set
  }
  /** INTERNAL — the home the cloud device holds for this account (`room`), opened from this client's list of the account's Spaces (after
   *  one sync, for a home another device just made). → its handle; null = not Star's home any more (its sealed settings no longer say so,
   *  someone else is in it, or the person deleted it): a new one is made, as the app does. THROWS rather than replace a home it could not
   *  check: `home_elsewhere` (this client does not hold it — pass enable({ home }) to choose another on purpose), or the read's own error. */
  async _homeOf(room, me) {
    const w = this._wb
    const row = () => ((w.backup && w.backup.rooms) || []).find((r) => r && r.room === room && typeof r.link === 'string' && r.link)
    let rec = row()
    if (!rec && w.account && w.account.enabled && typeof w.account.sync === 'function') { await w.account.sync().catch(() => null); rec = row() }
    if (!rec) {
      if ((((w.backup && w.backup._s) || {}).tomb || []).some((t) => t && t.room === room)) return null // deleted on purpose (backup.remove's mark)
      throw fail('home_elsewhere', 'the personal agent already has a home Space that this client does not hold — restore the account\'s Spaces here, or pass enable({ home })')
    }
    const sp = await w.openSpace(rec.link)
    let mine = false
    try {
      const cfg = await sp._gateConfig({ fresh: true })
      const adm = await sp.admission()
      const admitsMe = adm && !adm.lane && typeof sp.admits === 'function' ? await sp.admits(me) : false
      mine = !!cfg && cfg.personalAgent === true && sourceKind(adm, me, { admitsMe }) === 'solo'
    } catch (e) { try { sp.close() } catch { /* never opened fully */ } throw e }
    if (mine) return sp
    try { sp.close() } catch { /* */ }
    return null
  }
  /** `spaces`: Space or Lane handles (or { link, name }); `exclude`: room ids taken out — never read, even if listed. */
  async setSources(spaces = [], { exclude = [] } = {}) {
    this._noVault()
    const sources = spaces.map((s) => (s && s.shareLink ? { link: s.shareLink, name: s._title || s.title || s.name || '' } : { link: String(s && s.link || ''), name: String(s && s.name || '') }))
    return this._firstLook(await this._wb.cloudDevice._ask('agentsrc', { sources, exclude: exclude.map((x) => (typeof x === 'string' ? x : x.room)), hold: true })) // hold: what is taken out here stays out though the app's own list (Star's copy) still names it
  }
  /** INTERNAL — ONE CHECK-IN RIGHT AFTER A STAR FIRST TURNED ON IS TOLD WHAT TO READ (the app's compass.js firstLook; #15), outside its
   *  hours too, so it is seen to learn something. Not waited for and never an error: the device's own rounds go on without it.
   *  → `answer` (setSources' own). */
  _firstLook(answer) {
    if (this._lookDue) { this._lookDue = false; this._looked = this.checkNow().catch(() => null) }
    return answer
  }
  async checkNow({ services = false } = {}) { this._noVault(); const r = await this._wb.cloudDevice._ask('agentnow', services ? { services: true } : {}); return r.result } // services: look at the connected services now too
  async status() { this._noVault(); return (await this._wb.cloudDevice._ask('agentget')).agent }
  async _read(name) {
    const sp = this._home; if (!sp) throw fail('not_enabled', 'enable the personal agent first')
    const d = await sp._client.state(sp.room, sp._mk, name)
    if (!d || d.status !== 200) throw fail('unreadable', `the agent's ${name} could not be read`)
    return d
  }
  async _write(name, state, summary, ifV) {
    const sp = this._home
    const r = await sp._client.state(sp.room, sp._mk, name, state, summary, 'you', ifV)
    if (!r || r.status !== 200) throw Object.assign(fail(r && r.status === 409 ? 'version_conflict' : 'write_failed', `the agent's ${name} was not saved`), { status: r && r.status })
    return r
  }
  async _seed(name, state, summary) {
    for (let i = 0; ; i++) {
      try {
        const cur = await this._read(name)
        if ((cur.v || 0) !== 0 || cur.state != null) return
        try { await this._write(name, state, summary, 0) } catch (e) { if (e.code !== 'version_conflict') throw e } // another device wrote it first
        return
      } catch (e) { if (i >= HOME_WRITE_TRIES - 1 || (e && e.code && e.code !== 'unreadable' && e.code !== 'write_failed')) throw e } // a new home whose seal is still landing: tried again (#14)
      await this._wait(HOME_WRITE_WAIT_MS * (i + 1))
    }
  }
  /** INTERNAL — the device told its home (`ask`); one that could not read or write the home YET is asked again (the app's homeSet). */
  async _homeSet(ask) {
    for (let i = 0; ; i++) {
      try { return await ask() } catch (e) { if (!(e && HOME_NOT_YET.has(e.code)) || i >= HOME_SET_WAITS_MS.length) throw e }
      await this._wait(HOME_SET_WAITS_MS[i])
    }
  }
  _wait(ms) { return new Promise((r) => setTimeout(r, ms)) }
  async profile() { this._noVault(); return entriesOf(await this._read(PROFILE_DOC)) }
  /** The person's own change: { add: [{ text, about, kind?, when?, until? }], change: [{ id, text?, kind?, when?, until? }], remove: [id] } — retried on a concurrent write. */
  async editProfile(change = {}) { this._noVault();
    for (let i = 0; i < 4; i++) {
      const cur = await this._read(PROFILE_DOC)
      const res = applyUpdate(entriesOf(cur), change, { by: 'you' })
      const keep = cur && cur.state && typeof cur.state === 'object' ? cur.state : {} // what else the doc holds stays (a newer writer may keep more)
      // saved: the profile read for turns (_contextFor, a minute) is dropped — the next turn must not carry what was just deleted or corrected (sync sweep 2026-12-27 #12; the app's forgetStarProfile)
      try { await this._write(PROFILE_DOC, { ...keep, entries: res.entries }, `${res.entries.length} things the agent knows`, cur.v || 0); this._ctx = null; return res.entries } catch (e) { if (e.code !== 'version_conflict') throw e }
    }
    throw fail('version_conflict', 'the profile kept changing; try again')
  }
  /** What Star told the person: its own messages in its Space (op pasay) → [{ text, at, kind: 'tell' | 'reminder' }], oldest first. */
  async inbox() {
    this._noVault()
    if (!this._homeLink) return []
    const { room, mk } = await this._wb._openLink(this._homeLink, {})
    // EVERY PAGE (a poll answers one, bounded in bytes), and a read that failed is not an empty inbox (sync sweep, open since 2026-12-26):
    // what Star said after the first page was missing, and an unreadable Space read as "Star said nothing"
    const v = await readAllPages((since) => this._wb._client.poll(room, mk, undefined, since))
    if (!v || v.incomplete) throw fail('unreadable', 'what the agent told you could not be read')
    return v.entries.filter((e) => e && e.self && e.pa && e.text).map((e) => ({ text: e.text, at: Number(e.ts) || 0, kind: e.pa }))
  }
  /** Read, or replace with `text`, the instructions Star follows → the text as it is SAVED: at most RULES_MAX characters (the app's "How Star
   *  works" takes the same), so a longer one comes back cut; '' goes back to the default. The write is over the version read and tried
   *  again when another device wrote meanwhile (the app's starKnows.js writeText). */
  async rules({ text } = {}) { this._noVault(); return this._text(RULES_DOC, DEFAULT_RULES, 'the agent\'s rules', text) }
  async checklist({ text } = {}) { this._noVault(); return this._text(CHECKLIST_DOC, DEFAULT_CHECKLIST, 'the check-in list', text) }
  async _text(name, fallback, summary, text) {
    if (text === undefined) return (await this._read(name)).state?.text || fallback
    const saved = String(text).slice(0, RULES_MAX)
    for (let i = 0; i < 4; i++) {
      const cur = await this._read(name)
      try { await this._write(name, { text: saved }, summary, cur.v || 0); return saved || fallback } catch (e) { if (e.code !== 'version_conflict') throw e }
    }
    throw fail('version_conflict', `${summary} kept changing; try again`)
  }
  /** INTERNAL — the profile as context for a turn in `space`, or '' (the agent not enabled on this client, attaching switched off, the
   *  home itself, a shared Space). The profile is read at most once a minute; a Space's kind at every turn (a person can be added in place). The facts that share the
   *  message's words go first (§ 10.6). */
  async _contextFor(space, message = '') {
    if (!this._mine() || !this._home || this._attach === false || this._wb.vault || !space || space.room === this._home.room) return ''
    // The Space's kind is read FRESH for every turn (sync sweep 2026-12-25 #2): a person can be added in place, and a remembered "solo"
    // (or the gate's own cache) would hand them the profile. A read that fails attaches nothing — this turn only.
    const me = this._wb._session && this._wb._session.email
    if (typeof space._isEnclave !== 'function' || !space._isEnclave()) return '' // only a CONFIDENTIAL Space's turn (owner, 2026-12-26; starRoom.js)
    if (typeof space._gateConfig === 'function') { try { const c = await space._gateConfig({ fresh: true, plainMark: true }); if (c && c.inference === 'zdr') return '' } catch { return '' } } // …nor one that also takes zero-retention models
    const adm = await space.admission().catch(() => null)
    const admitsMe = adm && !adm.lane && typeof space.admits === 'function' ? await space.admits(me).catch(() => false) : false
    if (!sourceKind(adm, me, { admitsMe })) return ''
    if (!this._ctx || Date.now() - this._ctx.at > 60_000) this._ctx = { at: Date.now(), entries: await this.profile() }
    return this._contextText(this._ctx.entries, message)
  }
  /** Attach the profile to turns in solo Spaces and private lanes (the default once enabled), or stop. */
  attachProfile(on = true) { this._noVault(); this._attach = !!on; this._ctx = null; return this._attach }
  /** The profile as context for a turn in a solo Space or private lane (capped: `context` takes 4,000 characters). */
  async contextFor({ max = 3500, message = '' } = {}) { this._noVault(); return this._contextText(await this.profile(), message, max) }
  _contextText(entries, message, max = 3500) {
    const text = profileForMessage(entries, message, max - 60)
    return text ? `What you know about the person (their profile):\n${text}` : ''
  }
}
