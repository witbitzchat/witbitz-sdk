// sdkPersonalAgent.js — wb.personalAgent: THE PERSONAL AGENT (docs/personal-agent.md). An always-on agent on the account's cloud device
// that reads the person's solo Spaces and private lanes (never a shared Space directly) and keeps their PROFILE in a home Space of its
// own. Today on the dev server only (startDevServer({ personalAgent: true }), docs/personal-agent.md § 9).
//   enable({ tier, every, hours, tz })   make (or reuse) the home Space, hand the cloud device its key, tell it the home and timing
//   setSources(spaces, { exclude })      which solo Spaces and private lanes it reads — a shared Space is refused by name
//   checkNow()                           one check-in now (the device decides: nothing new → no model call)
//   status()                             { home, every, hours, tz, paused, lastBeat, sources, excluded }
//   profile() / editProfile(change)      read the profile; the person's own edits (add / change / remove), compare-and-set
//   inbox()                              what the agent told the person
//   rules({ text }) / checklist({ text }) read or replace the instructions the agent follows at each check-in
//   contextFor()                         the profile as text for a turn's `context` (the assistant in solo Spaces and lanes)
import { applyUpdate, entriesOf, profileForMessage, PROFILE_DOC, INBOX_DOC, RULES_DOC, CHECKLIST_DOC, DEFAULT_RULES, DEFAULT_CHECKLIST } from './profileDoc.js'
import { sourceKind } from './profileDoc.js'

const fail = (code, text) => Object.assign(new Error('witbitz: ' + text), { code })
export const AGENT_PERSONA = 'You are the person\'s own agent. You know their profile (it comes with each question) and can read their Spaces (list_sources, read_source). Look in the profile FIRST: it holds what you learned from their mail, calendar and Spaces. read_source covers only their Spaces — something not there may still be in the profile or in their mail and calendar (use those tools), so never say a thing does not exist because one Space search found nothing. Asked for ADVICE, suggestions or recommendations (only then): first look up what you know about THAT topic (profile_search, then read_source with its words) — what they already do, tried, liked, their goals and the people or pets involved — and build the answer on it, by name: build on what they already do before offering anything new, and leave out generic options that ignore it. Asked a QUESTION OF FACT: give the answer and where it came from in a sentence or two — do not list what you searched or checked, what you did not find, or the background around it. Answer what was asked, briefly and plainly — no headings for a short answer. Never guess what was not said: a person\'s gender (use their name), a reason, a time. State a date or a time exactly as you read it; do not work out weekdays, which came first, or how far apart things are unless asked. Do not add guesses about how the person felt or what they will do. If you do not know, say so.' // the real-model runs, 2026-12-24: right answers marked down for unasked, wrong reasoning around them
export const HOME_NAME = 'Star' // the owner, 2026-12-25: "Let's go with sidekick" → "too weird" → Compass → "I want it to be short" → Star — the person may rename it
// THE HOME'S PLATFORM TOOLS: reading, searching, files and connections — not the ones that draw into the chat (a photo, a chart, a place,
// an itinerary, a mini-app). The real-model runs, 2026-12-24: answers about facts said "I tried to pull up a picture of Rome… it came
// back empty", unasked, and the judge failed them for it.
export const HOME_PLATFORM_TOOLS = ['read_url', 'fetch_url', 'web_search', 'look_at_image', 'read_file', 'write_pdf', 'write_document', 'write_spreadsheet', 'connection_call', 'schedule_task', 'list_schedules', 'cancel_schedule']

export class PersonalAgent {
  constructor(wb) { this._wb = wb; this._home = null; this._homeLink = null }
  _noVault() { if (this._wb.vault) throw fail('vault_unsupported', 'the personal agent is not in a vault yet') }
  /** The home Space handle (null before enable). */
  get home() { return this._home }
  async enable({ tier, every, hours, tz, home, connEvery, maxRuns } = {}) { // connEvery: minutes between checks of the home Space's connected services (0 = never); maxRuns: check-ins a day that may use the model (default 60)
    this._noVault()
    const w = this._wb
    const me = w._session && w._session.email
    if (!me) throw fail('sign_in_required', 'the personal agent belongs to an account')
    if (home) this._home = home
    // THE PREREQUISITES FIRST (sync sweep 2026-12-25 #13): the account backup's key and a cloud device that takes it — a client that
    // cannot finish makes no home Space (it left one behind, with its three documents, and every retry made another).
    await w.cloudDevice.handKey()
    if (!this._home) this._home = await w.createSpace({ agent: { name: HOME_NAME, persona: AGENT_PERSONA }, admission: { emails: [me] }, personalAgent: true, platformTools: HOME_PLATFORM_TOOLS, ...((tier || !w._devRoot) ? { tier: tier || 'enclave' } : {}) }) // CONFIDENTIAL outside the dev server (§ 10.8 step 2): the read token in its pa-device doc must reach no server
    // Each starting document only where it is missing: a setup cut short is finished by the next enable(), and a home in use keeps its own.
    await this._seed(RULES_DOC, { text: DEFAULT_RULES }, 'the agent\'s rules')
    await this._seed(CHECKLIST_DOC, { text: DEFAULT_CHECKLIST }, 'the check-in list')
    await this._seed(PROFILE_DOC, { entries: [] }, 'nothing yet')
    this._homeLink = this._home.shareLink
    return w.cloudDevice._ask('agent', { home: this._homeLink, ...(every ? { every } : {}), ...(hours ? { hours } : {}), ...(tz ? { tz } : {}), ...(connEvery !== undefined ? { connEvery } : {}), ...(maxRuns ? { maxRuns } : {}) })
  }
  /** `spaces`: Space or Lane handles (or { link, name }); `exclude`: room ids taken out — never read, even if listed. */
  async setSources(spaces = [], { exclude = [] } = {}) {
    this._noVault()
    const sources = spaces.map((s) => (s && s.shareLink ? { link: s.shareLink, name: s._title || s.title || s.name || '' } : { link: String(s && s.link || ''), name: String(s && s.name || '') }))
    return this._wb.cloudDevice._ask('agentsrc', { sources, exclude: exclude.map((x) => (typeof x === 'string' ? x : x.room)) })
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
    const cur = await this._read(name)
    if ((cur.v || 0) !== 0 || cur.state != null) return
    try { await this._write(name, state, summary, 0) } catch (e) { if (e.code !== 'version_conflict') throw e } // another device wrote it first
  }
  async profile() { this._noVault(); return entriesOf(await this._read(PROFILE_DOC)) }
  /** The person's own change: { add: [{ text, about }], change: [{ id, text }], remove: [id] } — retried on a concurrent write. */
  async editProfile(change = {}) { this._noVault();
    for (let i = 0; i < 4; i++) {
      const cur = await this._read(PROFILE_DOC)
      const res = applyUpdate(entriesOf(cur), change, { by: 'you' })
      try { await this._write(PROFILE_DOC, { entries: res.entries }, `${res.entries.length} things the agent knows`, cur.v || 0); return res.entries } catch (e) { if (e.code !== 'version_conflict') throw e }
    }
    throw fail('version_conflict', 'the profile kept changing; try again')
  }
  /** What Star told the person: its own messages in its Space (op pasay) → [{ text, at, kind: 'tell' | 'reminder' }], oldest first. */
  async inbox() {
    this._noVault()
    if (!this._homeLink) return []
    const { room, mk } = await this._wb._openLink(this._homeLink, {})
    const v = await this._wb._client.poll(room, mk)
    return (Array.isArray(v && v.entries) ? v.entries : []).filter((e) => e && e.self && e.pa && e.text).map((e) => ({ text: e.text, at: Number(e.ts) || 0, kind: e.pa }))
  }
  async rules({ text } = {}) { this._noVault(); if (text === undefined) return (await this._read(RULES_DOC)).state?.text || DEFAULT_RULES; const cur = await this._read(RULES_DOC); await this._write(RULES_DOC, { text: String(text).slice(0, 4000) }, 'the agent\'s rules', cur.v || 0); return text }
  async checklist({ text } = {}) { this._noVault(); if (text === undefined) return (await this._read(CHECKLIST_DOC)).state?.text || DEFAULT_CHECKLIST; const cur = await this._read(CHECKLIST_DOC); await this._write(CHECKLIST_DOC, { text: String(text).slice(0, 4000) }, 'the check-in list', cur.v || 0); return text }
  /** INTERNAL — the profile as context for a turn in `space`, or '' (the agent not enabled on this client, attaching switched off, the
   *  home itself, a shared Space). The profile is read at most once a minute; a Space's kind at every turn (a person can be added in place). The facts that share the
   *  message's words go first (§ 10.6). */
  async _contextFor(space, message = '') {
    if (!this._home || this._attach === false || this._wb.vault || !space || space.room === this._home.room) return ''
    // The Space's kind is read FRESH for every turn (sync sweep 2026-12-25 #2): a person can be added in place, and a remembered "solo"
    // (or the gate's own cache) would hand them the profile. A read that fails attaches nothing — this turn only.
    const me = this._wb._session && this._wb._session.email
    if (typeof space._gateConfig === 'function') { try { await space._gateConfig({ fresh: true, plainMark: true }) } catch { return '' } }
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
