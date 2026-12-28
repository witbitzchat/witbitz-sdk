import { sealDoc, ub64 } from './accountSeal.js'
import { disconnectKeptSpace, keptAgentSpaceIds } from './sdkKeptAgent.js'

const fail = (code, text, status, image) => Object.assign(new Error('witbitz: ' + text), { code, ...(status ? { status } : {}), ...(image ? { image } : {}) })
const current = (wb, session, state) => { if (wb._session !== session || wb.backup?._s !== state) throw fail('account_changed', 'the account changed during the cloud-device operation') }

/** A kept Space remains solo and has no private lane of its own, on every SDK/vault device. */
export async function assertNotKept(space) {
  // ⚑ A VAULT FROM BEFORE THIS CHECK (the 4.2.0 kit) answers `vault_refused` to the unknown call — a 4.3.0 page could then open
  //   no private lane and change no members against it (second review, 2026-11-27). No answer there = no check, as before 4.3.0;
  //   the cloud device drops a kept Space that gained people or lanes at its next tick either way (cloud-device/scope.mjs).
  if (space._wb?.vault) {
    try { return await space._wb.vault._c.roomAccount(space.room, 'alwaysOn', 'assertNotKept') }
    catch (e) { if (e && e.code === 'vault_refused') return; throw e }
  }
  if (await isKeptSpace(space)) throw fail('kept_space', 'stop keeping this Space always on before adding people or private lanes')
}

export async function isKeptSpace(space) {
  const w = space._wb, a = w && w.account
  if (!a?.enabled || typeof a._read !== 'function') {
    if (!w?._session?.email || space._sharedRoom) return false
    if (!w.cloudDevice) throw fail('index_unavailable', 'the Space’s always-on status could not be checked')
    try { return (await w.cloudDevice.status()).rooms.some((r) => r.room === space.room) }
    catch (e) { if (['not_available', 'cloud_device_unavailable', 'not_enrolled', 'not_in_dev_server', 'sign_in_required'].includes(e.code)) return false; throw e } // sign_in_required: a lapsed sign-in cannot ask — and it blocked every lane and member change of an OPEN room, kept or not (second review, 2026-11-27); // cloud_device_unavailable: this deployment runs no cloud device (agent/cloudDeviceRoute.mjs, 501), so nothing here is kept
  }
  return accountMark(w, space.room)
}
/** The account's saved always-on mark for `room` (the app's and the SDK's `xindex` row) — the mark assertNotKept refuses on. */
async function accountMark(w, room) {
  const a = w.account, session = w._session, state = w.backup._s, loc = await a._where()
  current(w, session, state)
  const r = await a._read(loc, 'xindex', loc.app)
  current(w, session, state)
  if (!r.ok) throw fail('index_unavailable', 'the account’s always-on mark could not be read')
  return !!r.doc?.rooms?.[room]?.alwaysOn
}

export async function disconnectRoomLanes(w, room) {
  if (!w) return
  for (const lane of w._openLanes || []) if (lane._sharedRoom === room) lane._detachShared()
  const session = w._session, state = w.backup?._s
  const sync = async () => {
    const result = await w.account.sync()
    current(w, session, state)
    if (!result?.ok) throw fail('index_unavailable', 'the disconnected lanes could not be synced')
  }
  // Persist the links and children already known on this device before asking the index for remote ones.
  // If the network is down, the next sync still has the local removal to send.
  const detachKnown = async () => {
    const held = w._heldLaneRooms?.(room) || []
    const children = new Set([...held, ...(w.backup?.rooms || []).filter(r => r.kind === 'lane' && r.shared === room).map(r => r.room)])
    const links = (w.account?.links || []).filter(l => l.a === room || l.b === room)
    for (const link of links) w.account._dropLink(link.a, link.b)
    for (const child of children) w.backup?._detachLane(child, room)
    if (held.length) { await w._detachHeldLanes(room); current(w, session, state) }
    return !!(links.length || children.size)
  }
  await detachKnown()
  current(w, session, state)
  if (w.account?.enabled) {
    await sync()
    if (await detachKnown()) await sync()
  }
}

// THE HANDED ACCOUNT KEY (docs/cloud-device.md § 6.1, docs/personal-agent.md § 9): the cloud device keeps an account's record under a
// key only the account's devices can make — HKDF of the account's master secret — and holds it in memory only. Every device of the
// account (and a restore by recovery code) makes the same key; nothing new is stored or synced.
export { CD_KEY_SALT, CD_KEY_INFO, deviceAccountKey } from './cloudDeviceKey.js' // one definition with the app (compass.js)
import { deviceAccountKey } from './cloudDeviceKey.js'
const b64 = (u8) => { let s = ''; for (const c of u8) s += String.fromCharCode(c); return btoa(s) }

/** Requests use the attested, encrypted cloud-device channel. */
export class CloudDevice {
  constructor(wb) { this._wb = wb }
  async _ask(t, body = {}, again = false) {
    const w = this._wb, auth = w._auth('the cloud device belongs to an account')
    const session = w._session, state = w.backup._s
    const opts = typeof w._cloudDeviceOpts === 'function' ? await w._cloudDeviceOpts() : undefined // devRoot: the dev server's device, under its root
    if (typeof (w._client && w._client.cloudDevice) !== 'function') throw fail('not_available', 'this client has no cloud device') // a builder's own client, a test's: no device here (isKeptSpace reads that as not kept)
    const consent = w.builds && typeof w.builds._deviceConsent === 'function' ? w.builds._deviceConsent() : null // builds: 'mine' — the person's own setting decides about a new version
    if (consent && !w.builds._known()) { await w.builds.sync().catch(() => {}); current(w, session, state) } // unread: only the versions this app names
    const passFor = typeof w._cloudDevicePass === 'function' ? { passFor: async (kind, tok, o) => (await import('./roomPass.js')).cloudDevicePassFrom((name) => w._cloudDevicePass(name), kind, tok, o) } : null // this device's room pass rides the request (a vault makes it: vault-core.js)
    const r = await w._client.cloudDevice({ t, ...body }, auth.idToken, consent || passFor ? { ...opts, ...(consent ? { consent } : {}), ...passFor } : opts)
    current(w, session, state)
    // a device that restarted without this account's key: hand it, and ask again (the app's cloudDeviceKeep.js)
    if (!again && r && r.error === 'key_waiting' && t !== 'acctkey' && !w.vault && state && state.master) { await this.handKey(); return this._ask(t, body, true) }
    if (!r || r.status !== 200 || r.ok === false) throw fail((r && r.error) || 'offline', (r && (r.message || r.reason)) || 'the cloud device did not answer', r && r.status, r && r.image)
    return r
  }
  async status() {
    const w = this._wb
    if (w.vault) return w.vault._c.account('cloudDevice', 'status')
    const h = await this._ask('hello')
    return { email: h.email || null, registered: !!h.registered, rooms: Array.isArray(h.rooms) ? h.rooms : [], builds: h.builds || null }
  }
  async enroll({ getCode } = {}) {
    const w = this._wb
    if (w.vault) return w.vault._c.account('cloudDevice', 'enroll')
    if (typeof getCode !== 'function') throw fail('no_screen', 'cloud-device sign-in needs an emailed code')
    const session = w._session, state = w.backup._s
    await this._ask('enrol')
    const code = await getCode(); current(w, session, state)
    await this._ask('code', { code: String(code || '').trim() })
    return this.status()
  }
  async register({ getCode } = {}) {
    const w = this._wb
    if (w.vault) return w.vault._c.account('cloudDevice', 'register')
    if (!w.backup._v2 || w.backup.service !== 'account') throw fail('not_on_service', 'register the cloud device from an account on the account service')
    const session = w._session, state = w.backup._s
    const { spk } = await this._ask('devkey'); current(w, session, state)
    const registration = await w.backup._v2.enrolCloudDevice(w.backup, { spk, getCode })
    current(w, session, state)
    await this._ask('devready', { base: registration.base })
    return this.status()
  }
  /** Hand the cloud device this account's key, and a copy to each KEEPER (cloud-device/keeper.mjs) with the device images this app
   *  accepts — so the device opens the account's record, and gets the key back from a keeper after a restart — and the person's setting for new
   *  versions, which the keeper follows. A device that takes no key stops nothing at the keepers; its refusal is thrown after.
   *  A KEEPER THAT TAKES NO COPY STOPS NOTHING EITHER (the app's cloudDeviceKeep.js handAccountKey; sync sweep 2026-12-26): the device
   *  has its key and works — the result says so (`keeperError`), and the copy is left again when the setting next moves or at the next
   *  handKey().
   *  → { kid, keepers: number deposited, keeperError?: the first keeper's refusal } */
  async handKey() {
    const w = this._wb
    if (w.vault) throw fail('vault_unsupported', 'a vault does not hand the cloud device its key yet')
    const session = w._session, state = w.backup._s
    const key = await deviceAccountKey(state && state.master)
    const opts = typeof w._cloudDeviceOpts === 'function' ? await w._cloudDeviceOpts() : undefined
    if (w.builds && w.builds.mode === 'mine' && !w.builds._known()) { await w.builds.sync().catch(() => {}); current(w, session, state) } // the account's own setting and list, not a page's empty ones
    const policy = w.builds && typeof w.builds._devicePolicy === 'function' ? w.builds._devicePolicy() : { accepted: [], auto: null }
    const accepted = await (await import('./deviceImage.js')).keeperList([...((opts && opts.pins) || (await import('./cloudDevicePins.js')).CLOUD_DEVICE_PCR0), ...policy.accepted])
    let kid = '', refused = null
    try { kid = (await this._ask('acctkey', { key: b64(key) })).kid } catch (e) { if (e && e.code === 'account_changed') { key.fill(0); throw e } refused = e }
    current(w, session, state)
    let n = 0, keeperError = null
    try {
      let keepers = []
      try { keepers = typeof w._keeperOpts === 'function' ? await w._keeperOpts() : [] } catch (e) { keeperError = e } // their list could not be read: no copy left, said below
      current(w, session, state)
      for (const k of keepers) {
        try { await depositWithKeeper(w, k, { key, accepted, auto: policy.auto }); n++ } catch (e) { keeperError = keeperError || e }
        current(w, session, state)
      }
    } finally { key.fill(0) }
    if (!keeperError) this._left = JSON.stringify(policy)
    if (refused) throw refused
    return { kid, keepers: n, ...(keeperError ? { keeperError: keeperError.code || 'keeper_offline' } : {}) }
  }
  /** INTERNAL — the person's setting or accepted versions moved since this page left them with the keepers: leave them again. */
  async _policyMoved(chosen = false) {
    const w = this._wb
    if ((this._left === undefined && !chosen) || w.vault || !(w.backup && w.backup._s && w.backup._s.master) || this._left === JSON.stringify(w.builds._devicePolicy())) return
    await this.handKey()
  }
  /** INTERNAL — every keeper drops this account's copies of the key (the cloud device signed out, or the account deleted). */
  async _forgetAtKeepers() {
    const w = this._wb, keepers = typeof w._keeperOpts === 'function' ? await w._keeperOpts() : []
    let err = null
    for (const k of keepers) { try { await askKeeper(w, k, 'forget', {}) } catch (e) { err = err || e } }
    if (err) throw err
    return { keepers: keepers.length }
  }
  async setBuilds(state) {
    const w = this._wb
    if (w.vault) return w.vault._c.account('cloudDevice', 'setBuilds', state)
    return this._ask('builds', { state })
  }
  async forget() {
    const w = this._wb
    if (w.vault) return w.vault._c.account('cloudDevice', 'forget')
    const session = w._session, state = w.backup._s
    const h = await this.status().catch((e) => { if (e && e.code === 'new_build') return { rooms: [] }; throw e }) // a version they have not accepted: signed out all the same (the account's own marks name the Spaces)
    current(w, session, state)
    let cleanupError
    const links = await keptAgentSpaceIds(w)
    let marked = []
    if (w.account?.enabled && typeof w.account._read === 'function') {
      const loc = await w.account._where()
      const entry = await w.account._read(loc, 'xindex', loc.app)
      current(w, session, state)
      if (!entry.ok) throw fail('index_unavailable', 'the account’s always-on marks could not be read')
      marked = Object.entries(entry.doc?.rooms || {}).filter(([, r]) => r?.alwaysOn).map(([id]) => id)
    }
    const rooms = [...new Set([...h.rooms.map((r) => r.room), ...links])]
    current(w, session, state)
    for (const room of rooms) {
      const r = { room }
      let sp
      try {
        if (w._agentRoom) sp = w._agentRoom(r.room)
        else { const rec = w.backup.rooms.find((x) => x.room === r.room); if (!rec) throw fail('not_in_account', 'restore the kept Space to finish unlinking it'); sp = await w.openSpace(rec.link, { live: false }) }
        await disconnectKeptSpace(sp)
      } catch (e) { cleanupError = cleanupError || e }
      finally { if (sp) sp.close() }
      current(w, session, state)
    }
    try { await this._ask('forget').catch((e) => { if (e.code !== 'new_build') throw e; return this._ask('forget', { locked: true }) }) } catch (e) { if (e.code !== 'not_enrolled') { await this._forgetAtKeepers().catch(() => {}); throw e } }
    current(w, session, state)
    try { await this._forgetAtKeepers() } catch (e) { cleanupError = cleanupError || e } // the keepers' copies go too (keeper.mjs forget)
    current(w, session, state)
    for (const room of new Set([...rooms, ...marked])) { current(w, session, state); await markKept(w, room, false) }
    if (cleanupError) throw cleanupError
    return { forgotten: true }
  }
}

/** The app's per-room always-on mark, over a versioned read; links to a stopped kept assistant are tombstoned. */
async function markKept(w, room, on) {
  const a = w.account
  if (!a || !a.enabled) return
  const s = w.backup._s, session = w._session
  if (!on) for (const l of a.links) if (l.a === room || l.b === room) a._dropLink(l.a, l.b)
  const synced = await a.sync(); current(w, session, s)
  if (!synced || !synced.ok) throw fail('index_unavailable', 'the device changed, but its account mark could not sync; check its status')
  for (let i = 0; i < 5; i++) {
    const loc = await a._where(), got = await a._read(loc, 'xindex', loc.app); current(w, session, s)
    if (!got.ok) throw fail('index_unavailable', 'the account mark could not be read')
    const doc = got.doc || {}, entry = (doc.rooms || {})[room]
    if (!entry) throw fail('not_in_account', 'the cloud device changed, but this Space is absent from the account index')
    const at = Math.max(Date.now(), (Number(entry.alwaysOnAt) || 0) + 1)
    const next = { ...doc, rooms: { ...(doc.rooms || {}), [room]: { ...entry, alwaysOn: !!on, alwaysOnAt: at } } }
    const r = await a._client().state(loc.room, loc.mk, 'xindex', await sealDoc(loc.app, next), 'always on', 'device', got.v)
    current(w, session, s)
    if (r && r.status === 409) continue
    if (!r || r.status !== 200) throw fail('save_failed', 'the cloud-device account mark could not be saved')
    if (typeof a._noteKeptMarks === 'function') a._noteKeptMarks(next) // account.rooms shows the mark at once, not at the next sync
    return
  }
  throw fail('version_conflict', 'the account kept changing; check the cloud-device status and retry')
}

export class SpaceAlwaysOn {
  constructor(space) { this._sp = space }
  _client() { const w = this._sp._wb; if (!w) throw fail('no_client', 'open this Space through a Witbitz client'); return w }
  async status() {
    const w = this._client(), s = this._sp
    if (w.vault) return w.vault._c.roomAccount(s.room, 'alwaysOn', 'status')
    const h = await w.cloudDevice.status(), entry = h.rooms.find((r) => r.room === s.room)
    // `marked`: the account's saved mark, beside what the device holds — on: false with marked: true is a Space the device let go
    // while the account still keeps it (the guard still refuses private assistants for it); disable() takes the mark off. Unknown
    // (no account index, or it could not be read) → left out (side sweep: sdk-always-on-status-omits-saved-choice)
    let marked; if (w.account?.enabled && typeof w.account._read === 'function') { try { marked = await accountMark(w, s.room) } catch (e) { if (e && e.code === 'account_changed') throw e } }
    return { on: !!entry, registered: h.registered, ...(entry && entry.waiting ? { waiting: entry.waiting } : {}), ...(typeof marked === 'boolean' ? { marked } : {}) }
  }
  async enable({ disconnectLanes = false } = {}) {
    const w = this._client(), s = this._sp
    if (w.vault) return w.vault._c.roomAccount(s.room, 'alwaysOn', 'enable', { disconnectLanes: !!disconnectLanes })
    if (s._sharedRoom || String(s.room).startsWith('tmp-')) throw fail('not_supported', 'private lanes and temporary Spaces cannot be kept always on')
    if (!w.account.enabled) throw fail('not_enabled', 'enable the account backup before keeping a Space always on')
    const session = w._session, state = w.backup._s
    const synced = await w.account.sync()
    current(w, session, state)
    if (!synced?.ok) throw fail('index_unavailable', 'the account’s linked rooms could not be checked')
    const cfg = await s._gateConfig({ fresh: true })
    current(w, session, state)
    const linked = w.account.links?.some((l) => l.a === s.room || l.b === s.room)
    const children = new Set((w.backup.rooms || []).filter((r) => r.kind === 'lane' && r.shared === s.room).map((r) => r.room))
    for (const room of w._heldLaneRooms?.(s.room) || []) children.add(room)
    if (linked || children.size || cfg.lanes === true || s.lanes) {
      if (!disconnectLanes) throw fail('lanes_enabled', 'turn private assistants off, or pass disconnectLanes: true')
      await s.configure({ lanes: false })
      current(w, session, state)
      await disconnectRoomLanes(w, s.room)
      current(w, session, state)
    }
    if (!s.shareLink) throw fail('no_link', 'this device does not hold the Space’s current link')
    if (w.builds && w.builds.mode === 'mine') {
      await w.builds.sync()
      current(w, session, state)
      await w.cloudDevice.setBuilds(w.builds.state)
      current(w, session, state)
    }
    await w.cloudDevice._ask('room', { link: s.shareLink })
    current(w, session, state)
    await markKept(w, s.room, true)
    return { on: true }
  }
  async disable() {
    const w = this._client(), s = this._sp
    if (w.vault) return w.vault._c.roomAccount(s.room, 'alwaysOn', 'disable')
    const session = w._session, state = w.backup._s
    let cleanupError
    try { await disconnectKeptSpace(s) } catch (e) { cleanupError = e }
    current(w, session, state)
    try { await w.cloudDevice._ask('unroom', { room: s.room }) } catch (e) { if (e.code !== 'not_enrolled') throw e }
    current(w, session, state)
    await markKept(w, s.room, false)
    if (cleanupError) throw cleanupError
    return { on: false }
  }
  async run(text) {
    const w = this._client(), s = this._sp
    if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw fail('invalid_argument', 'run needs 1–8000 characters')
    if (w.vault) return w.vault._c.roomAccount(s.room, 'alwaysOn', 'run', text)
    const r = await w.cloudDevice._ask('run', { room: s.room, text })
    return { started: r.started === true }
  }
}

// ONE KEEPER: attest (the standing Sentinel as this client checks it; else its image on this app's list for that keeper, role "keeper"),
// then the request sealed to its attested key with this person's own sign-in inside — the keeper acts for the account that sign-in names.
async function sealForKeeper(w, k, body) {
  const auth = w._auth('the cloud device belongs to an account')
  const { sealTo } = await import('./sealShare.js')
  if (k.kind === 'sentinel') { // THE STANDING SENTINEL AS A KEEPER (keeper.go): checked as this client checks it for connections
    const { attestStandingSentinel } = await import('./connections.js')
    let att
    const { issOf } = await import('./keeperIss.js') // keeperApp.js's twin: the issuer's hint, sealed beside the sign-in
    const iss = issOf(auth.idToken)
    try { att = await attestStandingSentinel({ post: (b) => w._client.keeper({ t: 'attest', nonce: b.sentinel.nonce, ...(iss ? { iss } : {}) }), pins: w._sentinel.pins, verify: w._sentinel.verify, follow: w._sentinel.follow }) }
    catch (e) { throw fail((e && e.code) || 'attestation', `the keeper ${k.id}: ${(e && e.message) || e}`) }
    return sealTo(att.key, att.nonce, { idToken: auth.idToken, ...(att.hint ? { hint: att.hint } : {}), ...body })
  }
  const nonce = crypto.getRandomValues(new Uint8Array(32))
  const a = await w._client.keeper({ t: 'attest', nonce: b64(nonce) })
  if (!a || a.ok === false || typeof a.doc !== 'string') throw fail((a && a.error) || 'keeper_offline', `the keeper ${k.id} did not show what it runs`)
  let doc
  try { doc = await k.verify(ub64(a.doc), { nonce, expectedPCRs: { 0: [...k.pins] }, maxAgeMs: 5 * 60_000 }) } catch (e) { throw fail('attestation', `the keeper ${k.id} is not running an image this app accepts (${(e && e.message) || e})`) }
  let said = null; try { said = JSON.parse(new TextDecoder().decode(doc.userData || new Uint8Array(0))) } catch { said = null }
  if (!said || said.role !== 'keeper' || !doc.publicKey) throw fail('attestation', `the attestation of ${k.id} does not name a keeper`)
  const pub = await crypto.subtle.importKey('spki', doc.publicKey, { name: 'ECDH', namedCurve: 'P-384' }, false, [])
  return sealTo(pub, nonce, { idToken: auth.idToken, ...body })
}
async function askKeeper(w, k, t, body) {
  const r = await w._client.keeper({ t, sealed: await sealForKeeper(w, k, body) })
  if (!r || r.ok === false) throw fail((r && r.error) || 'keeper_offline', (r && (r.message || r.reason)) || `the keeper ${k.id} did not answer`)
  return r
}
const depositWithKeeper = (w, k, { key, accepted, auto }) => askKeeper(w, k, 'deposit', { key: b64(key), accepted: [...accepted], ...(auto ? { auto } : {}) })
