import { spacesUsingConnection } from './connOtherWays.js'
import { sameMailbox } from './mailKind.js' // the mailbox a Google sign-in must match
// vault-core.js — the key-holding core of a BUILDER-HOSTED VAULT (docs/sdk-vault-mode.md).
//
// A builder serves two origins: this vault (e.g. https://vault.acme.com) and their own app page (https://app.acme.com),
// which the vault frames. The room keys live ONLY here — in the l1 worker this module starts, the same worker the Spaces
// app keeps its keys in. The framed page uses the SDK (`Witbitz.inVault`), which sends each room operation up the
// `wbvault` channel; this module checks it, runs it in the worker and sends the answer back. A key never goes down.
//
// What is the builder's: the SCREENS (sign-in, share, "didn't load" — `screens`, see vault-screens.js for the defaults)
// and the page. What is ours: everything that touches a key, here and in l1-worker.js. Upgrading = replacing these files.
//
//   import { startVault } from './vault-core.js'
//   import { defaultScreens } from './vault-screens.js'
//   startVault({ page: 'https://app.acme.com/chat', tenant: 't_…', screens: defaultScreens({ brand: 'Acme' }) })
//
// The page may ask for ONLY: the room operations in PAGE_OPS on a room this vault holds, create, rooms, share, signIn,
// signOut, whoami, forget, stream, opened, changes, runresult, and the account calls in ACCOUNT_CALLS / ROOM_ACCOUNT_CALLS. Everything else the worker can do (remember a key, export, the index, protection) is the
// vault's own and is not reachable from the page.
import { preferredAssociation } from './laneAssociation.js'
import { embeddedInvite, roomInviteFlags } from './roomEmbed.js'
import { routingIndex } from './opRouting.js'
import { memberHash } from './rosterHash.js'
import { Witbitz, Space, Lane } from './witbitz-sdk.js'
import { LaneA2A, assertAgentTarget } from './sdkA2A.js'
import { openGrant, relink, changeMembers, rotateKey, changeable, planMembers, sessionRole } from './sdkRekey.js' // a Space's members changed in place (https://witbitz.chat/docs/sdk-people.md#members)
import { setPendingKeyStore } from './connections.js' // the SDK's pending-key store (N#7): this vault's
import { adoptPendingKeys } from './connPending.js'
import { idb } from './idb.js'
import { unprotectIdb } from './idbSeal.js'
import { assertNotKept, isKeptSpace, disconnectRoomLanes } from './sdkCloudDevice.js'
import { blockTokens, BLOCKS_SW_KEY } from './blocksPush.js'
import { mirrorLockedRooms, CHAT_LOCKED_SW_KEY } from './chatLockSw.js'
import { liveLocks } from './chatLock.js'
import { openItem, cardUrlOf, mcpUrlOf, laneInboxPub } from './a2aCore.js'
import { judgeMove, checkNewRoomGov } from './emailFork.js'
import { ROSTER_DOC, selfRow, ensureSelf, unseenIn, entriesMissing, announcedIn } from './roomRoster.js'
import { signedInRoomTags } from './roomRoles.js'
import { findEmptySpaces, removeEmptySpaces, ownAdmissionEntries, validSelection } from './emptySpaces.js'
import { readAllPages } from './ledgerView.js'
import { commit as keyCommit } from './e2ee.js'
import { createEnclaveHandoff, enclaveReady, reattestOnce, saysConfidential } from './vaultEnclaveHandoff.js' // what the worker is told of the confidential tier — the same rules as our hosted vault's (C2)
import { dropFor, receiptFor } from './usageReceipts.js'
import { makeVerifiedWorker } from './vcWorker.js' // the key worker from its PINNED source, never a file fetched by URL
import { createWorkerHost, workerStreams } from './vaultWorkerHost.js' // the key worker's host: load, heartbeat, restart, replay (shared with our hosted vault)
import { siriPubFor } from './siriPq.js' // what a Siri record sends for an inbox key (its post-quantum half once confirmed)
import { checkConnectionCapacity } from './keptMerge.js' // the app's 64 connections (sync sweep 2026-12-19 P8)
import { keepPass, viewOfKeep, tabStores, pqConfirmKeep, supersedeKeep, peerRestoreKeep, forgetUnreadableBaselines, KEEP_SUPERSEDED } from './vaultKeep.js' // connections, Siri and outside agents on every device of the account (sync sweep 2026-11-11 P7)
import { laneInherits, gatedStub } from './laneConfig.js' // the heartbeat that finds a worker iOS reclaimed (l1.js and the app's vault use it too)
import { sealedStorage } from './vaultSealedStore.js' // the vault's other secrets sealed on disk too (2026-11-24)
import { createAtRest, deviceWrapKey, holdsSealed } from './vaultAtRest.js' // the room list's keys and the backup state, sealed on disk (2026-11-13)
import { deviceStorageKey, deviceSpace, keyTrouble, KEY_PATIENCE_MS, patientKey } from './vaultDeviceKey.js' // the key worker's store sealed at rest too (11-21 sweep P8): our hosted vault's device key
import { pushAcctSecretOf } from './spaceClient.js' // the account's push tag secret (handDownPushAcct)
import { OPENED_AT_EVERY_MS } from './sdkBackup.js' // a held room's open moves its time at most once an hour, as outside a vault
import { accountService, restoreBridge, restoreSignInProof, freshSignInChoose, idbKeyStore } from './sdkBackupV2.js' // NEW accounts on the Witbitz account service (account v2; the owner, 2026-11-16: "Yes. Do the sdk.")
import { roomRegion } from './regions.js' // a lane's region is its Space's
import { answerAccountRoomAsk, isAccountRoomAsk, makeRoomPassHolder, roomPassSwitchOn, isRoomPassAsk, isSigninRenewAsk } from './roomPass.js' // the room pass of an account on the account service (docs/device-gate-design.md)

export const VAULT_PROTOCOL = 1
// The room operations a page may run, on a room this vault holds. Left out on purpose: purge/carry (destructive or
// cross-room), subscribe/unsubscribe (push belongs to the vault), and the intake ops (the account's). Sealed exports and supported chat imports are allowed.
// (no 'safeCopy': a safe copy is made only where the sign-in and the key are — space.safeMedia.make is refused in a vault, and
// nothing in vault mode posts one; sync sweep backlog P7)
export function roleSummary(emails, tags, roleUsers) {
  const labels = [...emails]
  let unknown = 0
  for (const tag of tags || []) {
    if (Object.hasOwn(roleUsers, tag)) labels.push('@' + roleUsers[tag])
    else unknown++
  }
  if (unknown) labels.push(unknown + (unknown === 1 ? ' unidentified member' : ' unidentified members'))
  return labels.join(', ') || 'none'
}

export const PAGE_OPS = new Set(['poll', 'pollSealed', 'turn', 'state', 'data', 'title', 'decide', 'pending', 'mirror', 'toolResult', 'getConfig', 'setConfig', 'blob', 'react', 'edit', 'retract', 'mark', 'sealed', 'exportSealed', 'stop', 'toolRules', 'importChat', 'importWhatsApp', 'read'])
const KEYS = { rooms: 'wbvault:rooms', session: 'wbvault:session', siri: 'wbvault:siri', a2a: 'wbvault:a2a', invite: 'wbvault:invite', connections: 'wbvault:connections', backup: 'wbvault:backup', keep: 'wbvault:keep', connPending: 'wbvault:connPending', connGone: 'wbvault:connGone', pendingForget: 'wbvault:pendingForget', pendingGrants: 'wbvault:pendingGrants' }
// THE ACCOUNT, through the vault's session (docs/sdk-vault-mode.md § The account). The page asks; the vault runs it on its
// own SDK client, which holds the sign-in. What stays here: the session, the Siri inbox's private keys, each connection's
// callKey (a grant is made by id). `confirm`: the person says yes in the vault's own pixels first — it acts in their name.
export const ACCOUNT_CALLS = {
  cloudDevice: { status: {}, enroll: { confirm: true }, register: { confirm: true }, setBuilds: { confirm: true }, forget: { confirm: true } },
  connections: { catalog: {}, spacesUsing: {}, attach: {}, list: {}, detach: { confirm: true }, startConnect: {}, finishConnect: {}, startMcp: {}, attachMcp: {}, finishMcp: {}, mcpTools: {} }, // MCP servers (2026-10-23): the callKey stays here, as attach's
  usernames: { claim: { confirm: true }, release: { confirm: true }, mine: {}, resolve: {}, addAsUsername: { confirm: true } }, // addAsUsername: "Add me to Spaces as @username" (docs/spaces-usernames.md § 13)
  siri: { status: {}, sync: {}, rotateKey: { confirm: true }, revoke: { confirm: true }, shortcut: {}, showKey: {} },
  a2a: { status: {}, revoke: { confirm: true }, stopJobAgent: { confirm: true } },
  // the account BACKUP and the account INDEX across devices: the vault's own, over the Spaces it holds. The recovery code
  // is shown and typed ONLY in the vault's screens (screens.recoveryCode / screens.restore) — a page that saw it would hold
  // the way back to every key.
  // signOutOthers / newRecoveryCode / deleteAccount: an account on the Witbitz account service (sdkBackupV2.js) — the vault's
  // screens ask for the emailed code (screens.emailCode) and show a new code (screens.recoveryCode)
  backup: { enable: {}, restore: {}, protectRecoveryEmail: {}, exportArchive: { confirm: true }, migrate: { confirm: true }, manageSecurityKeys: {}, save: {}, upgrade: {}, remove: { confirm: true }, signOutOthers: { confirm: true }, newRecoveryCode: { confirm: true }, deleteAccount: { confirm: true }, beginEmailMove: { confirm: true }, pendingEmailMove: {}, finishEmailMove: { confirm: true }, cancelPendingEmailMove: { confirm: true }, emailMove: {}, requestMoveTime: { confirm: true }, cancelEmailMove: { confirm: true } },
  // (SERVICE_CALLS, below: the three that need an account on the service — checked before their confirm)
  account: { repairNames: {}, previewEmptySpaces: {}, removeEmptySpaces: {}, listDevices: {}, signOutDevice: {}, sync: {}, start: {}, stop: {}, archive: {}, pin: {}, rename: {}, forget: { confirm: true }, signOut: { confirm: true }, noteLink: {}, dropLink: {}, section: {}, usage: {} }, // section: wb.account.contacts / .name / .roomDefaults (sdkAccountSections.js — the person's own data, no key; plan phase 5) // usage: what the account used, from its receipts (2026-10-23) // noteLink/dropLink: lane.link() across devices (sync sweep, 10-17 #6)
  erasure: { file: {}, status: {} },
  invite: { collect: {} }, // the invitations delivered to this account: the vault asks before joining, the page gets rooms only (inviteCollect)
}
/** The backup calls that need an account on the Witbitz account service (sync sweep 11-16 #15). */
const SERVICE_CALLS = new Set(['manageSecurityKeys', 'signOutOthers', 'newRecoveryCode', 'emailMove', 'requestMoveTime', 'cancelEmailMove'])
export const ROOM_ACCOUNT_CALLS = {
  roster: { list: {}, admission: {}, isOwner: {}, isAdmin: {}, sessionRole: {}, directPeer: {} }, // directPeer: sync sweep 12-04 O26 (a two-tag chat's peer needs the vault's sign-in)
  portable: { export: { confirm: true } },
  privateRoom: { link: { confirm: true }, unlink: { confirm: true } },
  keptAgent: { link: { confirm: true }, unlink: { confirm: true } },
  alwaysOn: { status: {}, enable: { confirm: true }, disable: { confirm: true }, run: {}, assertNotKept: {} },
  invitations: { resend: { confirm: true } },
  schedules: { list: {}, add: {}, remove: {}, pause: {} },
  connections: { grants: {}, grant: { confirm: true }, revoke: {} },
  siri: { enable: {}, disable: {}, collect: {} },
  // a private lane's door for outside agents: `pull` opens the waiting messages here (the inbox key stays), the page posts
  // each into the lane, then `ack`s it — as outside a vault
  a2a: { view: {}, enable: {}, addPeer: { confirm: true }, setReply: {}, removePeer: {}, disable: {}, pull: {}, ack: {}, reply: {}, sharedDrafts: {}, reviewDraft: {} },
}
const ASK_MS = 60_000 // the page's answer to a question the vault asks it (a Siri drop handed to its deliver)
// the calls that may outlast the page's wait (sdkVault.js PERSON_MS): the vault tells the page every ALIVE_MS that they are still running
const ALIVE_MS = 60_000
const keepsAlive = (d) => d.op === 'account' && Array.isArray(d.args) && d.args[0] === 'account' && d.args[1] === 'removeEmptySpaces'
export function publicVaultRooms(rooms, currentRoom) {
  return rooms.filter(currentRoom).map(({ room, title, at, lane, detachedLane, enc, link }) => ({
    room, title: title || '', at,
    ...(lane ? { lane } : {}),
    ...(detachedLane ? { detachedLane: true } : {}),
    ...(enc ? { tier: 'enclave' } : {}),
    ...(roomInviteFlags(link).lanes ? { lanes: true } : {}),
    ...(roomInviteFlags(link).gated ? { gated: true } : {}), // the link's gate mark, as a direct handle keeps it — without it a reopened handle read an incomplete config as open admission (sync sweep 2026-12-04 O24)
  })).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
}

// What a page may put in a NEW Space's config — the fields the SDK's createSpace writes (roomConfig + the email gate).
// Anything else (a key model, a confidential tier, a direct chat) is refused HERE: the SDK's own refusals run in the
// page, and a hostile page skips them (security review, 2026-10-15).
export const CREATE_FIELDS = new Set(['agentName', 'persona', 'tools', 'skills', 'immediateTools', 'clientTools', 'agentReplies', 'model', 'admission', 'allow', 'advertise', 'admins', 'owners', 'platformTools', 'framing', 'dataWrites', 'dataSchema', 'region', 'direct', 'usernames', 'safeMedia', 'linkCheck', 'lanes', 'lane', 'inference']) // linkCheck: the assistant's own links are checked (agent/fetchGate.mjs) — it only tightens; lane: a private lane says so (laneConfig.js) — it only takes things away (no schedules, no always on); inference: 'zdr' — a confidential room that also takes zero-retention models (createSpace)
const CREATE_LIMIT = { n: 20, ms: 10 * 60_000 } // new Spaces per window, per vault page
const SPEECH_LIMIT = { n: 30, ms: 10 * 60_000 } // speech keys (dictation, reading aloud) per window, per vault page
const REFRESH_BEFORE_MS = 10 * 60_000 // renew the sign-in this long before it expires
const WIPE_PUSH_MS = 10_000 // a sign-out takes this device off its Spaces' notification lists for at most this long — then it goes on

const read = (st, k, d) => { try { const v = st.getItem(k); return v ? JSON.parse(v) : d } catch { return d } }
const write = (st, k, v) => { try { if (v == null) st.removeItem(k); else st.setItem(k, JSON.stringify(v)) } catch { /* a full or blocked store: the vault still works this session */ } }

/** What an invite link carries: `…/space?room=<id>#mk=<key>` → { room, mk }; a SPLIT room's `#us=<half>&spc=<commit>`
 *  → { room, userShare, commit, split: true } (the other half is the builder's app-half function's); else null. */
export function linkParts(href) {
  try {
    const u = new URL(href)
    const room = u.searchParams.get('room') || ''
    // only the part before the first `?`: a legacy signed-member link appends `?gk=…&gt=…&sk=…` (spaceConfig.js parseConfiguredLink),
    // and its identity became part of the room key (sync sweep 2026-12-04 O25)
    const raw = u.hash.replace(/^#/, ''), q = raw.indexOf('?')
    const frag = new URLSearchParams(q >= 0 ? raw.slice(0, q) : raw)
    const mk = frag.get('mk') || '', us = frag.get('us') || ''
    if (room && mk) return { room, mk }
    if (room && us) return { room, userShare: us, commit: frag.get('spc') || '', split: true }
    return null
  } catch { return null }
}
/** A room's config as the page may see it: each connection without its callKey (the key that lets the room spend it),
 *  a funding grant without its secrets. Everything else — the assistant, the gate, the store — the page shows. */
/** A refusal the vault's own SDK made, as the PAGE must read it: in a vault the call that signs in is wb.vault.signIn — wb.signIn
 *  is refused there (sync sweep 11-14 P7: space.connections / siri through the vault said "wb.signIn"). Same error, same code. */
export function vaultSignInWords(e) {
  if (e && e.code === 'sign_in_required' && typeof e.message === 'string' && /\bwb\.signIn\b/.test(e.message)) {
    try { e.message = e.message.replace(/\bwb\.signIn\b/g, 'wb.vault.signIn') } catch { /* a frozen message: as it was */ }
  }
  return e
}

/** A JOB AGENT'S TRIGGER for a key adopted after a lost reply (side sweep: sdk-recovered-job-connection-loses-trigger-settings): the
 *  Sentinel's listing names a one-path trigger under `rules` and holds no job settings — those were kept with the pending key, as the
 *  direct SDK's `connections.recover` reads them. A row that already carries `webhook` is taken as it is. */
export function adoptedHook(row, k) {
  if (row && typeof row.webhook === 'string') return { webhook: row.webhook, ...(row.webhook && row.job && typeof row.job === 'object' ? { job: row.job } : {}) }
  const path = row && row.sign && Array.isArray(row.rules?.paths) && row.rules.paths.length === 1 ? row.rules.paths[0] : ''
  return path ? { webhook: path, ...(k && k.job && typeof k.job === 'object' ? { job: k.job } : {}) } : {}
}

export function configForPage(cfg) {
  if (!cfg || typeof cfg !== 'object') return cfg
  const out = { ...cfg }
  if (Array.isArray(out.keyChain)) out.keyChain = out.keyChain.map((_, epoch) => ({ epoch }))
  if (Array.isArray(out.connections)) out.connections = out.connections.map((c) => { if (!c || typeof c !== 'object') return c; const { callKey: _k, ...rest } = c; return rest })
  if (out.funding && typeof out.funding === 'object') { const { grant: _g, grantToken: _t, key: _x, token: _y, ...rest } = out.funding; out.funding = rest }
  return out
}
const holdLink = (worker, p) => { if (!p) return; if (p.mk) worker.postMessage({ t: 'remember', room: p.room, mk: p.mk }); else if (p.split) worker.postMessage({ t: 'rememberSplit', room: p.room, userShare: p.userShare, commit: p.commit }) }

/**
 * Start the vault: frame the builder's page, start the key worker, answer the page.
 * @param {object} o
 * @param {string} o.page        the builder's page (full https URL); only its ORIGIN may talk to this vault
 * @param {string} [o.tenant]    the builder's tenant id (public) — the Spaces this vault creates are its tenant's
 * @param {string} [o.endpoint]  the Space API (default: Witbitz's)
 * @param {string} [o.loginBase] where the email sign-in endpoints live (default: Witbitz's)
 * @param {string} [o.app]       a short app tag sent with each request
 * @param {object} o.screens     the builder's screens: { signIn, share, failed?, ready? } (vault-screens.js)
 * @param {HTMLElement} [o.mount] where the page's frame goes (default: document.body)
 * @param {Storage} [o.storage]  where the room list and the session are kept (default: localStorage of THIS origin)
 * @param {Function} [o.makeWorker] () => Worker — tests inject; default: ./l1-worker.js as a module worker
 * @param {boolean} [o.lock]     offer the person the lock and storage protection (vaultCoreLock.js; the page: wb.vault.showLock())
 * @param {boolean} [o.push]     offer the person notifications (vaultCorePush.js; the page: wb.vault.showNotifications())
 * @param {string} [o.pushWorker] the service worker's path (default /push-sw.js, the kit's)
 * @param {string|false} [o.accountService] where NEW accounts are kept: the Witbitz account service (default
 *   https://api.witbitz.chat/v1, with a `tenant` — the vault's origin must be one of the tenant's proven origins); `false` keeps
 *   new accounts on the old backup store, as before this release. Without a tenant: the old store.
 */
export async function startVault(o = {}) {
  const pageUrl = new URL(String(o.page || ''))
  const pageOrigin = pageUrl.origin
  const recoveryNotice = () => ' To restore in this vault, enter the recovery code' + (sdk.backup.service === 'account' ? ' and verify the account email or Google sign-in' : sdk.backup.gated ? ' and enter the verification code sent to the backup email' : '') + '. Advanced Backup also requires the registered hardware key.'
  if (!/^https?:$/.test(pageUrl.protocol)) throw new Error('vault: `page` must be an http(s) URL')
  if (pageOrigin === location.origin) throw new Error('vault: the page must be on ANOTHER origin — that is the wall that keeps the keys out of it')
  if (globalThis.localStorage?.getItem('witbitz-builder-reset-pending')) {
    const { finishBuilderReset } = await import('./vaultCoreLock.js')
    if (!(await finishBuilderReset())) {
      const retry = document.createElement('button')
      retry.textContent = 'Close other vault tabs, then retry clearing this device'
      retry.onclick = () => location.reload()
      document.body.replaceChildren(retry)
      return
    }
  }
  const screens = o.screens || {}
  // A screen the builder's screens.js does not have falls back to OURS (sync sweep 10-15 #7): a kit upgraded from an older
  // release keeps the builder's screens.js (it is theirs) — and the backup and Siri-key screens came later. Brand: theirs if given.
  let _ours = null
  const screenFor = async (name) => {
    if (typeof screens[name] === 'function') return screens[name].bind(screens)
    try { _ours = _ours || (await import('./vault-screens.js')).defaultScreens({ brand: String(o.brand || (typeof document !== 'undefined' && document.title) || location.hostname || 'this app').slice(0, 60) }) } catch { _ours = {} } // an older kit's vault.js passes no brand: the vault page's own title, then its host (sync sweep, 10-16)
    return typeof _ours[name] === 'function' ? _ours[name].bind(_ours) : null
  }
  // ── THE LOCK, opt-in twice (vaultCoreLock.js; 2026-11-13): the builder starts the vault with `lock: true`, the person turns it
  //   on in the vault's sheet (wb.vault.showLock()). Without `lock: true` none of it is even loaded. With it, a locked launch waits
  //   HERE — before the vault reads its storage, starts its worker or frames the page — for the passkey.
  let frameEl = null, frameHidden = false
  const vlock = o.lock === true ? await (async () => {
    const lockUi = await screenFor('lockUi')
    return (await import('./vaultCoreLock.js')).createVaultLock({
      brand: String(o.brand || (typeof document !== 'undefined' && document.title) || location.hostname || 'this app').slice(0, 60),
      mountUi: () => { if (lockUi) lockUi() },
      hide: () => { frameHidden = true; if (frameEl) frameEl.style.display = 'none' },
      show: () => { frameHidden = false; if (frameEl) frameEl.style.display = 'block' },
      onState: (lock) => { if (frameEl) { emit({ ev: 'lock', lock }); queuePushPrivacy() } },
      confirm: (q) => (typeof screens.confirm === 'function' ? screens.confirm(q) : Promise.resolve(window.confirm(q.text ? q.title + '\n\n' + q.text : q.title))), // the warning goes with the question, never the title alone (side sweep 11-28)
      onUnprotected: () => workerAtRest(), // protection off: the worker's store goes back under the device key, never clear
      beforeProtect: async () => { if (workerDeviceKey) { await unprotectIdb(idb, workerDeviceKey); await wcall({ t: 'unprotect', key: workerDeviceKey }) } }, // remove the old device-key copies before resealing with the passkey
    })
  })() : null
  if (vlock) await vlock.boot()
  // EVERY SECRET ON DISK SEALED (vaultSealedStore.js; the owner, 2026-11-24, as our hosted vault): the session, the invite key, Siri,
  // outside agents, connections (and those being granted) and the merged view are kept in memory and sealed to disk under the at-rest key
  const learnedBlocksKey = 'wbvault:learnedBlockIdentities'
  const SEALED_KEYS = [learnedBlocksKey, KEYS.session, KEYS.siri, KEYS.a2a, KEYS.invite, KEYS.connections, KEYS.keep, KEYS.connPending, KEYS.connGone, KEYS.pendingForget, KEYS.pendingGrants]
  const wipeMarker = 'wbvault:signout-pending'
  let wipeRun = null, peerSignedOut = false
  // on a protected device (the lock, this origin's storage) the storage under it says which entries the device key would not open: they are
  // UNREADABLE, not absent — or the kept view turns them into removals on every device (sync sweep 2026-12-08/09 P8)
  const outerUnreadable = (!o.storage && vlock) ? await import('./protectedLocal.js').then((m) => m.protectedLocalUnreadable, () => null) : null // vaultCoreLock.js's specifier: the same module
  const st = sealedStorage(o.storage || localStorage, SEALED_KEYS, outerUnreadable ? { outerUnreadable } : undefined)
  // THE ROOM PASS (docs/device-gate-design.md; roomPass.js): an account on the Witbitz account service proves, on every verified-Space
  // request, that this device is still one of its active devices — a ten-minute pass from the service (this vault's device key, its
  // tenant's scope) and the session key's signature. Made HERE (the page never holds a key); the worker asks for it under the reserved
  // name '#room-pass', and this vault's own client carries it too. On only with the apps' switch (ROOM_PASS_APP, or `space:roompass=1`
  // in this vault's storage) and an account on the service; set below, once the account service is.
  let roomPass = null
  const roomPassClient = { fieldsFor: (b, o) => (roomPass ? roomPass.client.fieldsFor(b, o) : Promise.resolve({})), /* o: { ts } — the request's time (roomPass.js sign; sync sweep 11-16 #8) */ renew: (b) => (roomPass ? roomPass.client.renew(b) : Promise.resolve()) }
  // A SIGN-IN THAT NAMES NO APP (docs/device-gate-design.md § 12.1, `pass: app_unnamed` — a session token from before `asc`): the
  // session is renewed once, quietly (its /refresh names this vault's tenant), and the request sent again. One renewal at a time.
  // A request sent with the old sign-in and refused just AFTER a renewal finished is answered with that renewal, not another one
  // (a burst of refused requests renewed three times under load, 2026-11-28): the session it gave names the app already.
  let renewing = null, renewedAt = 0
  const RENEWED_FRESH_MS = 30000
  const renewSession = () => {
    if (!renewing && renewedAt && Date.now() - renewedAt < RENEWED_FRESH_MS && signedIn() && sdk.session) return Promise.resolve({ idToken: sdk.session.idToken, spk: sdk.session.sign.pub })
    if (!renewing) renewing = (async () => {
      try {
        if (!signedIn()) return null
        const renewed = await sdk.refreshSession()
        if (sdk._session !== renewed) return null
        renewedAt = Date.now()
        keepSession(); emit({ ev: 'session', keyId: sessionKeyId() }); scheduleRefresh()
        return { idToken: sdk.session.idToken, spk: sdk.session.sign.pub }
      } catch (err) {
        if (!signedIn() || ['revoked', 'signed_out', 'no_session'].includes(err?.code) || [401, 403].includes(err?.status)) return null
        return { retryable: true }
      }
    })().finally(() => { renewing = null })
    return renewing
  }
  const sdk = new Witbitz({ ...(o.appShare ? { appShare: new URL('/api/appshare', location.origin).href } : {}), ...(o.endpoint ? { endpoint: o.endpoint } : {}), ...(o.loginBase ? { loginBase: o.loginBase } : {}), ...(o.tenant ? { tenant: o.tenant } : {}), ...(o.enclaveClaim ? { enclaveClaim: o.enclaveClaim } : {}), ...(o.vaultApi ? { vaultApi: o.vaultApi } : {}), sentinel: { follow: 'ask', onNewBuild: async () => { await sdk.builds.sync(); return sdk.builds.automatic } }, deviceName: String(o.deviceName || ''), live: false, _roomPass: roomPassClient, _renewSignIn: () => renewSession() })
  // The worker gets the endpoint as an ABSOLUTE address. It runs from a pinned source held in memory (a blob:), where a
  // relative one ('/api/space', a vault that serves its own Space API) has no base to resolve against: every fetch threw
  // "Failed to parse URL" (CI 43560453677, after 580fdd9ca). Resolved here, against the vault's own page.
  const endpoint = (() => { try { return new URL(sdk._endpoint, location.href).href } catch { return sdk._endpoint } })()
  // ON DISK NO ROOM KEY IS CLEAR (vaultAtRest.js; the owner, 2026-11-13): the list keeps each link without its key and the key
  // sealed, under a non-extractable key of this vault's own (IndexedDB); the backup state is sealed whole. An older vault's clear
  // list is read as it is and written back sealed.
  // A KEY THAT COULD NOT BE READ (sync sweep 2026-11-15 #3): deviceWrapKey retried and threw — the person is asked, and the vault never
  // runs keyless over sealed data (it read the backup as off and a new master replaced it). "Not now" stops here; nothing is deleted.
  let wrapKey = null, patientUntil = 0
  for (;;) {
    try {
      wrapKey = await deviceWrapKey()
      // NO IndexedDB this launch (null) over storage that holds sealed data: the same as a read that failed — never keyless (sync sweep 11-18)
      if (!wrapKey && (holdsSealed(st, { rooms: KEYS.rooms, backup: KEYS.backup }) || st.holdsSealed())) throw Object.assign(new Error('this vault\'s saved data could not be opened (no IndexedDB here just now)'), { code: 'device_key_unreadable' })
      break
    } catch (e) {
      // storage that went away often comes back within seconds: asked again quietly first (vaultDeviceKey.js patientKey's rule), then the
      // person — told what the device said, and if the device is almost out of storage (the owner, 2026-12-26: "Do the same in all apps")
      if (!patientUntil) patientUntil = Date.now() + KEY_PATIENCE_MS // once per launch: after the person's "Try again", tried at once
      if (Date.now() < patientUntil) { await new Promise((r) => setTimeout(r, 2000)); continue }
      patientUntil = -1
      let space = null; try { space = await deviceSpace() } catch { space = null }
      const words = keyTrouble(e && e.message, space, { who: 'The vault' }).message
      const again = await (typeof screens.confirm === 'function' ? screens.confirm({ title: 'Couldn\u2019t open this vault\u2019s saved data', text: words, ok: 'Try again', cancel: 'Not now' }) : Promise.resolve(window.confirm('Couldn\u2019t open this vault\u2019s saved data. ' + words + ' Try again?'))).catch(() => false)
      if (!again) throw e
    }
  }
  await st.open(wrapKey) // the sealed secrets, opened into memory (and an older clear copy sealed) before anything reads one
  // ⛔ A STORE THIS VAULT CANNOT OPEN IS NOT AN EMPTY ONE (sync sweep 2026-12-08 #4): sealedStorage reads an entry no key here opens
  //   as absent, and the kept view (`prev`, "what this device holds") then saw every connection, Siri Space and outside agent in it
  //   as REMOVED HERE — and the next pass removed them on every device. While one of the three is unreadable the kept views are
  //   forgotten, so a pass infers no removal from absence: it merges with the account (which still holds those records) and puts
  //   them back. Asked before anything is written over the unreadable entry (a write moves it aside, and it would no longer show).
  const KEPT_STORES = [KEYS.connections, KEYS.siri, KEYS.a2a]
  // (a `superseded` view stays: it is not "what this device holds" but "the previous account's" — its drop still has to run)
  // ONLY THE UNREADABLE STORE'S PART of each view is forgotten (sync sweep 2026-12-09 #5): forgetting the whole view made every healthy,
  // unchanged connection look newly added here, and its new time beat a removal made on another device (vaultKeep.js forgetUnreadableBaselines)
  const KEPT_FIELD = { [KEYS.connections]: 'conns', [KEYS.siri]: 'siri', [KEYS.a2a]: 'a2a' }
  const forgetKeptIfUnreadable = () => { const bad = KEPT_STORES.filter((k) => st.unopened(k)); if (!bad.length) return false; const all = forgetUnreadableBaselines(read(st, KEYS.keep, {}) || {}, bad.map((k) => KEPT_FIELD[k])); if (all) write(st, KEYS.keep, all); return true }
  forgetKeptIfUnreadable()
  const savedSession = read(st, KEYS.session, null)
  if (savedSession) sdk.useSession(savedSession)
  const forgetPrefix = 'wbvault:forgot:'
  const forgetMark = room => st.getItem(forgetPrefix + room) || ''
  const currentRoom = row => !!row && (row.forgetMark || '') === forgetMark(row.room)
  const joinedMark = room => { const mark = forgetMark(room); return mark ? { forgetMark: mark } : {} }
  const atRest = createAtRest({ storage: st, key: wrapKey, currentRoom })
  let rooms = await atRest.loadRooms(KEYS.rooms) // [{ room, link, title, at }] — in memory the link IS the key; it never leaves this origin
  const pendingForget = new Set(read(st, KEYS.pendingForget, []) || [])
  rooms = rooms.filter(r => !pendingForget.has(r.room) && currentRoom(r))
  let vpush = null // notifications (`push: true`, vaultCorePush.js): every Space held lists this device, kept in step at each save
  let pushAcctSecret = '' // the account's push tag secret the key worker holds (handDownPushAcct) — '' while no account is here
  const saveRooms = (strict = false, replaceAll = false) => { if (vpush) vpush.sync(rooms.filter(currentRoom).map((r) => r.room)).catch(() => {}); return atRest.saveRooms(KEYS.rooms, rooms, strict, replaceAll) } // in order; resolves once on disk
  sdk._heldLaneRooms = (parent) => rooms.filter((r) => currentRoom(r) && r.lane === parent).map((r) => r.room)
  sdk._detachHeldLanes = async (parent) => {
    for (const r of rooms) if (r.lane === parent) { delete r.lane; r.detachedLane = true }
    await saveRooms()
    emit({ ev: 'rooms', rooms: publicRooms() })
  }
  if (sdk.session?.email) await atRest.claimEmailMove(KEYS.backup, sdk.session.email)
  const backupsAtStart = await atRest.loadBackups(KEYS.backup) // here, before the frame: nothing awaits between the frame and the page's hello listener
  const publicRooms = () => publicVaultRooms(rooms, currentRoom)

  // ── the key worker ───────────────────────────────────────────────────────────────────────────────────────────────
  let worker = null, wseq = 0
  const streamGrants = new Map()
  const syncStream = workerStreams()
  const applyStream = (w, room) => syncStream(w, room, streaming.has(room) ? { t: 'streamOpen', room, grants: streamGrants.get(room) } : null)
  const streaming = new Set() // rooms the page holds a live stream for (CALLS.stream); the socket lives in the worker
  const wwait = new Map()
  const signedIn = () => { const s = sdk.session; return !!(s && s.idToken && s.sign && !(s.exp && s.exp <= Date.now())) }
  // the session key's PUBLIC id (agentIdentity.keyIdOf) — the page marks its own messages by it (space.isMine; sweep 11-07 #9)
  const sessionKeyId = () => { const k = signedIn() ? sdk.session.sign.pub : null; return k && k.kty && k.crv && k.x != null && k.y != null ? `${k.kty}:${k.crv}:${k.x}:${k.y}` : '' }
  // OPTION B's hints, fetched by THE WORKER's client — the one that sends this vault's room requests (sweep 11-07 #7: the SDK's
  // own prefetch reached only this page's client, so the first sealed request fetched them inline). In the background, a few
  // seconds after a sign-in / a renewal / a (re)started worker, then hourly — never right before a room request.
  let idPrefetchT = null
  function prefetchWorker(delayMs = 2000 + Math.floor(Math.random() * 8000)) {
    try {
      clearTimeout(idPrefetchT)
      idPrefetchT = setTimeout(() => {
        if (!worker || !signedIn()) return
        try { worker.postMessage({ t: 'prefetchIdentity', token: sdk.session.idToken }) } catch { /* the next sealed request fetches them */ }
        prefetchWorker(50 * 60_000 + Math.floor(Math.random() * 10 * 60_000))
      }, delayMs)
    } catch { /* no timers */ }
  }
  // PER-USER BILLING (sync sweep, 10-17 #5): the page hands its current user token over right before an op that can spend
  // (CALLS.userToken); memory only, never stored. The worker asks for it under the reserved name '#account-billing'.
  let pageUserToken = ''
  const authFor = (room) => (room === '#account-billing' ? { ...(signedIn() ? { idToken: sdk.session.idToken, spk: sdk.session.sign.pub } : {}), ...(pageUserToken ? { userToken: pageUserToken } : {}) } : (signedIn() ? { idToken: sdk.session.idToken, spk: sdk.session.sign.pub } : {}))
  const wcall = async (msg) => {
    const target = (msg.t === 'op' || msg.t === 'create') ? await workerHost.ready() : worker
    if (!target || target !== worker) throw Object.assign(new Error('the room worker was replaced'), { code: 'worker_restarted' })
    return new Promise((res, rej) => {
      const id = ++wseq
      wwait.set(id, { res, rej })
      try { target.postMessage({ id, ...msg }) } catch (err) { wwait.delete(id); rej(err) }
    }).then(result => {
      if (msg.t === 'op' && (msg.op === 'poll' || msg.op === 'pollSealed') && target === worker && held(msg.room) && result?.status === 200 && Array.isArray(result.streamGrants)) {
        streamGrants.set(msg.room, result.streamGrants)
      }
      return result
    })
  }
  // a call waiting on a worker that is gone fails at once, named (a dead worker, a sign-out's new one): it can never be answered, and
  // the push queue (vaultCorePush.js, one change at a time) waited for ever behind such a call (sync sweep 11-22 P8)
  const failWaiting = (why) => { for (const [id, w] of wwait) { wwait.delete(id); try { w.rej(Object.assign(new Error(why), { code: 'worker_restarted' })) } catch { /* */ } } }
  let workerRooms = [] // the rooms the worker says it holds a key for (its `presence`: ids only, never a key) — a sign-out forgets them all
  const onWorker = (e) => {
    const m = e.data || {}
    if (m.t === 'presence') { if (Array.isArray(m.rooms)) workerRooms = m.rooms.filter((r) => typeof r === 'string' && r).slice(0, 5000); return }
    if (m.authReq != null && isSigninRenewAsk(m.room)) { const a = m.authReq, w = worker; renewSession().then((v) => { try { w.postMessage({ t: 'authRes', a, v: v || {} }) } catch { /* a restarted worker asks again */ } }); return } // the sign-in renewed to name its app (above)
    if (m.authReq != null && isAccountRoomAsk(m.room)) {
      const w = worker, a = m.authReq, backup = sdk.backup
      answerAccountRoomAsk(m.room, (room, pub, kind, proofs) => backup._v2.accountRoomPassFor(backup, room, pub, kind, proofs))
        .catch(() => null).then(v => { try { w.postMessage({ t: 'authRes', a, v }) } catch { /* worker restarted */ } })
      return
    }
    if (m.authReq != null && isRoomPassAsk(m.room)) { const a = m.authReq, w = worker; (roomPass ? roomPass.answer(m.room) : Promise.resolve({})).then((v) => { try { w.postMessage({ t: 'authRes', a, v: v?.retryable ? { retryable: true } : v && v.pass && v.psig ? { pass: v.pass, psig: v.psig } : {} }) } catch { /* a restarted worker asks again */ } }); return } // the room pass (above)
    if (m.authReq != null) { worker.postMessage({ t: 'authRes', a: m.authReq, v: authFor(m.room) }); return }
    if (m.attestReq != null) { worker.postMessage({ t: 'attestRes', a: m.attestReq, v: null }); return }
    if (m.delReq != null) { const source = worker; sdk.erasure._commitFor(String(m.room || '')).then((v) => source.postMessage({ t: 'delRes', a: m.delReq, v: v || null }), () => source.postMessage({ t: 'delRes', a: m.delReq, v: null })); return } // the erase list's commitment
    // ROOM STREAMS: the worker's events for a room the page asked to stream — the reply text as it grows, "poll now",
    // "the turn ended". The same plaintext a poll's partialText already carries to the page; never a key.
    if (m.t === 'stream') { if (streaming.has(m.room)) emit({ ev: 'stream', room: m.room, ...(m.ev ? { event: m.ev } : {}), ...('up' in m ? { up: !!m.up } : {}) }); return }
    if (m.id != null && wwait.has(m.id)) { const w = wwait.get(m.id); wwait.delete(m.id); if (m.error) w.rej(Object.assign(new Error(m.error), { code: m.code, ...(m.verdict && typeof m.verdict === 'object' ? { verdict: m.verdict } : {}) })); else w.res(m.result) } // the verdict too: which stage of a build did not match (errExtra passes it on; sync sweep 11-09, 11-08 #28)
  }
  const identity = () => (signedIn() ? { email: sdk.session.email, googleIdToken: sdk.session.idToken, sign: sdk.session.sign } : null)
  const seedIdentity = (room) => { const id = identity(); if (id) worker.postMessage({ t: 'rememberId', room, identity: id }) }
  // A WORKER iOS RECLAIMED IS RESTARTED (sync sweep, 10-18 #7): the app's two hosts ping theirs; this one never did, so a dead
  // handle swallowed every call and each hung for ever (vault_timeout on the page). A call waiting on the dead worker fails at
  // once, named, and the page's next call reaches the new one. The heartbeat, the restart and the replay are the SAME host our
  // hosted vault uses (vaultWorkerHost.js, docs/vault-core-convergence-review.md C1); what this vault replays is registered below.
  // ★ THE KEY WORKER FROM A PINNED SOURCE (the owner, 2026-11-14: "Do it now"; docs/vault-core-convergence-review.md § 5), as our own
  //   vault: it was a Worker made from the URL of l1-worker.js — a file the browser fetched from this host at every start, checked by
  //   nothing (kit.json's hashes are read only when the kit is built), into the realm that holds every key. Its source now arrives as
  //   a MODULE (`l1-worker-src.js`: bundled by each SDK release, named with its sha384 in the kit page's import map) and runs from
  //   memory (vcWorker.js). Read ONCE, before the host and its heartbeat exist — a restart builds from the same string, synchronously
  //   (vcWorker.js: no network round trip in front of a worker the heartbeat may restart). Missing → the vault does not start: a URL
  //   fallback would be exactly the unpinned load this closes.
  let workerSrc = ''
  if (typeof o.makeWorker !== 'function') {
    try { ({ SRC: workerSrc } = await import('./l1-worker-src.js')) } catch (e) { workerSrc = '' }
    if (typeof workerSrc !== 'string' || workerSrc.length < 1000) throw Object.assign(new Error('the vault cannot start: its key worker (core/l1-worker-src.js) is missing or was refused — run the vault kit again'), { code: 'vault_worker_missing' })
  }
  const WORKER_AT_REST = 'wbvault:worker-at-rest' // set once the worker's store was sealed by the device key: later starts unseal
  let workerDeviceKey = null, workerKeyMade = false
  // ⛔ A KEY THAT COULD NOT BE READ IS NOT "NO KEY" (sync sweep 2026-12-27 #9): a failed read (IndexedDB gone for a moment — a phone woken,
  //   the page's process restarted) left `workerDeviceKey` empty in silence. Over a store sealed at an earlier start the worker then stayed
  //   LOCKED for the whole run: it answered from the keys the replay below re-sends and wrote nothing new. As our hosted vault (vault-loader.js
  //   openAtRest): asked again quietly for a while (patientKey), then the person — "Not now" stops here; nothing is deleted. Only a FAILED read
  //   is asked about: a key made new this start (`made`) is none — workerAtRest starts the store under it, as before.
  {
    let sealedBefore = false; try { sealedBefore = st.getItem(WORKER_AT_REST) === '1' } catch { /* */ }
    const readKey = async () => { try { return await deviceStorageKey() } catch (e) { return { raw: null, error: String((e && e.message) || e).slice(0, 200) } } }
    let dk = await readKey()
    for (let patient = true; sealedBefore && (!dk || dk.error);) {
      if (patient) { patient = false; dk = await patientKey(readKey, dk); continue } // once per launch: after the person's "Try again", tried at once
      let space = null; try { space = await deviceSpace() } catch { space = null }
      const words = keyTrouble(dk && dk.error, space, { who: 'The vault' }).message
      const again = await (typeof screens.confirm === 'function' ? screens.confirm({ title: 'Couldn\u2019t open this vault\u2019s saved data', text: words, ok: 'Try again', cancel: 'Not now' }) : Promise.resolve(window.confirm('Couldn\u2019t open this vault\u2019s saved data. ' + words + ' Try again?'))).catch(() => false)
      if (!again) throw Object.assign(new Error('this vault\'s saved keys could not be opened (' + String((dk && dk.error) || 'no IndexedDB here just now').slice(0, 120) + ')'), { code: 'device_key_unreadable' })
      dk = await readKey()
    }
    if (dk && dk.raw) { workerDeviceKey = dk.raw; workerKeyMade = !!dk.made }
  }
  const workerHost = createWorkerHost({
    make: () => (typeof o.makeWorker === 'function' ? o.makeWorker() : makeVerifiedWorker(workerSrc, '', { type: 'module' })),
    onCurrent: (w) => { worker = w },
    onMessage: onWorker,
    onRestart: () => failWaiting('the room worker stopped and was restarted — try again'),
  })
  // THE CONFIDENTIAL TIER FIRST, awaited (sync sweep 2026-11-09 #1, as our hosted vault): the held snapshot — every confidential room,
  // the newer attested key — before the open and any link. It used to be an EMPTY list here and the real one only after the links,
  // so an op landing in between met a worker that held keys from its own store (l1-worker keysReady) and no confidential room.
  // A PROTECTED DEVICE's worker opens its sealed store first (the lock's device key, held in this page only while unlocked)
  if (vlock) workerHost.replay('protect', () => { const m = vlock.workerUnseal(); return m ? wcall(m) : null })
  // THE KEY WORKER'S STORE, SEALED AT REST (the 11-21 sync sweep P8; owner, 2026-11-22: "do both"): with no passkey protection the worker
  // wrote every room key to IndexedDB in the clear, against this vault's own rule (vaultAtRest.js: nothing on disk carries a room key in
  // the clear). As our hosted vault: the device key (vaultDeviceKey.js, 32 bytes kept wrapped under a non-extractable key of this origin)
  // seals the worker's store — the first time `seal` (a clear store is rewritten sealed), after that `unseal`. A protected device's
  // passkey key takes precedence (the replay above); no IndexedDB → as before, clear (a key is never lost for want of a seal).
  workerHost.replay('atRest', () => workerAtRest())
  workerHost.replay('enclave', () => wcall(enclaveMsg()))
  workerHost.replay('open', () => wcall({ t: 'open', room: null, mk: null, endpoint, app: o.app || 'vault', ...(o.tenant ? { tenant: o.tenant } : {}) }))
  workerHost.replay('links', async w => {
    for (const r of rooms) {
      if (!currentRoom(r)) continue
      const p = linkParts(r.link)
      if (!p || p.room !== r.room) continue
      holdLink(w, p)
      if (p.split && r.mk && await keyCommit(r.mk).catch(() => '') === p.commit && currentRoom(r)) w.postMessage({ t: 'remember', room: r.room, mk: r.mk })
      seedIdentity(r.room)
    }
  })
  workerHost.replay('streams', (w) => { for (const room of streaming) applyStream(w, room) }) // a restarted worker (sign-out) picks the page's streams back up
  workerHost.replay('pushSelf', (w) => { const e = vpush && vpush.endpoint(); if (e) w.postMessage({ t: 'setPushSelf', endpoint: e }) }) // this device's own posts do not tickle it
  workerHost.replay('pushAcct', (w) => { if (pushAcctSecret) w.postMessage({ t: 'setPushAcct', secret: pushAcctSecret }) }) // …nor its account's other devices (handDownPushAcct)
  workerHost.replay('prefetch', () => prefetchWorker())
  function workerAtRest() {
    if (!workerDeviceKey || !worker || (vlock && vlock.workerUnseal())) return null
    let sealed = false; try { sealed = st.getItem(WORKER_AT_REST) === '1' } catch { /* */ }
    // A DEVICE KEY MADE THIS START cannot open a store sealed under the one before it (sync sweep 2026-11-23 P8: `unseal` failed in
    // silence and the worker then kept nothing): `seal` drops what no key opens and keeps the store under the new key, as our vault starts new
    if (sealed && workerKeyMade) { sealed = false; workerKeyMade = false }
    return wcall({ t: sealed ? 'unseal' : 'seal', key: workerDeviceKey, previews: true }).then(() => { try { st.setItem(WORKER_AT_REST, '1') } catch { /* */ } }).catch(() => { /* the store stays as it was; the next start tries again */ })
  }
  async function startWorker() { await workerHost.start() } // a new worker, replayed (at start and at sign-out)
  // ── THE CONFIDENTIAL TIER: the vault attests the enclave with the SDK's own code (the published claim, the policy
  // text, the Nitro document) and hands its worker the attested key. The worker seals a room's key only to a build
  // Witbitz publishes — the SDK's rule (enclaveAccept.publishedKey): `trusted` is exactly the published live build.
  // The rules for what the worker is told are vaultEnclaveHandoff.js (C2, shared with our hosted vault): the confidential rooms are
  // a UNION that never shrinks in a worker's life (11-10 #1), the newer attested key wins (pass 9 X#1), and a new worker hears the
  // held snapshot first (11-09 #1). Who attests stays here: this vault, never its page.
  const encHandoff = createEnclaveHandoff({ trust: 'published' })
  const creatingEnclaveRooms = new Set()
  const encRooms = () => [...new Set([...creatingEnclaveRooms, ...rooms.filter(r => r.enc).map(r => r.room)])]
  // the confidential rooms this vault knows are VERIFIED (the link's gate mark, as l1.js verifiedEnclaveRooms): the worker's reads carry
  // their sealed key from the first read, not after a refusal (spaceClient `gated`; sync sweep 2026-12-05 … 12-08 P8 — the builder's
  // worker was never told, at start or after a restart)
  const verifiedEncRooms = () => rooms.filter((r) => r.enc && (r.gated === true || roomInviteFlags(r.link).gated)).map((r) => r.room)
  const isEncRoom = (room) => rooms.some((r) => r.room === room && r.enc)
  // ★ THE VAULT'S OWN CLIENT KNOWS THE TIER TOO (sweep 11-06 #2, #3): only the worker learned it, so a call this page's client made
  //   itself (a turn's stop) went to the standard tier and was refused. Marked only once the enclave is attested: a marked room
  //   with no key would send its room key readable (enclaveReady). → whether the room may be called on the enclave from here.
  const encReadyFor = (room) => enclaveReady({ confidential: isEncRoom(room), hasKey: () => !!sdk._enc.key, attest: () => encAttest(room), mark: () => { if (!sdk._enc.rooms.has(room)) sdk._enc.rooms.set(room, true) } })
  function enclaveMsg() { // the SDK's attested state, merged into what the worker holds → the whole snapshot to send it
    const e = sdk._enc, keys = {}
    if (e.key) for (const r of encRooms()) if (!e.rooms.has(r)) e.rooms.set(r, true) // the page's client: the same tier the worker sends to
    for (const [region, v] of e.byRegion) keys[region] = { key: v.key, attested: { ...v.attested, platform: v.platform } }
    return encHandoff.offer({ key: e.key || null, attested: e.attested ? { ...e.attested, platform: e.platform } : null, keys, rooms: encRooms(), gated: verifiedEncRooms() })
  }
  function pushEnclave() {
    if (!worker) return
    worker.postMessage(enclaveMsg())
  }
  const pendingAttestations = new Map()
  const encAttest = (room) => {
    const region = roomRegion(room)
    if (!pendingAttestations.has(region)) {
      const pending = sdk._encAttest(room).then(() => { pushEnclave() }).finally(() => pendingAttestations.delete(region))
      pendingAttestations.set(region, pending)
    }
    return pendingAttestations.get(region)
  }
  await startWorker()
  if (pendingForget.size) {
    await Promise.allSettled([...pendingForget].map(purgeForgotten))
  }
  if (vlock) vlock.setWorker((m) => wcall(m)) // the lock's seal / unseal / relock / unprotect reach whichever worker is current
  // ── NOTIFICATIONS, opt-in twice (vaultCorePush.js; 2026-11-13): the builder starts the vault with `push: true`, the person turns
  //   them on in the vault's card (wb.vault.showNotifications()). Subscribing a Space is the vault's own worker op — never a page op.
  if (o.push === true) {
    vpush = (await import('./vaultCorePush.js')).createVaultPush({
      storage: st, worker: typeof o.pushWorker === 'string' ? o.pushWorker : '/push-sw.js',
      subscribe: (room, sub, quiet) => wop('subscribe', room, sub, '', quiet),
      unsubscribe: (room, sub) => wop('unsubscribe', room, sub),
      // a refused unsubscribe (a verified Space this device is not signed in to): the keyless removal, as withdrawPushEverywhere (sync sweep 12-04 O3)
      pushDrop: async (room, sub) => { const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pushdrop', room, subscription: { endpoint: sub && sub.endpoint } }) }); return { status: r.status } },
      setSelf: (endpoint) => { try { worker.postMessage({ t: 'setPushSelf', endpoint }) } catch { /* the replay sends it to the next one */ } },
      held: (room) => held(room),
      onOpen: (room) => emit({ ev: 'notifOpen', room }),
      // this device's address changed (loaded at start, turned on or off): the account service learns it now (Codex sweep 11-16 #2)
      onChange: () => { try { const b = sdk.backup; if (b && b._v2 && b.enabled && b._s) b._v2.syncPush(b).catch(() => {}) } catch { /* */ } },
    })
  }

  // ── an invite opened in THIS vault: …/space?room=<id>#mk=<key> — keep it, take the key out of the address bar ─────────
  // ★ A HELD room's key is NEVER replaced by a link (security review, 2026-10-15): a crafted link with the right room and
  // a wrong key would have written that key over the real one — a room drawn blank for good. A NEW room is joined only
  // after the person says so (a link clicked elsewhere must not add Spaces silently).
  let joined = null
  const inv = linkParts(location.href)
  const invLink = inv ? location.href : ''
  if (inv) { try { history.replaceState(null, '', location.pathname.replace(/\/space$/, '/')) } catch { /* */ } } // the key leaves the address bar at once
  // A COLD TAP on a notification (push-sw.js opens the vault at ?room=…&tap=1): the page reads it in its welcome (`notifOpen`)
  const tapQ = vpush && !inv ? new URLSearchParams(location.search) : null
  const tapRoom = tapQ && tapQ.get('tap') === '1' ? String(tapQ.get('room') || '').slice(0, 120) : ''
  if (tapRoom) { try { history.replaceState(null, '', location.pathname) } catch { /* */ } }
  const confirmWith = (q) => (typeof screens.confirm === 'function' ? screens.confirm(q) : Promise.resolve(window.confirm(q.text ? q.title + '\n\n' + q.text : q.title)))
  async function joinInvite() {
    if (!inv || rooms.some((r) => r.room === inv.room && currentRoom(r))) { if (inv) joined = inv.room; return } // already held: open it, keep its key
    const ok = await confirmWith({ title: 'Join this Space?', text: 'Someone shared a Space with you. Join it on this device?', ok: 'Join', cancel: 'Not now' }).catch(() => false)
    if (!ok) return
    rooms = [{ room: inv.room, ...joinedMark(inv.room), link: invLink, title: '', at: Date.now(), ...(/[?#&]enc=1(?:[&#?]|$)/.test(invLink) ? { enc: true } : {}), ...(inv.split ? { split: true } : {}) }, ...rooms]; await saveRooms()
    pushEnclave()
    holdLink(worker, inv); seedIdentity(inv.room); noteRoom(inv.room).catch(() => {})
    joined = inv.room
    emit({ ev: 'rooms', rooms: publicRooms() })
  }
  // THE INVITATIONS DELIVERED TO THIS ACCOUNT (side sweep: sdk-missing-inbox-invite-acceptance): the page's wb.invite.collect() threw
  // vault_unsupported. The vault opens its inbox with ITS invite key, asks the person before joining a Space it does not hold (as an
  // invite link: nothing is joined silently), keeps the links, and tells the page the rooms only — no link, no key; the page opens
  // each with wb.vault.openRoom(room). A held room's key is never replaced by an invitation (as joinInvite).
  async function inviteCollect() {
    const epoch = privacyEpoch, owner = who()
    const changed = () => epoch !== privacyEpoch || owner !== who()
    const gone = () => Object.assign(new Error('the account changed while collecting invitations'), { code: 'account_changed' })
    const got = await sdk.invite.collect()
    if (changed()) throw gone()
    const fresh = got.filter((x) => !held(x.room) && linkParts(x.link) && linkParts(x.link).room === x.room)
    if (fresh.length) {
      const ok = await confirmWith({ title: fresh.length === 1 ? 'Join the Space shared with you?' : 'Join the ' + fresh.length + ' Spaces shared with you?', text: 'Someone invited your account. Join on this device?', ok: 'Join', cancel: 'Not now' }).catch(() => false)
      if (changed()) throw gone()
      if (ok) {
        const joinedNow = []
        for (const x of fresh) {
          if (held(x.room)) continue
          const p = linkParts(x.link)
          rooms = [{ room: x.room, ...joinedMark(x.room), link: x.link, title: '', at: Date.now(), ...(/[?#&]enc=1(?:[&#?]|$)/.test(x.link) ? { enc: true } : {}), ...(p.split ? { split: true } : {}) }, ...rooms]
          holdLink(worker, p); seedIdentity(x.room); joinedNow.push(x.room)
        }
        if (joinedNow.length) {
          await saveRooms(); pushEnclave()
          for (const r of joinedNow) noteRoom(r).catch(() => {})
          emit({ ev: 'rooms', rooms: publicRooms() })
        }
      }
    }
    return got.filter((x) => held(x.room)).map(({ room, title, from, at }) => ({ room, link: '', title, from, at }))
  }

  // ── the sign-in, kept and renewed here ────────────────────────────────────────────────────────────────────────────
  const keepSession = () => { write(st, KEYS.session, sdk.session); for (const r of rooms) seedIdentity(r.room); prefetchWorker() }
  let refreshTimer = null
  const scheduleRefresh = () => {
    clearTimeout(refreshTimer)
    const s = sdk.session; if (!s || !s.exp) return
    refreshTimer = setTimeout(async () => { try { const renewed = await sdk.refreshSession(); if (sdk._session !== renewed) return; keepSession(); emit({ ev: 'session', keyId: sessionKeyId() }); scheduleRefresh() } catch { if (sdk.session !== s) return; /* the next gated read asks to sign in — and once it lapses, the page is told (sync sweep 2026-10-28 #7: wb.vault.info said signed in after it expired) */ const at = (sdk.session && sdk.session.exp) || 0; refreshTimer = setTimeout(() => { if (!signedIn()) emit({ ev: 'signedOut', reason: 'expired' }) }, Math.max(0, at - Date.now()) + 1000) } }, Math.max(5000, s.exp - Date.now() - REFRESH_BEFORE_MS))
  }
  scheduleRefresh()
  let signingIn = null // one sign-in screen at a time, however often the page asks
  async function signIn() { if (!signingIn) signingIn = signInOnce().finally(() => { signingIn = null }); return signingIn }
  async function signInOnce() {
    if (signedIn()) return { email: sdk.session.email }
    if (typeof screens.signIn !== 'function') throw Object.assign(new Error('this vault has no sign-in screen'), { code: 'no_screen' })
    const epoch = privacyEpoch
    const previous = sdk.session?.email || read(st, KEYS.session, null)?.email
    // THE SCREEN ENDED IT (sync sweep 2026-12-13 #9): Cancel closed the screen while an emailed code or a Google popup was still being
    // checked, and that check, landing later, still kept the session — the person was signed in after saying no. Once the screen has
    // settled (cancelled, or done), a late result keeps nothing, as the hosted sign-in's card ignores a result after its Cancel
    // (spaceEmailGate.js finish). Checked before anything is wiped and again right before the session is kept.
    let screenOver = false
    const cancelled = () => Object.assign(new Error('Sign-in was cancelled'), { code: 'sign_in_cancelled' })
    // ⛔ ANOTHER ADDRESS IS KEPT ONLY ONCE THE SCREEN HAS CLOSED ON IT (sync sweep 2026-12-14 #8): signing in as a different address
    //   wipes the previous account here (its Spaces, its session) — and that wipe ran the moment the code was accepted, with the screen
    //   still open; a Cancel during it then threw the new session away too, and neither account was left. Now a switch is only
    //   remembered while the screen is up (`switchTo`), and the wipe and the new session run after the screen settled on it: a Cancel
    //   before that keeps the previous account whole, and once the wipe begins nothing can cancel it. The same address is kept at once.
    let switchTo = null
    const changedDuring = () => Object.assign(new Error('The account changed during sign-in'), { code: 'account_changed' })
    async function accept(session) {
      if (screenOver) throw cancelled()
      if (epoch !== privacyEpoch || wipeRun || peerSignedOut) throw changedDuring()
      if (previous && previous.toLowerCase() !== session.email.toLowerCase()) { switchTo = session; return }
      await keepSignIn(session, false)
    }
    async function keepSignIn(session, switching) {
      if (switching) await wipeSignedOut()
      if (peerSignedOut) throw Object.assign(new Error('This vault was signed out in another tab'), { code: 'account_changed' })
      const claimEpoch = privacyEpoch
      if (await atRest.claimEmailMove(KEYS.backup, session.email)) backupMem = await atRest.loadBackups(KEYS.backup)
      if (peerSignedOut || wipeRun || claimEpoch !== privacyEpoch) throw changedDuring()
      if (screenOver && !switching) throw cancelled()
      sdk.useSession(session)
      sdk._enrollInvite()
      keepSession(); scheduleRefresh(); loadSiri(); loadBackup()
    }
    try { await screens.signIn({
      email: '', // never prefilled by the page (security review): the person types their own address
      google: (o.googleSignIn === true || o.authBroker) ? async (wanted = '') => { // `wanted`: the address the person typed (the screen passes it) — Google must sign in as that mailbox
        const session = sdk._session
        const { genKeypair, spkNonce } = await import('./entrySig.js')
        const { brokerGoogleToken } = await import('./spaceEmailGate.js')
        const sign = await genKeypair(), nonce = await spkNonce(sign.pub)
        const result = await brokerGoogleToken({ nonce, watchPopup: false, broker: o.authBroker || 'https://auth.witbitz.chat' })
        if (sdk._session !== session) throw Object.assign(new Error('the account changed during sign-in'), { code: 'account_changed' })
        if (!result || !result.idToken || !result.email) throw Object.assign(new Error('Google sign-in was not completed'), { code: 'sign_in_cancelled' })
        if (typeof wanted === 'string' && wanted.trim() && !sameMailbox(result.email, wanted)) throw Object.assign(new Error('That Google account is ' + result.email + ', not ' + wanted.trim() + '. Sign in with ' + wanted.trim() + ', or use the emailed code.'), { code: 'google_other_account' })
        const { jwtPayload } = await import('./emailSignIn.js')
        await accept({ email: result.email, idToken: result.idToken, exp: Number(jwtPayload(result.idToken).exp) * 1000, sign })
        return { email: result.email } // a switch to this address is kept once the screen closes (above): the session is not here yet
      } : undefined,
      sendCode: async (email) => { await sdk.signIn({ email }) },
      verify: async (email, code) => { await accept(await sdk._signInResult({ email, code })) },
    }) } finally { screenOver = true }
    if (switchTo) { // the screen closed on a sign-in as another address: the switch, from here to its end
      const next = switchTo; switchTo = null
      if (epoch !== privacyEpoch || wipeRun || peerSignedOut) throw changedDuring()
      await keepSignIn(next, true)
    }
    if (!signedIn()) throw Object.assign(new Error('not signed in'), { code: 'sign_in_cancelled' })
    emit({ ev: 'signedIn', email: sdk.session.email, keyId: sessionKeyId() })
    return { email: sdk.session.email }
  }

  // ── the frame ────────────────────────────────────────────────────────────────────────────────────────────────────
  const frame = document.createElement('iframe')
  let launchPage = pageUrl.href
  if (inv && o.hostInviteTemplate && new URL(invLink).searchParams.get('hostInvite') === '1') {
    const locator = new URL(invLink); locator.hash = ''; locator.search = ''; locator.searchParams.set('room', inv.room)
    launchPage = embeddedInvite(o.hostInviteTemplate, locator.href, pageOrigin)
  }
  frame.src = launchPage
  frame.title = o.title || 'App'
  frame.setAttribute('allow', "clipboard-write; microphone; publickey-credentials-create 'src'; publickey-credentials-get 'src'")
  // No allow-top-navigation (security review): the page must not send the whole window — the vault — somewhere else.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals')
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;display:' + (frameHidden ? 'none' : 'block')
  ;(o.mount || document.body).append(frame)
  frameEl = frame
  const toPage = (msg) => { try { frame.contentWindow.postMessage({ ch: 'wbvault', ...msg }, pageOrigin) } catch { /* the page is gone */ } }
  const emit = (msg) => toPage({ t: 'event', ...msg })
  // what a direct client's error carries crosses too — status, reason, verdict — so a page reads a refusal the same in a vault
  // (sync sweep 11-08 #28: only the message and code crossed); plain data only, bounded
  const errExtra = (err) => {
    const o = {}
    if (err?.code === 'partial_revoke') for (const key of ['removedFrom', 'unchecked']) {
      if (Array.isArray(err[key])) o[key] = err[key].filter(id => typeof id === 'string' && held(id)).slice(0, 1000)
    }
    if (Array.isArray(err?.unavailable)) o.unavailable = err.unavailable.filter(id => typeof id === 'string' && id.length <= 160).slice(0, 1000)
    if (err && Number.isInteger(err.status)) o.status = err.status
    if (err?.code === 'wrong_pin' && Number.isSafeInteger(err.next) && err.next >= 0) o.next = err.next
    if (err && typeof err.reason === 'string') o.reason = err.reason.slice(0, 500)
    if (err && err.verdict && typeof err.verdict === 'object') { try { const j = JSON.stringify(err.verdict); if (j.length <= 4000) o.verdict = JSON.parse(j) } catch { /* not plain data: left out */ } }
    return o
  }
  const refuse = (id, error, code, extra = {}) => toPage({ t: 'res', id, error, code, ...extra })

  const held = (room) => typeof room === 'string' && rooms.some((r) => r.room === room && currentRoom(r))
  let creates = [] // when this page last created Spaces (CREATE_LIMIT)
  let speechKeys = [] // when this page last asked for a speech key (SPEECH_LIMIT)

  // ── the account, through the vault's session ────────────────────────────────────────────────────────────────────────
  let _lockedOnce = false // move 3: one locking pass a launch (connections.lock)
  let conns = read(st, KEYS.connections, []) // [{ id, label, host, callKey, account }] — the callKeys never go to the page
  // ⛔ ANOTHER TAB OF THIS VAULT writes the same storage (state machines pass 9, K#1; vaultKeep.js tabStores): the three stores
  //   below were loaded once per tab, so a tab that had not seen an attach stamped it "removed here" at its next pass — gone on
  //   every device. Every write goes through put() (it is this tab's own); every look at the stores adopts what moved first.
  const tabs = tabStores(st, [KEYS.connections, KEYS.siri, KEYS.a2a])
  const put = (k, v) => { write(st, k, v); tabs.wrote(k) }
  function adoptOtherTab () {
    const moved = tabs.moved(); if (!moved.length) return
    if (moved.includes(KEYS.connections)) conns = read(st, KEYS.connections, [])
    const w = who(); if (!w) return
    if (moved.includes(KEYS.siri)) { try { const before = JSON.stringify(siriShortcut()); sdk.siri.restore((read(st, KEYS.siri, {}) || {})[w] || null); if (before !== JSON.stringify(siriShortcut())) emit({ ev: 'siri', siri: siriShortcut() }) } catch { /* a malformed copy: keep ours */ } }
    if (moved.includes(KEYS.a2a)) { try { const before = JSON.stringify(sdk.a2a.state); sdk.a2a.restore((read(st, KEYS.a2a, {}) || {})[w] || null); if (before !== JSON.stringify(sdk.a2a.state)) emit({ ev: 'a2aChanged' }) } catch { /* as above */ } }
  }
  // ANOTHER TAB'S WRITE, by its REAL name: the plain `storage` event, and on a protected device protectedLocal's `wb-protected-storage`
  // (the disk holds opaque names there, so the plain event never named a store — a tab kept its stale list and saved it over another
  // tab's new connection; sync sweep 2026-12-08 #5). protectedLocal has the new value in its overlay before it says so.
  const onStorageName = (fn) => { try { if (typeof addEventListener === 'function') { addEventListener('storage', (e) => { if (e && e.key) fn(e.key) }); addEventListener('wb-protected-storage', (e) => { const k = e && e.detail && e.detail.key; if (typeof k === 'string') fn(k) }) } } catch { /* no window (a test) */ } }
  onStorageName((k) => { if (k === KEYS.connections || k === KEYS.connPending || k === KEYS.connGone || k === KEYS.siri || k === KEYS.a2a) st.refresh(k).then(() => { forgetKeptIfUnreadable(); adoptOtherTab() }, adoptOtherTab) })
  let removalWrites = Promise.resolve()
  function connectionChange(acct, id, detached, expected) {
    if (!acct || !id) return Promise.resolve()
    const ownerEpoch = privacyEpoch
    const update = async () => {
      await st.refresh(KEYS.connGone)
      if (privacyEpoch !== ownerEpoch) return
      const all = read(st, KEYS.connGone, {}) || {}
      const gone = { ...all[acct] }
      if (expected !== undefined && gone[id] !== expected) return
      if (detached) gone[id] = Math.max(Date.now(), (Number(gone[id]) || 0) + 1)
      else delete gone[id]
      if (Object.keys(gone).length) all[acct] = gone
      else delete all[acct]
      const saved = JSON.stringify(all)
      st.setItem(KEYS.connGone, saved)
      if (await st.durableItem(KEYS.connGone) !== saved) throw new Error('Could not save the connection removal')
    }
    const next = removalWrites.then(() => globalThis.navigator?.locks ? navigator.locks.request('wbvault:connection-removals', update) : update())
    removalWrites = next.catch(() => {})
    return next
  }
  sdk.connections._bindingFor = (id, account) => conns.find(c => c.id === id && c.account === account)
  const saveConns = () => { put(KEYS.connections, conns); keepSoon() }
  // A CALL KEY WHOSE ATTACH ANSWER WAS LOST (sync sweep 2026-11-14 #5; state machines pass 9, N#7): the SDK keeps it PENDING in the store
  // set here while the answer is out (connections.js postWithPendingKey); a lost answer left a connection the account lists and no key
  // anywhere. Adopted when the account's list shows it (connections.list, below) — the rule the hosted vault uses (connPending.js).
  let pendingWrites = Promise.resolve()
  function updatePending(change) {
    const run = async () => {
      await st.refresh(KEYS.connPending)
      const rows = read(st, KEYS.connPending, {}) || {}
      change(rows)
      const saved = JSON.stringify(rows)
      st.setItem(KEYS.connPending, saved)
      if (await st.durableItem(KEYS.connPending) !== saved) throw new Error('Could not save the pending connection key')
    }
    const write = () => globalThis.navigator?.locks ? navigator.locks.request('wbvault:pending-connection-keys', run) : run()
    const next = pendingWrites.then(write)
    pendingWrites = next.catch(() => {})
    return next
  }
  sdk.connections._vaultPending = {
    durable: true,
    // A NEW CONNECTION PAST THE APP'S 64 IS REFUSED here, before it reaches the Sentinel (sync sweep 2026-12-19 P8: this vault took any
    // number, and the account's keep then carried more than the app's vault keeps). Counted: what this account holds and its pending
    // keys; what it already holds past the limit is kept, never dropped.
    keep: (id, rec) => { const ownerEmail = who(), acct = rec && rec.account; return updatePending(rows => {
      const mine = Object.fromEntries(Object.entries(rows).filter(([, k]) => !k?.ownerEmail || k.ownerEmail === ownerEmail))
      checkConnectionCapacity(Object.fromEntries(conns.filter((c) => !acct || c.account === acct).map((c) => [c.id, c])), mine, id)
      rows[id] = { ...rec, ownerEmail, at: Number(rec?.at) || Date.now() }
    }) },
    drop: id => updatePending(rows => { delete rows[id] }),
  }
  setPendingKeyStore(sdk.connections._vaultPending)
  const adoptPending = async (listed, acct) => {
    const byId = new Map(listed.filter(c => c?.id).map(c => [c.id, c]))
    const epoch = privacyEpoch, ownerEmail = who()
    await st.refresh(KEYS.connPending)
    if (epoch !== privacyEpoch || ownerEmail !== who()) return
    const snapshot = read(st, KEYS.connPending, {}) || {}
    const eligible = Object.fromEntries(Object.entries(snapshot).filter(([, k]) => !k?.ownerEmail || k.ownerEmail === ownerEmail))
    const r = adoptPendingKeys(eligible, [...byId.keys()], {})
    for (const [id, k] of r.adopt) {
      if (!conns.some(c => c.account === acct && c.id === id && c.callKey)) {
        const row = byId.get(id)
        conns = [{ id, label: row.label || k.label || '', host: row.host || k.host || '', callKey: k.callKey, account: acct, ...(row.mcp ? { mcp: true } : {}), ...(row.provider ? { provider: row.provider } : {}), ...adoptedHook(row, k) }, ...conns]
      }
    }
    let changed = false
    conns = conns.map(c => {
      const row = c.account === acct && byId.get(c.id)
      if (!row) return c
      const next = { ...c, mcp: !!row.mcp, label: row.label || c.label || '', host: row.host || c.host || '', ...(row.provider ? { provider: row.provider } : {}), ...hookOf(row) }
      if (JSON.stringify(next) !== JSON.stringify(c)) changed = true
      return next
    })
    if (changed || r.adopt.length) saveConns()
    let durable
    try { durable = JSON.parse(await st.durableItem(KEYS.connections) || '[]') } catch { return }
    if (epoch !== privacyEpoch || ownerEmail !== who() || !Array.isArray(durable)) return
    await updatePending(pending => {
      if (epoch !== privacyEpoch || ownerEmail !== who()) return
      for (const [id, rec] of Object.entries(eligible)) {
        if (r.pending[id] || JSON.stringify(pending[id]) !== JSON.stringify(rec)) continue
        if (byId.has(id) && !durable.some(c => c.account === acct && c.id === id && c.callKey === rec?.callKey)) continue
        delete pending[id]
      }
    })
  }
  // Siri's state (the inbox private keys) is kept PER ACCOUNT: a second person signing in on this vault never gets the
  // first one's keys, and the first one's come back when they sign in again.
  const who = () => (signedIn() ? String(sdk.session.email || '').toLowerCase() : '')
  // The remote inbox must never receive a public key before the matching secret survives a reload.
  const stageInbox = key => async candidate => {
    const owner = who(), epoch = privacyEpoch
    if (!owner) throw Object.assign(new Error('Sign in to save this inbox'), { code: 'sign_in_required' })
    const pending = 'pending:' + owner
    const records = read(st, key, {}) || {}
    const entry = { base: records[owner] || null, next: candidate }
    const serialized = JSON.stringify(entry)
    put(key, { ...records, [pending]: entry })
    const disk = JSON.parse(await st.durableItem(key) || '{}')
    if (owner !== who() || epoch !== privacyEpoch) throw Object.assign(new Error('Account changed during inbox setup'), { code: 'account_changed' })
    if (JSON.stringify(disk[pending]) !== serialized) throw Object.assign(new Error('Could not save the inbox key on this device'), { code: 'save_failed' })
    return accepted => {
      if (owner !== who() || epoch !== privacyEpoch) return
      const latest = read(st, key, {}) || {}
      if (JSON.stringify(latest[pending]) !== serialized) return
      if (accepted) latest[owner] = candidate
      delete latest[pending]
      put(key, latest)
    }
  }
  sdk.siri._stageInbox = stageInbox(KEYS.siri)
  sdk.a2a._stageInbox = stageInbox(KEYS.a2a)
  function recoverInbox(key, owner) {
    const pending = 'pending:' + owner, records = read(st, key, {}) || {}
    const entry = records[pending], committed = records[owner] || null
    if (!entry) return committed
    const api = key === KEYS.siri ? sdk.siri : sdk.a2a
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    // Reapply the user's edit only where the value it replaced is still current.
    const applyEdit = (before, after, current) => {
      if (same(before, after) || same(after, current)) return current
      if (same(before, current)) return after
      if (Array.isArray(before) && Array.isArray(after) && Array.isArray(current) && [...before, ...after, ...current].every(peer => typeof peer?.id === 'string')) {
        const earlier = new Map(before.map(peer => [peer.id, peer])), edits = new Map(after.map(peer => [peer.id, peer]))
        const result = current.map(peer => applyEdit(earlier.get(peer.id), edits.get(peer.id), peer)).filter(Boolean)
        const seen = new Set(current.map(peer => peer.id))
        for (const peer of after) if (!earlier.has(peer.id) && !seen.has(peer.id)) result.push(peer)
        return result
      }
      if (!after || !current || typeof after !== 'object' || typeof current !== 'object' || Array.isArray(current) || Array.isArray(after)) return current
      if (after.pub && current.pub && !same(after.pub, current.pub)) return current
      const out = { ...current }
      for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after)])) {
        const value = applyEdit(before?.[k], after[k], current[k])
        if (value === undefined) delete out[k]; else out[k] = value
      }
      return out
    }
    const replay = async () => {
      const epoch = privacyEpoch
      const get = () => read(st, key, {}) || {}
      const unchanged = () => who() === owner && privacyEpoch === epoch && JSON.stringify(get()[pending]) === JSON.stringify(entry)
      if (!unchanged()) return
      // ★ A DROPPED SIRI ENTRY MAY ALREADY BE AT THE SENTINEL (its answer was lost — why it was pending), naming an inbox key only it held:
      //   captures nobody here could open. The record this vault DOES hold is sent at once, as the app's siri.js converge (sync sweep 11-28 P8)
      const converge = async () => { const held = (read(st, key, {}) || {})[owner]; if (key === KEYS.siri && held?.token && who() === owner && privacyEpoch === epoch) await api._push(held).catch(() => {}) }
      for (let attempt = 0; attempt < 3 && unchanged(); attempt++) {
        const current = get()[owner] || null
        if (key === KEYS.siri && entry.next && ((current?.rev || 0) > (entry.base?.rev || 0) || (entry.base?.token && current?.token && entry.base.token !== current.token) || ((entry.base?.token || entry.base?.tokenHash) && !current?.token && !current?.tokenHash))) {
          const kept = get(); delete kept[pending]; put(key, kept); await converge(); return
        }
        const next = applyEdit(entry.next ? entry.base : committed, entry.next || entry, current)
        if (!next) return
        try {
          await api._push(next)
        } catch (error) {
          if (unchanged() && error.definiteRefusal) { const kept = get(); delete kept[pending]; put(key, kept); await converge() }
          return
        }
        if (!unchanged()) return
        const kept = get()
        if (!same(kept[owner] || null, current)) continue
        kept[owner] = next; delete kept[pending]; put(key, kept)
        api.restore(next); keepSoon()
        emit(key === KEYS.siri ? { ev: 'siri', siri: siriShortcut() } : { ev: 'a2aChanged' })
        return
      }
    }
    api._q = (api._q || Promise.resolve()).then(replay, replay).catch(() => {})
    return committed
  }
  const saveSiri = () => { const w = who(); if (!w) return; const all = read(st, KEYS.siri, {}); all[w] = sdk.siri.state; put(KEYS.siri, all); keepSoon() }
  const saveA2A = () => { const w = who(); if (!w) return; const all = read(st, KEYS.a2a, {}); all[w] = sdk.a2a.state; put(KEYS.a2a, all); keepSoon() }
  sdk.a2a._persist = saveA2A // a lane key's post-quantum half is saved here before anything is sent (sdkA2A.js _pqUpgrade)
  // A LANE GIVEN A NEW ADDRESS mid-grant (handle_taken: the old one was the person's other Witbitz app's account's; sdkA2A _readdress):
  // kept in the vault's store BEFORE the grant is sent again, and the page's lane views read again (cardUrl / mcpUrl move with it)
  sdk.a2a.onReaddressed = (lanes) => { saveA2A(); emit({ ev: 'a2aChanged', readdressed: lanes.map((l) => l.room), addresses: lanes.map(({ room, cardUrl, mcpUrl }) => ({ room, cardUrl, mcpUrl })) }) } // addresses: public, the page's wb.a2a.onReaddressed (sync sweep 11-29 #12)
  // ── THE SAME THREE ON EVERY DEVICE OF THE ACCOUNT (vaultKeep.js; sync sweep 2026-11-11 P7): a second device listed this account's
  //   connections but could not use one (`not_in_vault`), and could not open Siri or an outside agent's message. Synced, sealed,
  //   through the account's index room — only while the backup is on (it is what derives that room). One pass at a time; a pass
  //   that finds another account signed in when it lands keeps nothing.
  let keepRevision = 0, keepT = null, keepRun = null, keepAgain = 0, keepMoved = null, keepQueued = false
  const KEEP_AGAIN_MAX = 3 // passes in a row for a vault that changed while one was out; past it the minute's pass takes over
  let lastKeepFailure = null
  function keepSoon (ms = 1500) { keepRevision++; clearTimeout(keepT); keepT = setTimeout(() => { keepSync().catch(() => {}) }, ms) }
  async function keepSync () {
    if (keepRun) { keepQueued = true; return keepRun } // a pass asked while one runs (a restore's) runs after it — it was swallowed (sync sweep 2026-12-06)
    const owner = who(), master = sdk.backup._s?.master
    keepRun = (async () => {
      const w = who()
      if (!w || !sdk.backup.enabled || !sdk.backup._s) return { ok: false, why: 'off' }
      // ⛔ THE SAME ACCOUNT, NOT ONLY THE SAME ADDRESS (sync sweep 2026-12-06; the app's roomSync checks the master before it applies):
      //   a restore of another account under this address during the pass applied and stamped the old account's records into it
      // …and the master in STORAGE, not only this tab's memory: another tab's same-email restore reaches this tab as a storage change first
      //   (backupMem), before it is adopted (adoptPeerMaster) — the pass must not cross it in between (sync sweep 2026-12-09, P8 still open)
      const m0 = sdk.backup._s.master, same = () => who() === w && sdk.backup._s?.master === m0 && (storedMaster(w) || m0) === m0
      const acct = await sdk._account().catch(() => '')
      if (!acct || !same()) return { ok: false, why: 'off' }
      const loc = await sdk.account._where() // { room, mk, master, app }: `app` (the app's account-store key) → the keep is also the app's xindex2 (vaultKeep.js, phase 4)
      if (!same() || loc.master !== m0) return { ok: false, why: 'moved' } // the room of the account this pass began for, or none
      try { await sdk.account._ensureRoom(loc) } catch (e) { return { ok: false, why: 'unreachable' } }
      // ⛔ EVERY CHECK FROM HERE IS THE ACCOUNT'S, NOT THE ADDRESS'S (sync sweep 2026-12-07/08 P8): a same-email restore during the pass
      //   kept the address, so the pass went on — dropping held records, collecting the stores and saving them across the restore
      if (!same()) return { ok: false, why: 'moved' } // signed out during that round trip (pass 9, K#2): a pass over the EMPTIED stores stamped every lane and Siri gone, on every device
      forgetKeptIfUnreadable() // #4 above: a store that cannot be read yields no removal
      const allKeep = read(st, KEYS.keep, {}) || {}
      let prev = allKeep[w] || null
      // ⛔ A RESTORE OF ANOTHER ACCOUNT UNDER THE SAME ADDRESS (sync sweep 2026-12-04 O18; the app's roomSync guards by master): the
      //   kept view and this vault's connections, Siri and outside agents are keyed by the ADDRESS, so the first pass after it stamped
      //   the previous account's records as this device's and wrote them into the restored account. The view names the master it was
      //   merged under; another one → what this vault held was that account's: dropped here, and the restored account's view applies.
      const keepOwner = await keepOwnerOf(loc.master)
      if (!same()) return { ok: false, why: 'moved' }
      // `superseded` (vaultKeep.js supersedeKeep): the vault saw this address's account change — the held records are the previous one's
      if (prev && prev.owner && prev.owner !== keepOwner) { dropHeldForAccount(acct, w); prev = null }
      // ⛔ WHAT IS KEPT AS `prev` AND WHAT IS APPLIED IS keepPass's WORD (vaultKeep.js; sync sweep 2026-11-12 #1 #2): the merged view
      //   only from a pass that saved while nothing changed here. It was recorded whatever the pass answered — after one failed
      //   save the next pass deleted the other devices' connections, Siri and outside agents on every device — and applied over
      //   a connection attached meanwhile.
      keepMoved = null
      await removalWrites
      await st.refresh(KEYS.connGone)
      if (!same()) return { ok: false, why: 'moved' }
      let baseline = null
      // the pass's round trips go out only for the account it began for: a read or a save once the master moved is refused here, so
      // the pass ends with nothing saved (vaultKeep.js answers unreadable / save_failed, and settle applies nothing)
      const client = { state: (...a) => (same() ? sdk._client.state(...a) : Promise.reject(Object.assign(new Error('the account changed during the pass'), { code: 'moved' }))) }
      const p = await keepPass({ loc, client, prev, read: () => { adoptOtherTab(); return { connGone: read(st, KEYS.connGone, {})?.[acct] || {}, conns: conns.filter((c) => c.account === acct), siri: sdk.siri.state, a2a: sdk.a2a.state } },
        settle: (p) => { // in keepPass's own step, right after it looked at the stores: no attach or detach can land in between
          if (!same() || !p.record) return
          // a pass that SAVED: the lanes' post-quantum halves in it are the account's now — confirmed in what is applied AND in what is
          // kept as `prev` (the same view), so the mark is no change made here (vaultKeep.js pqConfirmKeep; docs/pq-remaining-plan.md)
          if (p.apply) { const confirmed = pqConfirmKeep(p.apply); if (p.record === p.apply) p.record = confirmed; p.apply = confirmed }
          if (p.apply) {
            applyKeep(acct, p.apply)
            const pending = read(st, KEYS.connGone, {})?.[acct] || {}
            for (const [id, at] of Object.entries(pending)) {
              const tomb = p.record.conns?.[id]
              if (tomb?.gone && tomb.at >= at) connectionChange(acct, id, false, at).catch(() => keepSoon())
            }
          } // into the stores FIRST: were it to throw, `prev` stays what the stores hold
          baseline = { ...p.record, owner: keepOwner } // owner: O18 above — kept as `prev` below, once the stores are on disk
        } })
      // ⛔ THE MERGED VIEW IS KEPT AS `prev` ONLY ONCE WHAT IT WAS APPLIED TO IS ON DISK (the 12-07 sync sweep #6): a connection,
      //   Siri or agent record that failed to reach the disk (a full or blocked store — vaultSealedStore.js keeps it in memory for
      //   the session) under a `prev` that names it read, after a reload, as removed HERE on purpose — and the next pass removed it
      //   on every device. Now `prev` does not move until those three are written; the pass is retried.
      let unsaved = false
      if (baseline) {
        await st.flushed()
        if (!same()) return { ok: false, why: 'moved' }
        unsaved = ![KEYS.connections, KEYS.siri, KEYS.a2a].every((k) => st.onDisk(k))
        // ON A PROTECTED DEVICE st.onDisk SEES MEMORY (the sync sweep 2026-12-07/08): the store under it is protectedLocal's overlay, whose
        // write always "succeeds" — its sealed copy can still fail to reach a full or blocked disk. The disk itself must hold the three.
        if (!unsaved && !(await storesOnDisk([KEYS.connections, KEYS.siri, KEYS.a2a]))) unsaved = true
        if (!same()) return { ok: false, why: 'moved' }
        if (!unsaved) { const all2 = read(st, KEYS.keep, {}) || {}; all2[w] = baseline; write(st, KEYS.keep, all2) }
      }
      if (!same()) return { ok: false, why: 'moved' }
      const ch = keepMoved; keepMoved = null; await pushAfterApply(w, ch, same) // what the apply moved at the Sentinel's side (K#8)
      if (unsaved) { keepSoon(30000); return { ok: false, why: 'save_failed' } }
      if (p.again && keepAgain < KEEP_AGAIN_MAX) { keepAgain++; keepSoon(300) } else if (!p.again) keepAgain = 0 // what changed meanwhile: now, not at the minute
      return p
    })()
    try {
      const result = await keepRun.catch(() => ({ ok: false, why: 'unavailable' }))
      if (owner && master && who() === owner && sdk.backup._s?.master === master) {
        const previous = lastKeepFailure?.error
        const error = result.ok ? null : { message: 'Could not sync account settings', code: result.why || 'save_failed', status: result.status }
        lastKeepFailure = error ? { owner, master, error } : null
        if (previous?.code !== error?.code || previous?.status !== error?.status) emitAccount()
      }
      return result
    } finally { keepRun = null; if (keepQueued) { keepQueued = false; keepSoon(300) } }
  }
  // ⛔ WHAT THE SENTINEL HOLDS FOLLOWS THE MERGED VIEW (state machines pass 9, K#8): a change pushes the device's WHOLE record,
  //   so of two devices that changed a lane (or Siri) inside one interval the later push won at the Sentinel — a removed agent's
  //   token granted again, a new one's revoked — and after the keep merged them nothing pushed the merged record. Now an apply
  //   that changed what the Sentinel is sent (the public halves, the token hashes, the aliases, the key) pushes it, after the
  //   pass. A merged Siri with no key is a setup deleted on another device: it is revoked here too (a copy pushed after that
  //   delete would have granted the old key again).
  const a2aSent = () => { try { return JSON.stringify(Object.entries(sdk.a2a._s.lanes).sort(([a], [b]) => (a < b ? -1 : 1)).map(([room, l]) => [room, l.handle, l.name, l.description, laneInboxPub(l), l.peers.map((p) => [p.id, p.tokenHash, p.reply, !!p.job])])) } catch { return '' } }
  const siriSent = () => { try { const s = sdk.siri.state; return JSON.stringify([s.token, s.defaultRoom, Object.entries(s.rooms).sort(([a], [b]) => (a < b ? -1 : 1)).map(([r, v]) => [r, v.alias, v.label, siriPubFor(v)])]) } catch { return '' } } // the key AS SENT: a post-quantum half confirmed moves it (siriPq.js)
  async function pushAfterApply (w, ch, same = () => who() === w) { // same: the same ACCOUNT (its master), as keepSync's — not only the address // after the pass, never inside it: the answer is the Sentinel's, the keep is already settled
    if (!same()) return
    const byOwner = read(st, KEYS.pendingGrants, {}) || {}
    const previous = byOwner[w] || {}
    const pending = { a2a: previous.a2a || !!ch?.a2a, siri: previous.siri || !!ch?.siri, hadKey: previous.hadKey || !!(ch?.siri && ch.hadKey) }
    if (!pending.a2a && !pending.siri) return
    const save = () => {
      const all = read(st, KEYS.pendingGrants, {}) || {}
      if (pending.a2a || pending.siri) all[w] = { ...pending }; else delete all[w]
      write(st, KEYS.pendingGrants, all)
    }
    save(); await st.flushed()
    if (!same()) return
    if (pending.a2a) { try { await sdk.a2a._push(); pending.a2a = false } catch { /* retry on the next account sync */ } }
    if (!same()) return
    if (pending.siri) {
      try {
        if (sdk.siri.state.token || sdk.siri.state.tokenHash) await sdk.siri._push()
        else if (pending.hadKey) { await sdk.siri.revoke(); if (same()) saveSiri() }
        pending.siri = false
      } catch { /* retry on the next account sync */ }
    }
    if (same()) { save(); if (pending.siri || pending.a2a) keepSoon(30000) }
  }
  // what the disk holds for each of `keys` is what this vault last wrote (only where storage protection exists: `lock`, this origin's storage)
  const storesOnDisk = async (keys) => {
    if (o.storage || !vlock) return true
    const { protectedLocalActive, durableEntry, durableRead } = await import('./protectedLocal.js') // vaultCoreLock.js's specifier: the same module
    if (!protectedLocalActive()) return true
    for (const k of keys) {
      const v = (o.storage || localStorage).getItem(k)
      if (v == null ? (await durableRead(k)) != null : !(await durableEntry(k, v))) return false
    }
    return true
  }
  const keepOwnerOf = async (master) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vault-keep-owner|' + String(master || ''))))].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('')
  function dropHeldForAccount (acct, w) { // O18: the previous account's three, off this vault before the restored account's pass
    conns = conns.filter((c) => c.account !== acct); put(KEYS.connections, conns)
    try { sdk.siri.restore(null); const all = read(st, KEYS.siri, {}) || {}; delete all[w]; put(KEYS.siri, all); emit({ ev: 'siri', siri: siriShortcut() }) } catch { /* */ }
    try { sdk.a2a.restore(null); const all = read(st, KEYS.a2a, {}) || {}; delete all[w]; put(KEYS.a2a, all); emit({ ev: 'a2aChanged' }) } catch { /* */ }
  }
  function applyKeep (acct, keep) { // the merged view into this vault — written straight to storage (no new stamp: it IS the merged state)
    const v = viewOfKeep(keep), w = who()
    const was = { a2a: a2aSent(), siri: siriSent(), hadKey: !!sdk.siri.state.token }
    conns = [...v.conns.map((c) => ({ ...c, account: acct })), ...conns.filter((c) => c.account !== acct)]
    put(KEYS.connections, conns)
    if (v.siri) { try { const hadKey = !!sdk.siri.shortcut.key; sdk.siri._adoptSynced(v.siri) /* the SAVED merged view: a post-quantum half it carries back is confirmed */; if (hadKey !== !!sdk.siri.shortcut.key) emit({ ev: 'siri', siri: siriShortcut() }); const all = read(st, KEYS.siri, {}); all[w] = sdk.siri.state; put(KEYS.siri, all) } catch { /* a malformed copy: keep ours */ } }
    const priorA2A = JSON.stringify(sdk.a2a.state)
    try { sdk.a2a.restore(v.a2a); if (JSON.stringify(sdk.a2a.state) !== priorA2A) emit({ ev: 'a2aChanged' }); const all = read(st, KEYS.a2a, {}); all[w] = sdk.a2a.state; put(KEYS.a2a, all) } catch { /* as above */ }
    keepMoved = { a2a: a2aSent() !== was.a2a, siri: siriSent() !== was.siri, hadKey: was.hadKey } // read by keepSync after the pass (K#8)
  }
  const loadSiri = () => { // and A2A's: the same rule
    const w = who()
    sdk.siri.restore(w ? recoverInbox(KEYS.siri, w) : null)
    // POST-QUANTUM, ONCE (Step B's switch; docs/pq-remaining-plan.md, phase 2): an inbox key with no ML-KEM half gains one, SAVED — the keep
    // carries it to the account, and the saved view applied back confirms it (applyKeep → _adoptSynced), which sends the record again
    if (w) { try { if (sdk.siri._pqUpgrade()) saveSiri() } catch { /* the next Siri change upgrades it */ } }
    sdk.a2a.restore(w ? recoverInbox(KEYS.a2a, w) : null)
    // and the account's INVITE KEY for this vault's app (sdkRekey.js): kept here, never shown to the page; published once per launch
    const inv = w ? (read(st, KEYS.invite, {}) || {})[w] || null : null
    if (inv) { try { sdk.invite.restore(inv) } catch { /* a malformed copy: the next sign-in publishes a fresh one */ } }
    if (signedIn()) { sdk._enrollInvite(); Promise.resolve(sdk._inviteP).then(saveInvite, () => {}) }
  }
  const saveInvite = () => { const w = who(); const v = sdk.invite.state; if (!w || !v) return; if (v.email && String(v.email).trim().toLowerCase() !== String(w).trim().toLowerCase()) return; const all = read(st, KEYS.invite, {}); all[w] = v; write(st, KEYS.invite, all) } // only a key minted for THIS address is kept under it (sync sweep 2026-11-23 #12)
  loadSiri()
  const a2aView = (room) => { const l = sdk.a2a._s.lanes[room]; return l ? { endpoint: sdk.a2a.endpoint, handle: l.handle, peers: l.peers.map(({ id, name, reply, job, own }) => ({ id, name, reply, ...(own ? { own: true } : {}), ...(job ? { job: true } : {}) })) } : null }
  async function laneA2A(room, m, args) {
    const it = rooms.find((x) => x.room === room)
    const shim = new LaneA2A({ room, _mk: null, _client: workerClient, _sharedRoom: (it && it.lane) || null, _wb: sdk, on: () => {}, messages: [] })
    let result
    if (m === 'view') result = null
    else if (m === 'pull') {
      if (await isKeptSpace(shim._lane) && !sdk.a2a._s.lanes[room]) return { result: [], view: null }
      await assertAgentTarget(shim._lane)
      const c = sdk.a2a._s.lanes[room]
      if (!c) result = []
      else {
        const r = await sdk.a2a._plain('a2apull', { handle: c.handle })
        result = []
        for (const x of Array.isArray(r.items) ? r.items : []) { const o = await openItem(c, x); if (o) result.push({ taskId: x.taskId, n: x.n, m: o.m, peer: { id: o.peer.id, name: o.peer.name, reply: o.peer.reply, ...(o.peer.job ? { job: true } : {}), ...(o.peer.own ? { own: true } : {}) } }) }
      }
    } else if (m === 'ack') { const a = args[0] || {}; result = await sdk.a2a._plain('a2aack', { items: [{ taskId: String(a.taskId || ''), n: Number(a.n) || 0 }] }) }
    else if (m === 'reply') {
      const id = args[2]?.autoPeerId
      // an AUTO reply goes only while its home still is a lane or a solo verified Space (sync sweep 2026-11-25 investigation 4): a draft matched
      // after a second member came — possibly an answer to them — is held for the member's review (the page re-offers it as 'ask')
      result = id && (!shim.peers.some(p => p.id === id && p.reply === 'auto') || !(await shim._homeOk())) ? { held: true } : await shim.reply(args[0], args[1], args[2] || {})
    }
    else result = await shim[m](...args)
    // THE TOKEN STAYS IN THE VAULT (sync sweep 2026-11-14 #3): it is the outside agent's bearer for as long as it lives, so it is shown
    // once on the vault's own screen and the page gets the id only — as the Siri key (siriShortcut) and the hosted vault (vaultPeerTokens.js)
    if (m === 'addPeer' && result) {
      const v = a2aView(room), show = await screenFor('peerToken')
      if (show && result.token) await show({ name: String(args[0] || ''), token: result.token, ...(v && v.handle ? { cardUrl: cardUrlOf(v.endpoint, v.handle), mcpUrl: mcpUrlOf(v.endpoint, v.handle) } : {}) })
      result = { id: result.id, ...(Array.isArray(result.moved) ? { moved: result.moved.map(({ source, id }) => ({ source, id })) } : {}), token: null, shown: !!(show && result.token), ...(result.roomListPending ? { roomListPending: true } : {}) }
    }
    else if (result && typeof result === 'object' && 'cardUrl' in result) result = {}
    saveA2A()
    return { result, view: a2aView(room) }
  }
  // a signed webhook's path and a job agent's mark ride too (sweep 10-24 #5: dropped here, a webhook or job connection granted
  // from a vault reached its Spaces as a plain API) — neither is a secret (connectionEntry.js roomConnection / roomJob)
  const hookOf = (c) => ({ ...(c && typeof c.webhook === 'string' ? { webhook: c.webhook } : {}), ...(c && c.webhook && c.job && typeof c.job === 'object' ? { job: c.job } : {}) })
  const pub = (c) => (c && typeof c === 'object' ? { id: c.id, label: c.label || '', host: c.host || '', account: c.account || '', ...(c.provider ? { provider: c.provider } : {}), ...(c.mcp ? { mcp: true } : {}), ...hookOf(c) } : c)
  // The Shortcut KEY posts words into the person's Spaces for as long as it lives: it is shown only in the vault's own
  // screen (siri.showKey → screens.siriKey), never handed to the page (security review). The page learns that one exists.
  const siriShortcut = () => { const s = sdk.siri.shortcut; return { key: null, hasKey: !!s.key, endpoint: s.endpoint } }
  // A Space for the vault's own use: the SDK's own code (grant, Siri) over the worker, which holds the key and signs.
  const workerClient = {
    keyless: true,
    userResolve: (...args) => sdk._client.userResolve(...args),
    userTag: (...args) => sdk._client.userTag(...args),
  }
  // never `stop`: the worker's op path calls client[op](room, mk, …), and spaceClient.stop(room, key) would post the ROOM KEY as
  // the stop key (sync sweep, 10-16 #11 — latent: nothing calls it here). The page's own stop goes through CALLS, keyless.
  // toolBook is the VAULT's own (space.connections.grant runs here, through roomAccount — toolBooks.js), never the page's: a page that
  // posted one wrote a Space's tool list with no confirm (sync sweep 11-18)
  const INTERNAL_OPS = [...PAGE_OPS, 'toolBook'].filter((op) => op !== 'stop')
  // ── A SPACE RE-KEYED IN PLACE (sdkRekey.js, https://witbitz.chat/docs/sdk-people.md#members): an op with the room's old key is answered
  // `stale_key`; the vault takes this account's grant (opened with ITS invite key — the page never sees either), hands the new key to
  // the worker and runs the op once more. The page hears { ev:'key', room, kind:'rekeyed'|'removed'|'pending' }.
  const keyWaits = new Map(), keyAdopting = new Map()
  const relinkRoom = (room, k) => { const it = rooms.find((x) => x.room === room); if (!it || !it.link) return; delete it.mk; it.link = relink(it.link, k.userShare ? { userShare: k.userShare, commit: k.commit } : { mk: k.mk }); saveRooms(); noteRoom(room).catch(() => {}) }
  // WHAT A (RE)LOADED PAGE MUST KNOW AT ONCE (sync sweep 11-09, 11-08 #27 half fixed): followKey says a room's 'removed' /
  // 'pending' once, when it changes — a page that reloads never hears it again, so its new Space polled at full speed and
  // never knew it was removed. The welcome carries what is held now (a grant that merely could not be read is not news).
  const keyStatesNow = () => [...keyWaits].filter(([, w]) => w.why !== 'grant_unavailable').slice(-200).map(([room, w]) => ({ room, kind: w.why === 'removed' ? 'removed' : 'pending', ...(w.why !== 'removed' ? { reason: w.why } : {}) }))
  function followKey(room) {
    if (keyAdopting.has(room)) return keyAdopting.get(room)
    const w = keyWaits.get(room)
    if (w && Date.now() - w.at < 15000) return Promise.resolve(false)
    const p = (async () => {
      const g = await wcall({ t: 'op', op: 'grant', room, args: [] }).catch(() => null)
      const it0 = rooms.find((x) => x.room === room)
      const k = await openGrant(g, room, sdk.invite._key(), { gated: !!(it0 && roomInviteFlags(it0.link).gated) }) // a link Space: 'link_changed', never 'removed'
      if (k.removed || k.wait) {
        const why = k.removed ? 'removed' : k.wait
        const was = keyWaits.get(room); keyWaits.set(room, { at: Date.now(), why })
        if (why !== 'grant_unavailable' && (!was || was.why !== why)) emit({ ev: 'key', room, kind: k.removed ? 'removed' : 'pending', ...(k.wait ? { reason: k.wait } : {}) })
        return false
      }
      if (k.userShare) await wcall({ t: 'rememberSplit', room, userShare: k.userShare, commit: k.commit, ep: k.epoch })
      else await wcall({ t: 'remember', room, mk: k.mk, ep: k.epoch })
      streamGrants.delete(room); keyWaits.delete(room); relinkRoom(room, k)
      emit({ ev: 'key', room, kind: 'rekeyed', epoch: k.epoch })
      return true
    })().catch(() => false).finally(() => keyAdopting.delete(room))
    keyAdopting.set(room, p)
    return p
  }
  sdk.invite._onRestore = () => keyWaits.clear() // a restored invite key: every Space waiting for one tries again at once
  // THE SERVER SAYS THIS ROOM IS CONFIDENTIAL (agent/tierGuard.mjs: `confidential_room`, or a poll's `tier: 'enclave'`): the
  // vault learns the tier from the answer, as the app does (l1.js learnTier) — `enc` came only from a `#enc=1` link or a
  // create, so a room joined by an older link was never woken before a member change (sync sweep backlog P2)
  const learnTier = (room, r) => {
    if (!room || !saysConfidential(r)) return
    const it = rooms.find((x) => x.room === room); if (!it || it.enc) return
    it.enc = true; saveRooms(); noteRoom(room).catch(() => {}); emit({ ev: 'rooms', rooms: publicRooms() }); try { pushEnclave() } catch { /* the next op re-sends the snapshot */ }
  }
  const opHealed = async (op, room, args) => {
    const r = await wcall({ t: 'op', op, room, args })
    learnTier(room, r)
    if (!r || r.error !== 'stale_key' || op === 'grant' || op === 'rekey' || !(await followKey(room))) return r
    return wcall({ t: 'op', op, room, args })
  }
  for (const op of INTERNAL_OPS) workerClient[op] = (room, _mk, ...args) => opHealed(op, room, args)
  // A LANE ROOM IS OPENED AS A LANE (sync sweep, 10-16 #7): as a plain Space, lane.siri.collect posted Siri drops with no
  // bridge to its shared room and none of the lane's actions or links. Keyless both ways — the worker holds both keys.
  const roomSpace = (room) => {
    const it = rooms.find((x) => x.room === room)
    const gated = !!(it && roomInviteFlags(it.link).gated) // 12-04 O24: the link's gate mark, as a direct handle keeps it
    const sp = it?.lane ? new Lane(workerClient, { room, mk: null, link: null, wb: sdk, live: false, poll: false, sharedRoom: it.lane, sharedMk: null, gated })
      : new Space(workerClient, { room, mk: null, link: null, wb: sdk, live: false, poll: false, gated })
    if (it?.title) sp._title = { title: it.title }
    return sp
  }
  sdk._scopedRoom = roomSpace
  sdk._siriLane = room => rooms.find(r => r.lane === room && !r.detachedLane)?.room
  sdk._agentRoom = roomSpace
  sdk._keepAgentConnection = async (conn, ownLink) => {
    const session = sdk._session
    const account = await sdk._account()
    if (sdk._session !== session || (conn.account && conn.account !== account)) throw Object.assign(new Error('the account changed during assistant setup'), { code: 'account_changed' })
    conns = [{ ...conn, account, ownLink }, ...conns.filter((c) => c.id !== conn.id || c.account !== account)]
    saveConns()
  }
  sdk._forgetAgentConnection = async (id) => { const session = sdk._session, account = await sdk._account(); if (sdk._session !== session) throw Object.assign(new Error('the account changed during assistant cleanup'), { code: 'account_changed' }); await connectionChange(account, id, true); conns = conns.filter((c) => c.id !== id || c.account !== account); saveConns() }
  const wop = (op, room, ...args) => opHealed(op, room, args)
  // ── a move (fork): the SDK's own fork(), run HERE over the worker — it needs the room's key (the new room's goes in the
  // notice, sealed to each keeper's device) and the session's signing key, both the vault's
  const keyedClient = { create: async (cfg, co = {}) => { const r = await wcall({ t: 'create', cfg, base: location.origin, returnMk: true, ...(co.split ? { split: true } : {}) }); return { room: r.room, mk: r.mk, links: [r.link], commit: r.commit, ...(co.split ? { userShare: linkParts(r.link).userShare } : {}) } } }
  for (const op of [...INTERNAL_OPS, 'carry', 'rekey', 'grant']) keyedClient[op] = (room, _mk, ...args) => wop(op, room, ...args) // rekey/grant: a member change in place, below — never a page op
  // ── a member change IN PLACE (sdkRekey.js): the SDK's own rule, run HERE over the worker, which makes and keeps the new key; the
  // person confirms in the vault's pixels (a page script alone cannot change who is in, or the key)
  async function inPlace(room, admission, rotate) {
    if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
    if (!signedIn()) throw Object.assign(new Error('vault: sign in first'), { code: 'sign_in_required' })
    const it = rooms.find((x) => x.room === room)
    const parts = linkParts(it.link) || {}
    const sp = new Space(keyedClient, { room, mk: parts.mk || null, link: it.link, wb: sdk, live: false, poll: false, gated: true, split: !!parts.split }) // a split room: no key here — the worker holds it
    if (!rotate) { try { await assertNotKept(sp) } catch (e) { sp.close(); throw e } }
    // A SLEEPING CONFIDENTIAL SPACE (sweep 10-25 #1): the SDK wakes one before its first read only when its OWN enclave list
    // holds the room (sdkRekey changeable), and the vault keeps the tier in `rooms[].enc` — so wake it here and hand the worker
    // the fresh attestation (as the open does, below), or the read is refused and the person sees "couldn't read the members".
    if (it.enc) { try { await sdk._encWake(room, { tries: 8 }); pushEnclave() } catch { /* changeable's read says what is wrong */ } }
    // MAY THIS PERSON? before asking them (sweep 10-23 #21: the vault asked "Change the members of …?" and then refused not_admin)
    let cur = null
    try { cur = await changeable(sp, rotate ? 'rotateKey' : 'changeMembers') } catch (e) { sp.close(); throw e }
    // A ROLE CHANGE KEEPS THE KEY AND EVERYONE IN IT (sweep 10-24 #8; sdkRekey changeMembers `roles`): said as that, and no
    // `rekeyed` after it — "anyone else can no longer read" was not true
    // …decided as changeMembers decides it — the list after, hidden members counted (sweep 10-26 #3: the shown addresses alone
    // made a default Space's role change "anyone else can no longer read", and a dropped hidden member "its members stay the same")
    let plan = null
    try { plan = rotate ? null : await planMembers(sp, admission, cur && cur.cfg) } catch (e) { sp.close(); throw e }
    const roleOnly = !!(plan && plan.roles)
    const summary = plan ? [
      'Members: ' + plan.emails.join(', '),
      'Domains: ' + ((plan.m.allow.domains || []).join(', ') || 'none'),
      'Owners: ' + roleSummary(plan.want.owners, plan.want.ownerTags, plan.roleUsers),
      'Admins: ' + roleSummary(plan.want.admins, plan.want.adminTags, plan.roleUsers),
      ...(plan.m.allow.users?.length ? ['Usernames: ' + plan.m.allow.users.map(u => u.handle).join(', ')] : []),
      ...(plan.m.allow.mh?.length ? ['Private membership entries: ' + plan.m.allow.mh.length] : []),
    ].join('\n') : ''
    const ok = await confirmWith(roleOnly
      ? { title: 'Change who manages ' + titleOf(room) + '?', text: summary, ok: 'Change', cancel: 'Cancel' }
      : rotate
      ? { title: 'Change the key of ' + titleOf(room) + '?', text: 'Everyone in it gets the new key. A copy of the old key opens nothing written from now on.', ok: 'Change the key', cancel: 'Cancel' }
      : { title: 'Change the members of ' + titleOf(room) + '?', text: summary, ok: 'Change', cancel: 'Cancel' }).catch(() => false)
    if (!ok) { sp.close(); throw Object.assign(new Error('cancelled'), { code: 'cancelled' }) }
    try {
      const r = rotate ? await rotateKey(sp) : await changeMembers(sp, admission, plan)
      it.link = sp.shareLink; saveRooms(); noteRoom(room).catch(() => {})
      if (!r.roles) { streamGrants.delete(room); emit({ ev: 'key', room, kind: 'rekeyed', epoch: r.epoch }) }
      const { link: _l, ...out } = r // the link carries the key: the page asks for it with share()
      return out
    } finally { sp.close() }
  }
  // A Space no longer moves (2.3.0; the owner, 2026-10-23: "only in place"): members change in place (inPlace, above).
  async function fork() { throw Object.assign(new Error('vault: a Space no longer moves to a new room — members change in place (space.changeMembers)'), { code: 'use_change_members' }) }
  // ── following a move: the notice is read from the ROOM (never taken from the page — a page could forge one pointing
  // anywhere), judged with this vault's signing key by the rules the app and the SDK share (emailFork.js)
  async function follow(room, id) {
    if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
    if (!signedIn()) return { followed: false }
    const p = await readAllPages((since) => wop('pollSealed', room, undefined, since))
    const e = ((p && p.entries) || []).find((x) => x && x.kind === 'fork' && x.id === String(id || ''))
    if (!e) return { followed: false }
    const cfg = await wop('getConfig', room)
    // forkAuthority: in a room with no admins or owners, only a move SIGNED by its creator key is followed (the app's rule)
    const v = await judgeMove(e, { cfg, signPriv: sdk.session.sign.priv, room, forkAuthority: (cfg && cfg.forkAuthority) || null })
    if (!v) return { followed: false }
    if (v.refuse) return { refused: String(v.refuse) }
    const o = v.follow
    // the link the notice carries must BE the room and key it names — else a later restart would remember a key the
    // notice smuggled in for another (held) room (security review)
    const lp = linkParts(o.link)
    // a split-key room's link holds HALF a key and its commitment, never the key (sync sweep 10-15 #4: every split move
    // was refused here): the half must commit to the key the notice carries — and only the half is kept, as an invite's
    const linkOk = lp && lp.room === o.room && (lp.split ? !!lp.commit && lp.commit === (await keyCommit(o.mk).catch(() => '')) : lp.mk === o.mk)
    if (!linkOk) return { refused: 'the move\'s link does not match its room' }
    const govCfg = cfg || {}
    const authority = (govCfg.admins && (govCfg.admins.emails || []).length) || (govCfg.owners && (govCfg.owners.emails || []).length) || govCfg.forkAuthority
    // A CONFIDENTIAL move is refused BEFORE the person is asked (sync sweep, 10-18 #11: "Follow it there?" was asked, then refused)
    if (/[?#&]enc=1(?:[&#?]|$)/.test(String(o.link || ''))) return { refused: 'a confidential move is not available in a vault yet', code: 'vault_unsupported' }
    if (!authority && !held(o.room)) { // nobody in this room holds the move: the person decides
      const ok = await confirmWith({ title: titleOf(room).replace(/^this Space$/, 'This Space') + ' moved to a new Space', text: 'Someone in it moved it. Follow it there?', ok: 'Follow', cancel: 'Not now' }).catch(() => false)
      if (!ok) return { followed: false }
    }
    if (held(o.room)) return { room: o.room } // followed already
    if (lp.split) holdLink(worker, lp); else worker.postMessage({ t: 'remember', room: o.room, mk: o.mk }); seedIdentity(o.room)
    if (v.needsGovCheck) {
      const gv = await checkNewRoomGov(() => wop('getConfig', o.room), e.gov, o.room) // a failed read is retried, and is not a mismatch (emailFork.checkNewRoomGov)
      if (gv !== 'keeps') { await wcall({ t: 'forget', room: o.room }).catch(() => null); return gv === 'unreadable' ? { refused: 'the new room could not be read yet — try again', code: 'unreadable' } : { refused: 'the new room\'s owners or admins are not what the move declared' } }
    }
    const was = rooms.find((x) => x.room === room)
    rooms = [{ room: o.room, ...joinedMark(o.room), link: o.link, title: (was && was.title) || '', at: Date.now(), ...(lp.split ? { split: true } : {}) }, ...rooms]; saveRooms(); noteRoom(o.room).catch(() => {})
    emit({ ev: 'rooms', rooms: publicRooms() })
    return { room: o.room }
  }
  // ── the guest book: this vault's device in each EMAIL-GATED room it holds, so a move finds it (Space._announce's rule)
  const announced = new Set()
  async function announce(room) {
    const identity = sessionKeyId(), whoKey = room + '\n' + identity
    if (!held(room) || !identity || announced.has(whoKey)) return { announced: false }
    const cfg = await wop('getConfig', room).catch(() => null)
    if (!cfg || cfg.admission !== 'email') return { announced: false }
    // read back and announce again while the row (or the gate's record of it) is missing — two announces at once: the last wins
    const self = selfRow({ signPub: sdk.session.sign.pub })
    for (let i = 0; i < 3; i++) {
      const r = await wop('state', room, ROSTER_DOC).catch(() => null)
      if (!r || r.status !== 200 || sessionKeyId() !== identity || !held(room)) return { announced: false }
      const { roster, changed } = ensureSelf(r.state, self)
      if (!changed && !unseenIn(r.seen, self.id) && !entriesMissing(r.seen, self.id, room)) { announced.add(whoKey); return { announced: true } } // entries: one more announce per page, never retried
      const written = await wop('state', room, ROSTER_DOC, Array.isArray(r.state) ? roster : { people: roster }, '', 'member', r.v || 0).catch(() => null) // the shape the room already has (witbitz-sdk.js _announce says why)
      if (written?.status === 409) continue
      if (written?.status !== 200) return { announced: false }
      announcedIn(room, self.id)
      await new Promise((res) => setTimeout(res, 200 + Math.floor(Math.random() * 600)))
    }
    return { announced: false }
  }
  const titleOf = (room) => { const it = rooms.find((x) => x.room === room); return it && it.title ? '“' + it.title + '”' : 'this Space' }
  // TWO ROOMS IN ONE PROMPT are each named, titled or not (side sweep: builder-vault-kept-link-confirmation-omits-rooms): the vault makes
  // rooms and lanes with no title, and two "this Space" left the pair unidentified. A lane of a titled Space is named by it; else the id.
  const pairName = (room) => {
    const it = rooms.find((x) => x.room === room)
    if (it && it.title) return '“' + it.title + '”'
    const parent = it && it.lane && rooms.find((x) => x.room === it.lane)
    if (parent && parent.title) return 'your lane of “' + parent.title + '”'
    return 'the untitled ' + (it && it.lane ? 'lane ' : 'Space ') + String(room).slice(0, 40)
  }
  // the device whose index entry names its key (spk), on an account on the service: signed out THERE too (accountCall's signOut)
  const revokesAtService = (id) => { const b = sdk.backup, d = sdk.account._devices && sdk.account._devices[id]; return !!(d && typeof d.spk === 'string' && d.spk && b._v2 && b.service === 'account' && b.enabled) }
  const confirmCall = async (ns, m, args, room, kept = false) => {
    const a = args[0], q = {
      'portable.export': { title: 'Download this Space?', text: 'The unencrypted JSON file contains this Space’s conversation, attachments and settings.', ok: 'Download' },
      'backup.exportArchive': a === true && args[2] === 'clipboard' ? { title: 'Copy recovery keys?', text: 'Anyone with access to the clipboard can read these Spaces with their archives. Paste the keys into your password manager.', ok: 'Copy keys' } : a === true ? { title: 'Download recovery keys?', text: 'Anyone with these keys can read the archived conversations. Store this file separately from the archive.', ok: 'Download keys' } : { title: 'Download encrypted conversations?', text: 'The file contains the encrypted ledgers for this account. Download the keys separately to read them offline.', ok: 'Download' },
      'connections.detach': { title: 'Remove this connection?', text: 'Every Space that uses it stops being able to.', ok: 'Remove' },
      'usernames.claim': { title: 'Take the username @' + String(a || '').replace(/^@/, '').slice(0, 40) + '?', text: (args[1] && args[1].publish) ? 'It will be listed, so people can find you by it.' : 'It is yours until you release it.', ok: 'Take it' },
      'usernames.release': { title: 'Release your username?', text: 'Someone else may take it.', ok: 'Release' },
      'usernames.addAsUsername': a === false ? { title: 'Be added to Spaces by your email?', text: 'People who add you by email will add you by your email, and the other members will see it.', ok: 'Use my email' } : { title: 'Be added to Spaces as your @username?', text: 'People who add you by email add you by your @username instead, and the other members see the @username, not your email.', ok: 'Use my @username' },
      'siri.rotateKey': { title: 'Make a new Siri key?', text: 'The Shortcut stops working until you give it the new key.', ok: 'New key' },
      'siri.revoke': { title: 'Turn the Siri inbox off?', text: 'Siri stops delivering to every Space.', ok: 'Turn off' },
      'a2a.addPeer': { title: (args[1]?.reconnect || args[1]?.previousPeerId) ? 'Move this outside agent here and replace its previous pairing?' : 'Let the outside agent “' + String(a || '').slice(0, 40) + '” reach this lane?', text: (args[1] && args[1].job === true) ? 'An agent that takes jobs: it reports here and reads no answer — its reports are told to you.' : (kept || args[1]?.reply === 'auto') ? 'Its messages will be answered by the assistant on its own, without asking you.' : 'You approve every answer before it is sent.', ok: 'Allow' }, // a job agent reads no answers (sweep 10-25 #9)
      'a2a.stopJobAgent': { title: 'Disconnect this job agent?', text: 'Remove every pairing for ' + String(a || '').slice(0, 80) + ' on this account.', ok: 'Disconnect' },
      'a2a.revoke': { title: 'Turn outside agents off?', text: 'Every lane\'s card and every agent\'s token stop working.', ok: 'Turn off' },
      'backup.remove': { title: 'Remove ' + titleOf(a) + ' from your account?', text: 'It goes from every device that keeps this account.', ok: 'Remove' },
      'account.forget': { title: 'Remove ' + titleOf(a) + ' from your account?', text: 'It goes from every device that keeps this account.', ok: 'Remove' },
      // on the account service it is revoked at once, after the emailed code (accountCall's signOut, 94c06f12b); else it is marked in
      // the index — either way it forgets the account the next time it is online (sync sweep 11-22 #17: it said "at its next sync")
      'account.signOut': { title: 'Sign that device out of your account?', text: (revokesAtService(a) ? 'It is signed out of your account at once — we email you a code to confirm — and forgets ' : 'It forgets your account and ') + 'your Spaces the next time it is online.' + recoveryNotice(), ok: 'Sign out' },
      'backup.signOutOthers': { title: 'Sign out all your other devices?', text: 'Every other device forgets your account and its Spaces the next time it opens. This device stays signed in. We email you a code to confirm.' + recoveryNotice(), ok: 'Sign them out' },
      'backup.newRecoveryCode': { title: 'Make a new recovery code?', text: 'Your current code stops working, and every other device is signed out. We email you a code to confirm, then show the new recovery code once.', ok: 'New code' },
      // a move already under way resumes in ITS saved mode, whatever this call asks (sdkBackupV2.js migrate) — the words say what it will do
      // (side sweep 2026-11-28: a resumed emailed-code move promised that devices could join, then signed them out)
      'backup.migrate': (sdk.backup._s?.v2?.moving ? (sdk.backup._s.v2.moveMode === 'signed' || sdk.backup._s.v2.svc?.silent === 'moved') : a?.silent === true) ? { title: 'Move this account with its signing key?', text: 'Your Spaces and recovery code stay the same. Other eligible devices can join using their existing account keys.', ok: 'Move account' } : { title: 'Move to the new account service?', text: 'Your Spaces and recovery code stay the same. Other devices are signed out and can restore on the new service. This legacy backup has no account key, so it moves using email alone. After the move, you can enroll security keys if Advanced Backup is available on this service.', ok: 'Move account' },
      'cloudDevice.enroll': { title: 'Sign the cloud device in?', text: 'We email a code so this secure cloud device can sign in to this app’s account. No Space is handed over yet.', ok: 'Send code' },
      'cloudDevice.register': { title: 'Add the cloud device to your account?', text: 'Register its public device key on the account service. You can sign it out later from Your devices. We email a code to confirm.', ok: 'Add device' },
      'cloudDevice.setBuilds': { title: 'Update the cloud device’s secure builds?', text: 'The cloud device will follow this account’s accepted secure-build list and automatic-acceptance choice.', ok: 'Update' },
      'cloudDevice.forget': { title: 'Sign out the cloud device?', text: 'It forgets this app’s account and stops keeping its Spaces always on. The Spaces and their history stay.', ok: 'Sign out' },
      'alwaysOn.enable': { title: 'Keep this Space always on?', text: 'Give its current link to your attested cloud device so it can run schedules and answer here while your devices are away.' + (a && a.disconnectLanes ? ' Its private assistants will disconnect.' : ''), ok: 'Keep always on' },
      'alwaysOn.disable': { title: 'Stop keeping this Space always on?', text: 'The cloud device stops its schedules and linked assistants disconnect. The Space and history stay.', ok: 'Stop keeping' },
      'privateRoom.link': { title: 'Link this private room?', text: 'Messages from this Space can be copied into the selected room on your account. People in that room can read them.', ok: 'Link rooms' },
      'privateRoom.unlink': { title: 'Unlink this private room?', text: 'Both rooms stay in your account. New messages stop being copied between them.', ok: 'Unlink rooms' },
      // both rooms named from the vault's own list (side sweep 2026-11-28: every pair read the same)
      'keptAgent.link': { title: 'Link the kept assistant in ' + pairName(a) + '?', text: 'Your private assistant in ' + pairName(room) + ' can send it jobs you approve. The always-on Space ' + pairName(a) + ' reports results back through your private assistant’s agent door. Both credentials stay in this vault.', ok: 'Link assistants' },
      'keptAgent.unlink': { title: 'Disconnect these assistants?', text: 'The private assistant in ' + pairName(room) + ' and the kept assistant in ' + pairName(a) + ': both peer credentials and the connection are revoked. Rooms and history stay.', ok: 'Disconnect' },
      'backup.beginEmailMove': { title: 'Move your email to a new account?', text: 'Use this if you lost your recovery code and all your devices. After a waiting period you can start an empty account. Your old Spaces stay with the old account.', ok: 'Start email move' },
      'backup.finishEmailMove': { title: 'Create your new account?', text: 'Your address will move to an empty account. Keep the new recovery code shown on this device.', ok: 'Finish email move' },
      'backup.cancelPendingEmailMove': { title: 'Cancel this device’s email move?', text: 'The email address stays with the original account.', ok: 'Cancel move' },
      'backup.requestMoveTime': { title: 'Ask for more time on the email move?', text: 'The move waits until 30 days after it started, so you can recover your inbox. This can be done once and does not cancel the move.', ok: 'Ask for more time' },
      'backup.cancelEmailMove': { title: 'Cancel the email move?', text: 'We email a code to the account address. Proving you can read it cancels the move.', ok: 'Send code' },
      'invitations.resend': { title: 'Resend this Space’s invitation?', text: 'Send the current invitation to ' + String(a && (a.email || a.username) || 'this recipient').slice(0, 254) + '. This does not change who is admitted.', ok: 'Send invitation' },
      'backup.deleteAccount': { title: 'Delete your account?', text: 'Your account and its backup are deleted for good. Spaces only you used are deleted, with their messages and files; in Spaces you share, you leave. Your cloud computers are destroyed with every file on them. Every device is signed out — this one too: it forgets your Spaces. We email you a code to confirm.', ok: 'Delete' },
      // an MCP server's chosen tools may run WITHOUT asking (`auto`; the SDK's recommended ones when none are named) — the prompt
      // says so instead of "always with your approval" (sweep 10-24 #7)
      'connections.grant': { title: 'Let the assistant in ' + titleOf(room) + ' use ' + (conns.find((c) => c.id === (a && a.id ? a.id : a)) || {}).label + '?', text: (conns.find((c) => c.id === (a && a.id ? a.id : a)) || {}).mcp && !(args[1] && Array.isArray(args[1].auto) && !args[1].auto.length) ? 'It can use this server\'s tools — some may run without asking you (the ones marked so) — and never sees the secret.' : 'It can call it — always with your approval — and never sees the secret.', ok: 'Allow' },
    }[ns + '.' + m]
    if (q && !(await confirmWith({ cancel: 'Cancel', ...q }).catch(() => false))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
  }
  let askSeq = 0
  const asks = new Map()
  const askPage = (kind, data) => new Promise((res, rej) => {
    const id = ++askSeq
    const timer = setTimeout(() => { if (asks.delete(id)) rej(Object.assign(new Error('the page did not answer'), { code: 'vault_timeout' })) }, ASK_MS)
    asks.set(id, { res, rej, timer })
    toPage({ t: 'ask', id, kind, ...data })
  })
  // ── the BACKUP and the account INDEX: the vault's own (sdk.backup / sdk.account), over the Spaces this vault holds ─────
  // Every Space the vault holds is recorded (noteRoom); a room another device added comes in, one it dropped from the
  // account goes (fromBackup, after each sync). What the page sees is a VIEW — never a link, a key or the master secret.
  const accountView = () => {
    const b = sdk.backup, a = sdk.account
    const syncError = a.lastError || (lastKeepFailure?.owner === who() && lastKeepFailure?.master === b._s?.master ? lastKeepFailure?.error : null)
    return {
      enabled: b.enabled, format: b.format, service: b.service, deviceId: a.deviceId, // service: 'account' (the Witbitz account service) | 'legacy' | null
      rooms: b.rooms.map(({ room, kind, label, shared, laneOrigin, mintedFor, detachedLane, archived, pinned, lastOpenedAt }) => ({ room, kind, ...(detachedLane ? { detachedLane: true } : {}), ...(pinned ? { pinned: true } : {}), ...(label ? { label } : {}), ...(shared ? { shared } : {}), ...(laneOrigin ? { laneOrigin } : {}), ...(mintedFor ? { mintedFor } : {}), ...(archived ? { archived: true } : {}), ...(lastOpenedAt > 0 ? { lastOpenedAt } : {}), ...(a._keptMarks && a._keptMarks.has(room) ? { alwaysOn: true } : {}) })), // lastOpenedAt: read-only, as the direct SDK (side sweep: sdk-account-room-list-omits-recency)
      devices: a.devices, links: a.links, lastError: syncError ? { message: String(syncError.message || syncError).slice(0, 200), ...(typeof syncError.code === 'string' ? { code: syncError.code.slice(0, 60) } : {}), ...(Number.isInteger(syncError.status) ? { status: syncError.status } : {}) } : null,
      erasure: sdk.erasure.available,
      gated: !!b.gated, // a restore and deleting the account need the emailed code as well (sync sweep 11-09 #24)
    }
  }
  let privacyTimer = null, privacyRun = null, privacyEpoch = 0
  const queuePushPrivacy = (delay = 100) => {
    if (o.push !== true) return
    clearTimeout(privacyTimer)
    privacyTimer = setTimeout(async () => {
      if (privacyRun) await privacyRun.catch(() => {})
      await syncPushPrivacy().catch(() => {})
    }, typeof delay === 'number' ? delay : 100)
  }
  async function syncPushPrivacy() {
    if (o.push !== true || privacyRun || !sdk.backup.enabled) return privacyRun
    const s0 = sdk.backup._s, who0 = who(), epoch = privacyEpoch
    privacyRun = (async () => {
      const [blocks, locks] = await Promise.all([sdk.account.blocks.get(), sdk.account.chatLocks.get()])
      if (epoch !== privacyEpoch || sdk.backup._s !== s0 || who() !== who0) return
      await mirrorLockedRooms(liveLocks(locks).map((l) => l.kind === 'code' ? 'code:' + l.target : l.target), idb)
      if (vlock && !vlock.previewsAllowed()) { await idb.del(BLOCKS_SW_KEY); return }
      const cached = read(st, learnedBlocksKey, null)
      const active = new Set((blocks || []).filter(b => !b.gone && b.email).map(b => b.email))
      const learned = Object.create(null)
      if (cached?.account === who0) for (const email of active) {
        if (Array.isArray(cached.entries?.[email])) learned[email] = [...cached.entries[email]]
      }
      let incomplete = false
      if ((blocks || []).some((b) => b.email)) for (const r of rooms) {
        const book = await wop('state', r.room, ROSTER_DOC).catch(() => null)
        if (!book || book.status !== 200) { incomplete = true; continue }
        for (const [sid, p] of Object.entries(book.seen || {})) {
          const email = String(p?.email || '').trim().toLowerCase()
          if (active.has(email)) (learned[email] ||= []).push(r.room + '|' + sid)
        }
      }
      const tokens = await blockTokens(blocks || [], learned)
      if (epoch !== privacyEpoch || sdk.backup._s !== s0 || who() !== who0) return
      if (vlock && !vlock.previewsAllowed()) await idb.del(BLOCKS_SW_KEY)
      else {
        const entries = Object.fromEntries([...active].map(email => [email, [...new Set(learned[email] || [])].slice(-500)]))
        write(st, learnedBlocksKey, { account: who0, entries })
        await idb.set(BLOCKS_SW_KEY, tokens)
        if (incomplete) queuePushPrivacy(30_000)
      }
      if (epoch !== privacyEpoch || sdk.backup._s !== s0 || who() !== who0) return
    })().finally(() => { privacyRun = null })
    return privacyRun
  }
  if (o.push === true) { sdk.account.blocks.on('change', queuePushPrivacy); sdk.account.chatLocks.on('change', queuePushPrivacy) }
  const emitAccount = () => { handDownPushAcct().catch(() => {}); queuePushPrivacy(); emit({ ev: 'account', view: accountView() }) }
  // THE ACCOUNT PUSH TAG (spaceClient pushAcctField; sync sweep 11-16 #14 — as our apps' notifications.js handDownPushAcct): every
  // device of the account derives one secret from its INDEX room key, so a turn from one tickles none of the others and an approval
  // reminder finds them. Here the index key is this page's (sdkAccount indexRoomOf), so the secret — a one-way derivation — goes to
  // the key worker. Only in a vault that sends notifications.
  async function handDownPushAcct() {
    if (!vpush) return
    const b = sdk.backup, m = b && b.enabled && b._s && b._s.master
    const secret = m ? await pushAcctSecretOf((await sdk.account._where()).mk) : ''
    if (secret === pushAcctSecret) return
    pushAcctSecret = secret
    try { worker.postMessage({ t: 'setPushAcct', secret }) } catch { /* the replay sends it to the next one */ }
  }
  // § 8.8: a signed-out device's push address leaves every Space this vault holds (op pushdrop — keyless; as our vault's withdrawPush)
  async function withdrawPushEverywhere(endpoints) {
    const eps = (endpoints || []).filter((x) => typeof x === 'string' && /^https:\/\//.test(x))
    let failed = 0
    for (const e of eps) for (const { room } of rooms) { // temporary Spaces too: opening one registers there as well (side sweep: device-signout-prunes-only-listed-rooms)
      let ok = false
      try { const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pushdrop', room, subscription: { endpoint: e } }) }); ok = r.status === 200 } catch { ok = false }
      if (!ok) failed++
    }
    return failed === 0
  }
  // ONE BACKUP PER ACCOUNT (security review): kept under the signed-in email ('' while nobody is signed in), so a second
  // person signing in on this vault never sees, saves to or syncs the first one's backup — it holds their room links.
  // SEALED ON DISK (vaultAtRest.js): opened once at start into memory, each account's write sealed alone (another account's entry
  // is carried over as it is on disk — another tab's write); another tab's change is opened again from the storage event.
  let backupMem = backupsAtStart
  const backups = () => ({ ...backupMem })
  // ANOTHER TAB RESTORED THIS ADDRESS'S ACCOUNT (another master under the same email): this tab ADOPTS it, as our app reads the current
  //   master from storage at every check (roomSync.js syncOwnerGuard) — it kept syncing, and saving its backup, with the old master in
  //   memory (sync sweep 2026-12-06 … 12-09 P8). Only for the signed-in address, never during a sign-out.
  onStorageName((k) => { if (k === KEYS.backup) atRest.flushed().then(() => atRest.loadBackups(KEYS.backup)).then((b) => { backupMem = b; adoptPeerMaster() }, () => {}) })
  // hoisted, and safe before `backupMem` exists: the keep pass above calls it, and may run before startVault reaches this line
  function storedMaster (w) { try { const b = w ? backupMem[w] : null; return (b && b.master) || null } catch { return null } }
  function adoptPeerMaster () {
    const w = who()
    if (!w || wipeRun || peerSignedOut || storedMaster(w) === (sdk.backup._s?.master || null)) return
    // ⛔ THE KEPT VIEW TOO (sync sweep 2026-12-10, still open since 12-06, P8): this tab's copy of the kept views was read once into
    //   memory and is not read again on another tab's write — and a LEGACY view (kept before the owner marker) names no master, so the
    //   restored account's first pass here took the previous account's connections, Siri and outside agents for its own. Read again
    //   from disk (the other tab marked it superseded, or kept the restored account's own view), and a view naming no master superseded
    //   (vaultKeep.js peerRestoreKeep) — then the account as the other tab left it.
    const before = sdk.backup._s?.master || null, next = storedMaster(w)
    const invalidate = () => { const all = peerRestoreKeep(read(st, KEYS.keep, {}) || {}, w, before, next); if (all) write(st, KEYS.keep, all) }
    st.refresh(KEYS.keep).then(invalidate, invalidate).catch(() => {}).finally(() => {
      if (who() !== w || wipeRun || peerSignedOut || storedMaster(w) !== next || storedMaster(w) === (sdk.backup._s?.master || null)) return // moved on meanwhile: the later event adopts
      loadBackup() // the account as the other tab left it: its master, its index; a pass running under the old one stops at its next check
    })
  }
  let adopting = false
  let erasingHere = false // deleteAccount is running in this vault (its own sign-out is not announced twice)
  sdk.backup._restoreIdentity = () => JSON.stringify([privacyEpoch, who()])
  // ⛔ A RESTORE OF ANOTHER ACCOUNT UNDER THIS ADDRESS (vaultKeep.js supersedeKeep; sync sweep 12-01 … 12-08): seen here, where the
  //   backup state moves, not only by the kept view's owner marker — a view kept before that marker names none
  const noteMasterMove = (w, next) => { const all = supersedeKeep(read(st, KEYS.keep, {}), w, backupMem[w]?.master, next?.master); if (all) write(st, KEYS.keep, all) }
  sdk.backup.onState = (s) => { if (adopting) return; const w = who(), all = backups(); noteMasterMove(w, s); if (s) all[w] = s; else delete all[w]; backupMem = all; atRest.putBackup(KEYS.backup, w, s || null); emitAccount() }
  sdk.account._syncSettled = emitAccount
  sdk.account.onChange = () => { fromBackup(); emitAccount(); keepSoon(200) }
  // another device signed this one out of the ACCOUNT (its index): the same wipe as the v2 path and a sign-out here. `reason: 'erased'`
  // (the account was deleted) reaches the page — our hosted vault says "Your account is deleted" (sync sweep 11-22 #6)
  // while THIS vault deletes the account, its own erase may reach here too: deleteAccount tells the page once (sync sweep 2026-11-23: twice)
  sdk.account.onSignedOut = (e) => { if (erasingHere) return; const why = e && ['erased', 'moved'].includes(e.reason) ? e.reason : ''; const tell = () => emit({ ev: 'accountSignedOut', ...(why ? { reason: why } : {}) }); wipeSignedOut().then(tell, tell) }
  // ── THE WITBITZ ACCOUNT SERVICE (sdkBackupV2.js; account recovery v2, as our own apps since 2026-11-15): with a tenant, NEW accounts
  //    start there; an account already on the old store stays there; a restore asks it first. Its device keys: this origin's
  //    IndexedDB, one per account. A new recovery code is kept on disk (read back) before it is activated.
  const persistNow = async (state) => {
    const w = who()
    noteMasterMove(w, state)
    backupMem = { ...backupMem, [w]: state }
    await atRest.putBackup(KEYS.backup, w, state)
    const back = (await atRest.loadBackups(KEYS.backup))[w]
    // the WHOLE state, not its master and v2 (sync sweep 2026-12-06): a legacy state has no v2, so after a refused write an older copy of the
    // same account on disk (older rooms, savedVersion, tombstones) passed as the restore just saved
    if (!back || JSON.stringify(back) !== JSON.stringify(state)) return false
    // ON A PROTECTED DEVICE THE READ-BACK ABOVE IS MEMORY (protectedLocal's overlay answers it even when a full store refused the sealed
    // write): the disk itself must hold what was written (side sweep: builder-restore-success-before-local-save)
    // (only where the lock is offered — storage protection exists only there, and a vault without `lock` loads none of it)
    if (!o.storage && vlock) {
      const { protectedLocalActive, durableEntry } = await import('./protectedLocal.js') // vaultCoreLock.js's specifier: the same module
      if (protectedLocalActive()) { const v = localStorage.getItem(KEYS.backup); if (v == null || !(await durableEntry(KEYS.backup, v))) return false }
    }
    return true
  }
  sdk.backup._v2 = o.accountService === false ? null : accountService({ tenant: o.tenant, legacyRecovery: async email => {
    const session = sdk._session
    if (!session || who() !== email || typeof o.legacyRecovery !== 'function') return null
    const status = await sdk.account.sync()
    if (!status?.ok || status.signedOut || sdk._session !== session) return null
    const held = await o.legacyRecovery(email)
    return sdk._session === session ? held : null
  }, ...(typeof o.accountService === 'string' && o.accountService ? { base: o.accountService } : {}), fetch: (...a) => fetch(...a), keyStore: idbKeyStore('wbvault-acct'), persistNow, onRevoked: () => accountStatus(true), afterSignOut: (address) => { if (roomPass) roomPass.renewNow(address) },
    // THE CLOUD DEVICE STAYS through a sign-out of all other devices and a new recovery code (cloudDeviceStay.js): named by its own answer
    keptDevices: async () => (sdk.cloudDevice && typeof sdk.cloudDevice._ask === 'function' ? (await import('./cloudDeviceStay.js')).deviceToKeep((t, body) => sdk.cloudDevice._ask(t, body), who()) : []),
    afterKept: async () => { const [st, rp] = await Promise.all([import('./cloudDeviceStay.js'), import('./roomPass.js')]); return st.confirmStay((t, body) => sdk.cloudDevice._ask(t, body), async () => { const q = sdk.session && sdk.session.idToken ? rp.passRenewAsk(sdk.session.idToken) : ''; if (q && roomPass) await roomPass.answer(q) }) },
    // the endpoint once the subscription is KNOWN (vpush.ready) — not known within 15 s: undefined, and nothing is sent (Codex 11-16 #2)
    // the whole subscription too — its keys carry the email-move security notice to this device (sync sweep 12-04 O8)
    ...(vpush ? { pushSubscription: async () => ((await Promise.race([vpush.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))])) ? vpush.subscription() : undefined) } : {}),
    ...(vpush ? { pushEndpoint: async () => ((await Promise.race([vpush.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))])) ? ((e) => (e === undefined ? undefined : e || null))(vpush.endpoint()) : undefined), /* undefined = not known (on, but not loaded): nothing is sent (side sweep 2026-11-28) */ withdrawPush: withdrawPushEverywhere } : {}) }) // § 8.8, only where this vault sends notifications (sync sweep 11-16 #14)
  roomPass = makeRoomPassHolder({
    on: () => roomPassSwitchOn(st),
    note: (line) => { try { console.info('witbitz vault: ' + line) } catch { /* */ } }, // why a request went without a pass, at most once a while (roomPass.js makeNoter; sync sweep 2026-11-23: this vault said nothing)
    account: () => { const b = sdk.backup, s = b && b._s; return b && b._v2 && b.enabled && s && s.v2 && s.v2.svc && s.v2.svc.acct ? { id: s.v2.svc.acct, ask: (email, sessionPub) => b._v2.roomPass(b, email, sessionPub), onRevoked: () => accountStatus(true) } : null },
  })
  // …and it rides this vault's requests to the account's cloud device (sdkCloudDevice.js _ask; cloud-device/doorGate.mjs)
  sdk._cloudDevicePass = (name) => (roomPass ? roomPass.answer(name) : Promise.resolve({}))
  // § 8.5 THE STATUS CHECK: at launch, on a return to the foreground (at most daily), at once after a refusal as signed out. A device
  // signed out elsewhere (or whose account was deleted) forgets the account here: its backup, and the Spaces it listed.
  let statusRun = null, warnedEmailMove = ''
  function accountStatus(force = false) {
    const b = sdk.backup
    if (erasingHere || statusRun || !b._v2 || !b._s || !b._s.v2) return statusRun
    const was = b.enabled, statusState = b._s
    statusRun = b._v2.status(b, { force, onSignedOut: async (gone) => {
      void gone // every held Space goes, not only the ones the account listed (the old rule left a Space made since on this device)
      if (erasingHere) return
      await wipeSignedOut()
      emit({ ev: 'accountSignedOut' })
    } }).then(async (r) => {
      // a first code whose activation's answer was lost, adopted now: the account starts here as it does at launch (review)
      if (!was && b.enabled) { noteDeviceSpk(); sdk.account.start(); keepSoon(500); for (const x of rooms) await noteRoom(x.room) }
      // F-01: a new code that was SHOWN but never activated was just dropped — the person may have written it down (sync sweep
      // 11-16 #13; our apps' words, acctV2VaultWiring.js / acctV2Wiring.js). Not awaited: the check is not held by the card.
      if (r && r.pending === 'dropped') confirmWith({ title: 'Your new recovery code was not activated', text: 'The connection dropped before it was. Your PREVIOUS recovery code still works — make a new code again if you want to replace it.', ok: 'OK', cancel: 'Close' }).catch(() => {})
      if (r && r.move && b._s === statusState) {
        const mark = r.move.reset + '|' + r.move.ready_at
        if (warnedEmailMove !== mark) {
          warnedEmailMove = mark
          const current = () => { if (b._s !== statusState) throw Object.assign(new Error('the account changed'), { code: 'account_changed' }) }
          screenFor('emailMove').then((screen) => { current(); return screen && screen({ move: r.move, address: accountAddress(), moreTime: () => { current(); return b.requestMoveTime() }, cancelMove: async () => { current(); return b.cancelEmailMove({ getCode: await emailCodeAsker('cancel-email-move', accountAddress) }) } }) }).catch(() => { warnedEmailMove = '' })
        }
      } else if (r && r.state === 'active') warnedEmailMove = ''
    }).catch(() => null).finally(() => { statusRun = null; emitAccount() })
    return statusRun
  }
  try { if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') accountStatus() }) } catch { /* no document (a test) */ }
  // this device's key on the account service, into its own index entry (sdkAccount.js `spk`), so another device can sign it out there
  function noteDeviceSpk () {
    const b = sdk.backup, state = b._s, epoch = privacyEpoch
    if (typeof b._v2?.deviceSpk === 'function') b._v2.deviceSpk(b).then((k) => {
      if (k && b._s === state && epoch === privacyEpoch) sdk.account._spk = k
    }).catch(() => {})
  }
  let buildsOwner = who()
  function loadBackup() {
    if (buildsOwner !== who()) { sdk.builds._resetAccount(); buildsOwner = who() }
    sdk.account.stop(); sdk.account._spk = null; sdk.account._devices = {}; sdk.account._loc = null
    adopting = true; try { sdk.backup._adopt(backups()[who()] || null) } finally { adopting = false }
    if (sdk.backup.enabled) { noteDeviceSpk(); sdk.account.start(); keepSoon(500) }
    emitAccount()
    accountStatus()
  }
  loadBackup()
  { const t = setInterval(() => { if (sdk.backup.enabled) keepSoon(0) }, 60_000); if (t && t.unref) t.unref() } // the other devices' changes: as often as the index
  async function eraseKey() { try { return await sdk.erasure._key() } catch { return null } }
  async function backupRoom(it) {
    const p = linkParts(it.link)
    if (!p || p.room !== it.room || it.room.startsWith('tmp-')) return null
    let mk
    if (p.split) {
      mk = it.mk && await keyCommit(it.mk) === p.commit ? it.mk : (await sdk._openLink(it.link)).mk
      if (!mk || await keyCommit(mk) !== p.commit) throw new Error('Could not back up the key for this split Space')
    }
    let link = it.link
    if (it.enc && !/[?#&]enc=1(?:[&#?]|$)/.test(link)) {
      link += (link.includes('#') ? '&' : '#') + 'enc=1'
    }
    return { room: it.room, link, label: it.title, kind: it.lane ? 'lane' : 'space', shared: it.lane, ...(it.detachedLane ? { detachedLane: true } : {}), ...(mk ? { mk } : {}) }
  }
  async function noteRoom(room) {
    const it = rooms.find((x) => x.room === room); if (!it || !currentRoom(it)) return
    const epoch = privacyEpoch, link = it.link
    if (sdk.backup.enabled) {
      const entry = await backupRoom(it)
      if (epoch !== privacyEpoch || it.link !== link || !rooms.includes(it)) return
      if (entry) sdk.backup.add({ room, shareLink: entry.link, _sharedRoom: it.lane, _laneOrigin: it.laneOrigin, _mintedFor: it.mintedFor, _associationAt: it.associationAt, _detachedLane: it.detachedLane, _split: !!entry.mk, _mk: entry.mk }, { label: sdk.backup.rooms.find(x => x.room === room)?.label || it.title })
    }
    const k = await eraseKey() // the account's membership mark: another account's delete of this room is refused (sdkErase.js)
    if (k) wop('mark', room, await dropFor(k, room)).catch(() => null)
    sdk.erasure._seen({ room }) // and refile the erase list soon
  }
  // A ROOM THE PAGE OPENED (CALLS.opened — sync sweep 2026-12-10 P7): outside a vault every open records the visit (Witbitz._backedUp →
  // backup.add, at most once an hour: the account's `lastOpenedAt`). The vault listed its rooms and the page built a handle without
  // telling it, so a room reopened here never moved. The same hourly rule applies — checked first, so an open within the hour costs
  // nothing (noteRoom may read a split room's app half, and refiles the erase mark).
  async function noteOpened(room) {
    if (!sdk.backup.enabled) return
    const row = sdk.backup.rooms.find((x) => x.room === room)
    if (row && Date.now() - (Number(row.lastOpenedAt) || 0) < OPENED_AT_EVERY_MS) return
    await noteRoom(room)
  }
  async function purgeForgotten(room) {
    write(st, KEYS.pendingForget, [...pendingForget])
    const marked = JSON.parse(await st.durableItem(KEYS.pendingForget) || '[]')
    if (!marked.includes(room)) throw new Error('vault could not save the pending room removal')
    await saveRooms(true)
    await wcall({ t: 'forget', room })
    pendingForget.delete(room)
    write(st, KEYS.pendingForget, [...pendingForget])
    await st.flushed()
  }
  // a lane of a forgotten Space becomes a room of its own (as backup.remove) — this tab's drop AND another tab's (sync sweep 2026-12-04 O4: the second tab dropped only the Space, and its lane stayed pointing at it)
  const detachFrom = (room) => (r) => {
    if (r.lane !== room) return r
    const { lane, laneOrigin, ...rest } = r
    return { ...rest, ...(laneOrigin === 'minted' && !r.mintedFor ? { mintedFor: lane } : {}), detachedLane: true, associationAt: Math.max(Date.now(), Number(r.associationAt) || 0) }
  }
  async function dropRoom(room) {
    const mark = Date.now() + ':' + crypto.randomUUID()
    st.setItem(forgetPrefix + room, mark)
    if (forgetMark(room) !== mark) throw new Error('vault could not save the room removal')
    pendingForget.add(room)
    write(st, KEYS.pendingForget, [...pendingForget])
    // its private lanes stay as rooms of their own — never lanes of a Space this device no longer holds (as backup.remove, sdkBackup.js)
    rooms = rooms.filter(r => r.room !== room).map(detachFrom(room))
    emit({ ev: 'rooms', rooms: publicRooms() })
    streamGrants.delete(room)
    if (streaming.delete(room)) syncStream(worker, room, null)
    if (vpush) await vpush.drop(room).catch(() => {}) // off its notification list while the worker still holds its key
    await st.flushed()
    await purgeForgotten(room)
  }
  async function fromBackup() {
    if (pendingForget.size) await Promise.allSettled([...pendingForget].map(purgeForgotten))
    if (!sdk.backup.enabled) return
    const epoch = privacyEpoch, accountState = sdk.backup._s
    const inAccount = new Map((sdk.backup._s?.rooms || []).map((b) => [b.room, b]))
    let added = false
    for (const b of inAccount.values()) {
      if (pendingForget.has(b.room) || (forgetMark(b.room) && Number(b.at || 0) <= Number(forgetMark(b.room).split(':')[0]))) continue
      const p = linkParts(b.link); if (!p || p.room !== b.room) continue // a link that names another room is not taken in
      // a HELD room whose link this vault could not open from disk (its sealed key under a key it no longer has — vaultAtRest.js)
      // takes the account's: a key is never replaced by a link, but a room with none gets its own back
      const restoredMk = p.split && b.mk && await keyCommit(b.mk).catch(() => '') === p.commit ? b.mk : ''
      if (epoch !== privacyEpoch || accountState !== sdk.backup._s) return
      if (pendingForget.has(b.room) || (forgetMark(b.room) && Number(b.at || 0) <= Number(forgetMark(b.room).split(':')[0]))) continue
      const had = rooms.find((x) => x.room === b.room)
      if (had) {
        if (b.label && b.label !== 'Space' && b.label !== b.room && (!had.title || had.title === 'Space' || had.title === b.room) && !had.renamed) {
          had.title = b.label
          added = true
        }
        const heldAssociation = { ...had, kind: had.lane ? 'lane' : 'space', shared: had.lane }
        if (preferredAssociation(heldAssociation, b) === b) {
          const next = b.kind === 'lane' && b.shared !== had.room && !b.detachedLane ? b.shared : undefined
          const detached = !!b.detachedLane
          if (b.mintedFor && had.mintedFor !== b.mintedFor) { had.mintedFor = b.mintedFor; added = true }
          const origin = next && b.laneOrigin === 'minted' ? 'minted' : undefined
          if (had.laneOrigin !== origin) { if (origin) had.laneOrigin = origin; else delete had.laneOrigin; added = true }
          if (had.lane !== next || !!had.detachedLane !== detached || had.associationAt !== b.associationAt) {
            if (next) had.lane = next; else delete had.lane
            if (detached) had.detachedLane = true; else delete had.detachedLane
            if (b.associationAt) had.associationAt = b.associationAt; else delete had.associationAt
            added = true
          }
        }
        if (!had.enc && /[?#&]enc=1(?:[&#?]|$)/.test(b.link)) { had.enc = true; added = true }
        if (!had.link) { had.link = b.link; holdLink(worker, p); seedIdentity(b.room); added = true }
        if (restoredMk && had.link === b.link && had.mk !== restoredMk) {
          had.mk = restoredMk; worker.postMessage({ t: 'remember', room: b.room, mk: restoredMk }); added = true
        }
        continue
      }
      rooms.push({ room: b.room, ...joinedMark(b.room), link: b.link, ...(restoredMk ? { mk: restoredMk } : {}), title: b.label || '', at: Number(b.at) || 0, ...(b.mintedFor ? { mintedFor: b.mintedFor } : {}), ...(b.laneOrigin === 'minted' && b.shared && !b.detachedLane ? { laneOrigin: 'minted' } : {}), ...(b.associationAt ? { associationAt: b.associationAt } : {}), ...(b.detachedLane ? { detachedLane: true } : b.kind === 'lane' && b.shared ? { lane: b.shared } : {}), ...(/[?#&]enc=1(?:[&#?]|$)/.test(b.link) ? { enc: true } : {}), ...(p.split ? { split: true } : {}) })
      holdLink(worker, p)
      if (restoredMk) worker.postMessage({ t: 'remember', room: b.room, mk: restoredMk })
      seedIdentity(b.room); added = true
    }
    // a room the ACCOUNT dropped on another device (its tombstone is newer than this device's copy) is dropped here too
    const tomb = new Map(((sdk.backup._s && sdk.backup._s.tomb) || []).map((t) => [t.room, t.at]))
    for (const r of [...rooms]) if (!inAccount.has(r.room) && tomb.has(r.room) && tomb.get(r.room) >= (r.at || 0)) await dropRoom(r.room)
    if (added) { saveRooms(); pushEnclave(); emit({ ev: 'rooms', rooms: publicRooms() }) }
  }
  // THE EMAILED CODE the account service asks for, in the vault's own screen (screens.emailCode; ours when the builder's has none):
  // `purpose` words it; the screen resolves the code, or rejects (cancelled)
  const emailCodeAsker = async (purpose, address) => {
    const screen = await screenFor('emailCode')
    if (!screen) throw Object.assign(new Error('this vault has no email-code screen'), { code: 'no_screen' })
    return async () => { const c = await screen({ email: typeof address === 'function' ? address() : address, purpose }); if (!c) throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); return String(c).trim() }
  }
  const accountAddress = () => { const s = sdk.backup._s; return (s && s.v2 && s.v2.svc && s.v2.svc.address) || (s && s.email) || (signedIn() ? sdk.session.email : '') }
  // AFTER A SIGN-OUT, THE OFFER OF A NEW CODE — as our apps make it (acctV2UiCore.js offerNewCode; the 12-21 sync sweep, open since
  // 12-20: the builders' vault answered at once). A signed-out device that never reconnects keeps the account key that seals the list of
  // Spaces; only a new recovery code takes that away, and it signs out every other device — so it is offered, never done by itself.
  // Asked in the vault's own screens; the sign-out stands whatever happens here. → 'made' | 'declined' | 'failed' | undefined (not offered)
  const SIGNOUT_NEW_CODE = {
    one: 'If it was lost or stolen, it still holds the key to your list of Spaces: it could read the Spaces you join from now on and the invitations sent to you. A new recovery code locks it out of those too. Your old code stops working, every other device is signed out, and you write down the new code.',
    all: 'If one was lost or stolen, it still holds the key to your list of Spaces: it could read the Spaces you join from now on and the invitations sent to you. A new recovery code locks it out of those too. Your other devices are signed out already; your old code stops working and you write down the new one.',
  }
  // THE NEW CODE'S ACTIVATION, SAID IN THE VAULT (sync sweep 2026-12-22 P8, as our apps' acctV2UiCore.js makeNewCode): the code screen closes
  // at "I saved it" and the activation is sent after it, so when that failed only the calling page heard — a person could keep a code that
  // never became active. Now the vault says which it was (screens.notice, ours when the builder's has none). Rethrows the failure.
  const noticeWith = async (q) => { const s = await screenFor('notice'); if (s) return s(q); try { window.alert(q.text ? q.title + '\n\n' + q.text : q.title) } catch { /* */ } }
  const makeNewCode = async (b, show) => {
    let shown = false
    try {
      await b.newRecoveryCode({ getCode: await emailCodeAsker('newcode', accountAddress), showCode: (code) => { shown = true; return show({ code, account: accountAddress() }) } })
    } catch (e) {
      if (shown && !(e && e.code === 'cancelled')) {
        let words = null; try { words = (await import('./acctV2UiCore.js')).knownMessage(e) } catch { /* the plain words below */ }
        await noticeWith({ title: 'New recovery code not confirmed', text: words || 'The account service didn’t confirm the new recovery code, so it may not be active. Keep your current code as well, and try again in a moment.' }).catch(() => {})
      }
      throw e
    }
    await noticeWith({ title: 'Your new recovery code is active', text: 'Every other device is signed out. Keep the code you just saved — the old one no longer works.' }).catch(() => {})
  }
  const offerNewCode = async (done, which, epoch) => {
    const b = sdk.backup
    if (!b || b.service !== 'account' || typeof b.newRecoveryCode !== 'function') return undefined
    const show = await screenFor('recoveryCode'); if (!show) return undefined
    const go = await confirmWith({ title: done, text: SIGNOUT_NEW_CODE[which], ok: 'Make a new recovery code', cancel: 'Not now' })
    if (!go || epoch !== privacyEpoch) return 'declined'
    try {
      await makeNewCode(b, show)
      emitAccount(); return 'made'
    } catch (e) { return e && e.code === 'cancelled' ? 'declined' : 'failed' }
  }
  async function backupCall(m, args) {
    const b = sdk.backup
    if (m === 'beginEmailMove') {
      const epoch = privacyEpoch
      const email = accountAddress() || await (await emailCodeAsker('begin-email-move', ''))()
      const getCode = await emailCodeAsker('begin-email-move', email)
      if (privacyEpoch !== epoch) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
      return b.beginEmailMove({ email, getCode })
    }
    if (m === 'pendingEmailMove') return b.pendingEmailMove()
    if (m === 'cancelPendingEmailMove') return b.cancelPendingEmailMove({ getCode: await emailCodeAsker('cancel-email-move', accountAddress) })
    if (m === 'finishEmailMove') {
      const screen = await screenFor('recoveryCode')
      if (!screen) throw Object.assign(new Error('this vault has no recovery-code screen'), { code: 'no_screen' })
      const result = await b.finishEmailMove({ getCode: await emailCodeAsker('finish-email-move', accountAddress), showCode: code => screen({ code }) })
      noteDeviceSpk(); emitAccount()
      return result
    }
    if (m === 'exportArchive') {
      const { saveAccountArchive } = await import('./sdkExports.js')
      const epoch = privacyEpoch, generation = sdk._archiveGeneration, owner = who()
      const selection = args[1] === undefined ? null : new Set(Array.isArray(args[1]) ? args[1] : [])
      if (selection && (selection.size > 1000 || [...selection].some(id => typeof id !== 'string' || !id || id.length > 160))) throw Object.assign(new Error('Invalid room selection'), { code: 'invalid_argument' })
      const heldById = new Map(rooms.map(r => [r.room, r]))
      // a COPY of each record (sync sweep 2026-12-04 O21): a re-key in place rewrites the held record's link (relinkRoom), and the final
      // check compared that same record with itself — a key collected before the rotation was exported as current
      const selected = (selection ? [...selection].map(id => heldById.get(id) || { room: id }) : rooms.slice()).filter(r => !r.room.startsWith('tmp-')).map(r => ({ ...r }))
      return saveAccountArchive(selected, async (r, keysOnly, attachments) => {
        if (!r.link) return {}
        const parts = linkParts(r.link)
        const key = parts?.split ? (await backupRoom(r))?.mk : parts?.mk
        if (!key || keysOnly) return { key }
        const saved = await workerClient.exportSealed(r.room, null, { attachments }) // + the stored attachments, sealed (sdkExports.js)
        if (saved?.status !== 200) throw new Error('unavailable')
        return { key, ledger: saved.sealed, count: saved.count, attachments: saved.attachments }
      }, args[0] === true, () => epoch === privacyEpoch && generation === sdk._archiveGeneration && owner === who() && selected.every(r => !r.link || rooms.some(held => held.room === r.room && held.link === r.link)), args[2])
    }
    if (m === 'protectRecoveryEmail') {
      const email = signedIn() && sdk.session.email
      if (!email) throw Object.assign(new Error('Sign in with the recovery address first.'), { code: 'sign_in_required' })
      const screen = await screenFor('protectRecoveryEmail')
      if (!screen) throw Object.assign(new Error('the recovery-email screen is unavailable'), { code: 'no_screen' })
      await screen({ email, purpose: 'protectEmail', restore: ({ code }) => b.protectRecoveryEmail({ code }) })
      emitAccount()
      return { enrolled: true }
    }
    if (m === 'manageSecurityKeys') {
      const show = await screenFor('securityKeys')
      if (!show) throw Object.assign(new Error('this vault has no security-key screen'), { code: 'no_screen' })
      const address = accountAddress()
      await show({ actions: b._v2.securityKeyActions(b), address, getCode: await emailCodeAsker('security-keys', address) })
      return { closed: true }
    }
    if (m === 'migrate') {
      if (args[0]?.silent === true) { const r = await b.migrate({ silent: true }); emitAccount(); return r }
      if (!b._v2) throw Object.assign(new Error('this vault must name its tenant to move accounts'), { code: 'migration_unavailable' })
      if (b._s && b._s.v2 && b._s.v2.svc && b._s.v2.moving) { const r = await b.migrate(); emitAccount(); return r }
      const screen = await screenFor('restore')
      if (!screen) throw Object.assign(new Error('this vault has no recovery-code screen'), { code: 'no_screen' })
      const run = restoreBridge((q, getCode) => b.migrate({ code: q.code, getCode }))
      let result
      await screen({ email: accountAddress(), purpose: 'migrate', restore: async (q) => { result = await run(q) } })
      emitAccount(); return result
    }
    if (m === 'enable') {
      const recoveryCodeScreen = await screenFor('recoveryCode')
      if (!recoveryCodeScreen) throw Object.assign(new Error('this vault has no recovery-code screen'), { code: 'no_screen' })
      // ON THE ACCOUNT SERVICE the code is shown BEFORE it is activated (inside enable), after the emailed code; the account's
      // address is the signed-in one, or the person types it in the email-code screen
      let email = signedIn() ? sdk.session.email : ''
      let v2 = {}
      if (b._v2 && (!b._s || b._s.v2)) { // none yet, or one the service made whose first code did not go through (finished now)
        if (!email && !b._s) { const ask = await screenFor('emailCode'); email = ask ? String((await ask({ email: '', purpose: 'create' })) || '').trim() : ''; if (!email) throw Object.assign(new Error('cancelled'), { code: 'cancelled' }) }
        const getCode = await emailCodeAsker('create', () => accountAddress() || email)
        // THE SIGN-IN JUST MADE PROVES THE ADDRESS (sync sweep 2026-12-12 #21): offered once before a code is mailed, as the hosted app does
        if (signedIn() && email) getCode.choose = freshSignInChoose(() => sdk._session, { email, origin: globalThis.location?.origin, base: typeof o.accountService === 'string' ? o.accountService : undefined })
        v2 = { getCode, showCode: (code) => recoveryCodeScreen({ code, account: accountAddress() || email }) } // account: the user name the browser's password manager keeps the code under
      }
      // a TYPED address goes to the service only: never enrolled as the old store's gate if the service refuses this vault (review)
      const epoch = privacyEpoch
      const initialRooms = (await Promise.all(rooms.map(backupRoom))).filter(Boolean)
      if (epoch !== privacyEpoch) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
      const r = await b.enable({ initialRooms, ...(signedIn() ? { email: sdk.session.email } : {}), ...(email && !signedIn() ? { address: email } : {}), ...v2 })
      if (b.enabled) noteDeviceSpk() // its key into its index entry now, not at the next launch (sync sweep 11-22 #16): until then a Sign out elsewhere only marked the index
      if (b.service !== 'account') await recoveryCodeScreen({ code: r.code, account: accountAddress() || email })
      for (const x of rooms) await noteRoom(x.room)
      await b.save() // the old store: shown HERE, once; the page gets only that it is set up
      emitAccount()
      return { enabled: true }
    }
    if (m === 'restore') {
      const restoreScreen = await screenFor('restore')
      if (!restoreScreen) throw Object.assign(new Error('this vault has no restore screen'), { code: 'no_screen' })
      // the screen asks for the code (and, where the gate or the account service asks for it, the email and the emailed code) and
      // calls this; the account service's emailed code is asked through the same two calls (sdkBackupV2.js restoreBridge)
      const email = signedIn() ? sdk.session.email : ''
      let attemptedToken, restoredIdentity
      const run = restoreBridge((q, getCode) => {
        const session = sdk._session
        getCode.choose = async ({ action }) => {
          if (!session || attemptedToken === session.idToken) return null
          const proof = await restoreSignInProof(session, { action, email: q.email, origin: globalThis.location?.origin, base: typeof o.accountService === 'string' ? o.accountService : undefined })
          if (sdk._session !== session) throw Object.assign(new Error('the account changed during restore'), { code: 'account_changed' })
          if (proof) attemptedToken = session.idToken
          return proof
        }
        const identity = b._restoreIdentity()
        return b.restore({ code: q.code, email: q.email, ticket: q.ticket, emailCode: q.emailCode, ...(b._v2 ? { getCode } : {}) }).then(result => {
          if (identity !== b._restoreIdentity()) throw Object.assign(new Error('The account changed during recovery'), { code: 'account_changed' })
          restoredIdentity = identity
          return result
        })
      })
      await restoreScreen({ email, signInLabel: (o.googleSignIn === true || o.authBroker) ? 'Continue with Google or email' : 'Continue with email', signIn: async () => (await signIn()).email, restore: async (q) => { await run(q) } })
      if (!b.enabled || restoredIdentity !== b._restoreIdentity()) throw Object.assign(new Error('not restored'), { code: 'cancelled' })
      noteDeviceSpk() // as after enable (sync sweep 11-22 #16)
      await fromBackup()
      // read back from this device's storage before saying it is restored (side sweep 2026-11-28: a full store refused the write silently,
      // and the next launch asked for recovery again) — as a new recovery code is
      if (restoredIdentity === b._restoreIdentity() && !(await persistNow(JSON.parse(JSON.stringify(b._s))))) throw Object.assign(new Error('Your Spaces were recovered for now, but this device could not keep the account. Free some storage and restore again.'), { code: 'save_failed' })
      if (restoredIdentity !== b._restoreIdentity()) throw Object.assign(new Error('The account changed during recovery'), { code: 'account_changed' })
      emitAccount()
      accountStatus()
      return { rooms: accountView().rooms } // the rooms, as outside a vault (an array — a count made `.map` throw; sync sweep 11-09 #24); the view: no link, no key
    }
    if (m === 'remove') { b.remove(String(args[0] || '')); return {} }
    if (m === 'signOutOthers') { const epoch = privacyEpoch; await b.signOutOthers({ getCode: await emailCodeAsker('signout', accountAddress) }); emitAccount(); const newCode = await offerNewCode('Every other device is signed out', 'all', epoch); return { ok: true, ...(newCode ? { newRecoveryCode: newCode } : {}) } }
    if (m === 'cancelEmailMove') return b.cancelEmailMove({ getCode: await emailCodeAsker('cancel-email-move', accountAddress) })
    if (m === 'newRecoveryCode') {
      const recoveryCodeScreen = await screenFor('recoveryCode')
      if (!recoveryCodeScreen) throw Object.assign(new Error('this vault has no recovery-code screen'), { code: 'no_screen' })
      await makeNewCode(b, recoveryCodeScreen) // shown HERE, once — and its activation said here too
      emitAccount()
      return { ok: true }
    }
    // DELETE THE ACCOUNT — THIS DEVICE FORGETS IT AS A SIGN-OUT DOES (sync sweep 11-22 P7; the owner, 2026-11-22: "same way" as the app,
    // whose Delete my account wipes the device): it kept this device's Spaces and session, while a sign-out from elsewhere wiped them
    // THE WHOLE ERASE, as the app's Delete my account (the owner, 2026-11-24): the account on the service (an emailed code), then what it
    // left outside its rooms, the Spaces only it used deleted and the shared ones left, the username and directory entry, the filed list.
    // The keys are this vault's, so it runs here (sdkErase.js on the vault's own client). A step that failed keeps the device: run it again.
    if (m === 'deleteAccount') {
      const names = (args[0] && Array.isArray(args[0].names) ? args[0].names : []).map((n) => String(n || '').trim().slice(0, 80)).filter(Boolean).slice(0, 20)
      // the username, the directory entry and the Sentinel's records are released under the account's SIGN-IN: asked here first, on the
      // vault's own screen, and it must be this account's address
      let address = String(accountAddress() || '').trim().toLowerCase()
      if (!signedIn()) {
        // AN ACCOUNT MADE BEFORE ANY SIGN-IN is kept under no address here; signing in switches to the signed-in address's account
        // (loadBackup). The one being deleted is carried across: kept under the address it signed in as, and gone from the no-address slot.
        const held = sdk.backup.state, heldWho = who()
        await signIn()
        if (!address && signedIn()) address = String(sdk.session.email || '').trim().toLowerCase()
        if (held && sdk.backup.enabled && sdk.backup.state && sdk.backup.state.master !== held.master) throw Object.assign(new Error('vault: sign-in opened another account; nothing was deleted'), { code: 'account_changed' })
        if (held && signedIn() && who() !== heldWho && String(sdk.session.email || '').trim().toLowerCase() === address && !sdk.backup.enabled) {
          sdk.backup._adopt(held) // onState keeps it under who()
          await atRest.putBackup(KEYS.backup, heldWho, null); const all = backups(); delete all[heldWho]; backupMem = all
          if (sdk.backup.enabled) { noteDeviceSpk(); sdk.account.start() }
        }
      }
      if (!signedIn() || String(sdk.session.email || '').trim().toLowerCase() !== address) throw Object.assign(new Error('vault: sign in as ' + (address || 'this account') + ' to delete it'), { code: 'sign_in_required' })
      erasingHere = true; let rep
      try {
        if (b.gated && b.service !== 'account') {
          const screen = await screenFor('restore')
          if (!screen) throw Object.assign(new Error('this vault has no recovery-code screen'), { code: 'no_screen' })
          await screen({ email: address, restore: async (q) => { rep = await sdk.erasure.deleteAccount({ names, ...q }) } })
          if (!rep) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
        } else rep = await sdk.erasure.deleteAccount({ names, getCode: await emailCodeAsker('delete', accountAddress) })
        if (!rep.failed.length) await wipeSignedOut()
      } finally { erasingHere = false }
      const report = { deleted: rep.deleted, left: rep.left, lapsing: rep.lapsing, failed: rep.failed, account: rep.account, ...(rep.untouched ? { untouched: true } : {}) } // room ids and words: no key. untouched: the run stopped before deleting anything — no resume to offer (sync sweep 2026-12-08 #19)
      if (rep.failed.length) { emitAccount(); return { deleted: false, report } }
      emit({ ev: 'accountSignedOut', reason: 'erased' }); return { deleted: true, report }
    }
    if (m === 'save') {
      try { return await b.save() } catch (err) {
        if (err?.code !== 'backup_verification_required') throw err
        const screen = await screenFor('restore')
        if (!screen) throw err
        const account = b._s, email = account.email || accountAddress()
        let result
        await screen({ email, purpose: 'mergeBackup', restore: async proof => {
          if (b._s !== account) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
          result = await b.save(proof)
        } })
        if (!result) throw Object.assign(new Error('Backup verification cancelled'), { code: 'cancelled' })
        return result
      }
    }
    return b[m]()
  }
  const watchedSections = new Set() // the account sections the page has asked about: their changes are sent to it
  async function accountCall(m, args) {
    const a = sdk.account
    if (m === 'sync') { const r = await a.sync(); await fromBackup(); const kept = r?.signedOut || !who() || !sdk.backup.enabled ? { ok: true } : await keepSync().catch(() => null); emitAccount(); const view = accountView(); return { ok: !!(r?.ok && kept?.ok), rooms: view.rooms, devices: view.devices, ...(r && r.signedOut ? { signedOut: true } : {}) } }
    if (m === 'repairNames') {
      const epoch = privacyEpoch
      const healed = await a._repairNames(async ({ room }) => {
        if (!held(room) || epoch !== privacyEpoch) return null
        const [history, doc] = await Promise.all([
          readAllPages(since => wop('pollSealed', room, undefined, since)),
          wop('state', room, 'title').catch(() => null),
        ])
        if (epoch !== privacyEpoch || !held(room) || history.incomplete) return null
        return { entries: history.entries, doc }
      })
      if (healed && epoch === privacyEpoch) await fromBackup()
      emitAccount()
      return healed
    }
    if (m === 'previewEmptySpaces' || m === 'removeEmptySpaces') {
      // the WHOLE selection is checked before anything is scanned or asked (sync sweep 2026-12-18 #11): a malformed one is refused, as the
      // direct SDK refuses it — its valid part was removed here
      if (m === 'removeEmptySpaces' && (args[0]?.confirm !== true || !validSelection(args[0]?.rooms))) throw Object.assign(new Error('Select empty Spaces to remove'), { code: 'confirmation_required' })
      const epoch = privacyEpoch, base = sdk._emptySpaceHooks()
      const hooks = { ...base,
        rooms: () => base.rooms().filter(r => held(r.room)),
        keep: room => base.keep(room) || rooms.some(r => r.room === room && r.lane || r.lane === room),
        read: async room => {
          if (!held(room) || epoch !== privacyEpoch) return null
          const config = await wop('getConfig', room, { plainMark: true })
          if (epoch === privacyEpoch && held(room) && (config?.help || config?.lane || config?.bridge)) return { excluded: true }
          const history = await readAllPages(since => wop('poll', room, undefined, since))
          return epoch === privacyEpoch && held(room) && config && !config.help && !config.lane && !config.bridge && history.status === 200 && !history.incomplete ? { config, entries: history.entries, etag: history.etag, selfEntries: await ownAdmissionEntries(config, signedIn() && sdk.session.email, () => wop('state', room, ROSTER_DOC), () => signedInRoomTags(sdk._client, room, sdk.session?.idToken)), selfHash: signedIn() ? await memberHash(sdk.session.email, room) : null } : null
        },
        forget: async room => { if (epoch === privacyEpoch && held(room)) { await base.forget(room); await dropRoom(room) } },
      }
      let unreadable = 0
      const found = await findEmptySpaces({ onUnreadable: () => { unreadable++ } }, hooks)
      if (m === 'previewEmptySpaces') return args[0]?.detailed === true ? { rooms: found, unreadable } : found
      const options = args[0]
      if (options?.confirm !== true || !Array.isArray(options.rooms)) throw Object.assign(new Error('Select empty Spaces to remove'), { code: 'confirmation_required' })
      const selected = found.filter(r => options.rooms.includes(r.room))
      if (selected.length) {
        const ok = await confirmWith({ title: 'Remove ' + selected.length + ' empty Spaces?', text: 'Spaces you created will be deleted on the server. Other Spaces will be removed only from your account.\n\n' + selected.map(r => r.title + ' (' + r.room + ')').join('\n'), ok: 'Remove Spaces', cancel: 'Cancel' })
        if (!ok || epoch !== privacyEpoch) throw Object.assign(new Error('Removal cancelled'), { code: 'cancelled' })
      }
      const report = await removeEmptySpaces(selected, hooks)
      const scanned = new Set(selected.map(r => r.room))
      for (const r of hooks.rooms()) if (options.rooms.includes(r.room) && !scanned.has(r.room)) report.kept.push({ title: r.title, why: 'could not confirm it is still empty and only yours' })
      return report
    }
    if (m === 'listDevices') return a.listDevices()
    if (m === 'signOutDevice' || (m === 'signOut' && String(args[0]).startsWith('service:'))) {
      const epoch = privacyEpoch, id = args[0]
      const row = (await a.listDevices()).find(d => d.id === id && !d.current)
      if (!row || epoch !== privacyEpoch) throw Object.assign(new Error('Choose another device on this account'), { code: 'unknown_device' })
      const ok = await confirmWith({ title: 'Sign out ' + (row.name || 'this device') + '?', text: 'It clears its local data the next time it comes online.' + recoveryNotice(), ok: 'Sign out', cancel: 'Cancel' })
      if (!ok || epoch !== privacyEpoch) throw Object.assign(new Error('Device sign-out cancelled'), { code: 'cancelled' })
      const result = await a.signOutDevice(id, { getCode: await emailCodeAsker('signout', accountAddress) })
      emitAccount()
      const newCode = row.spk ? await offerNewCode((row.name || 'That device') + ' is signed out', 'one', epoch) : undefined // revoked at the account service: the offer (offerNewCode)
      return newCode && result && typeof result === 'object' ? { ...result, newRecoveryCode: newCode } : result
    }
    if (m === 'start') { a.start(args[0] || {}); return {} }
    if (m === 'section') { // one of the account's optional sections, run here on the vault's account; only its own calls (get / set / remove / merge)
      const [name, op, ...rest] = args, all = a._sections || {}
      const sec = typeof name === 'string' && Object.prototype.hasOwnProperty.call(all, name) ? all[name] : null
      if (!sec || !sec._calls.includes(op)) throw Object.assign(new Error('vault: account.' + String(name).slice(0, 20) + '.' + String(op).slice(0, 20) + ' is not available to the page'), { code: 'vault_refused' })
      if (!watchedSections.has(name)) { watchedSections.add(name); sec.on('change', (value) => emit({ ev: 'accountSection', section: name, value })) } // another device's change reaches the page
      let result
      // the page's chatLocks.value follows every call, a refused or cancelled one too: a preview's sync or a wrong PIN's try changed it
      // (sync sweep 11-27 P7) — never another account's
      const shown0 = sdk.backup._s, shownEpoch = privacyEpoch
      try {
        if (name === 'chatLocks' && op === 'deleteAll') {
          // THE PAGE'S SCOPE (sync sweep 2026-12-13 #3): its options were dropped — deleteAll({ lockIds: [one] }) asked the person to
          // delete EVERY locked Space and Code session. The plan is narrowed by them exactly as the SDK narrows it (ChatLocks
          // _scopeDeleteAll; assistants of the kept Spaces default to the confirmation, which names them), and the confirmation
          // covers only that.
          const opts = rest[0], scoped = !!(opts && opts.lockIds)
          sec._scopeDeleteAll({ targets: [], privateAssistants: [] }, opts) // a malformed option fails before anything is read or asked
          const owner = sdk.backup._s, epoch = privacyEpoch, { targets: locks, privateAssistants: assistants } = sec._scopeDeleteAll((await sec._shownPlan(opts)).plan, opts, { assistantsByDefault: true }) // what the page's previewDeleteAll showed, not a fresh look (sync sweep 2026-12-14 #7)
          if (!locks.length) return []
          const lockedRooms = new Set(locks.filter(l => l.kind === 'room').map(l => l.target))
          const extra = assistants.length ? ' Their private assistants will also be removed: ' + assistants.map(r => r.title || r.room).join(', ') + '.' : ''
          const roomCount = lockedRooms.size
          const confirmed = await confirmWith({ title: scoped ? 'Delete ' + locks.length + ' locked chat' + (locks.length === 1 ? '' : 's') + '?' : 'Delete all locked chats?', text: 'Remove ' + roomCount + ' locked Spaces from this account and delete ' + (locks.length - roomCount) + ' Code sessions on their computers? Forgetting a Space leaves its sealed messages on the server. Independently linked rooms keep their copies.' + extra, ok: scoped ? 'Delete' : 'Delete all', cancel: 'Cancel' })
          if (!confirmed) throw Object.assign(new Error('Cancelled'), { code: 'cancelled' })
          if (epoch !== privacyEpoch || owner !== sdk.backup._s) throw Object.assign(new Error('The account changed.'), { code: 'account_changed' })
          result = await sec._deleteTargets(locks, owner, async (kind, room) => {
            if (epoch !== privacyEpoch) throw new Error('Account changed')
            if (kind === 'room' && held(room)) await dropRoom(room)
          }, assistants.map(r => r.room))
          if (epoch === privacyEpoch && owner === sdk.backup._s) await fromBackup()
        } else {
          result = await sec[op](...rest.slice(0, 1))
        }
      } finally {
        if (name === 'chatLocks' && shownEpoch === privacyEpoch && shown0 === sdk.backup._s) emit({ ev: 'accountSection', section: name, value: sec.value })
      }
      if (name === 'blocks' || name === 'chatLocks') {
        // A refresh already in flight may have read the list before this change.
        if (privacyRun) await privacyRun.catch(() => {})
        await syncPushPrivacy().catch(() => queuePushPrivacy(30_000))
      }
      return result
    }
    if (m === 'usage') { const o = args[0] && typeof args[0] === 'object' ? args[0] : {}; return a.usage(o.month !== undefined ? { month: o.month } : {}) } // folded with the vault's usage key, which the page never holds
    if (m === 'stop') { a.stop(); return {} }
    if (m === 'forget') { const room = String(args[0] || ''); a.forget(room); if (held(room)) await dropRoom(room); await fromBackup(); emitAccount(); return {} }
    if (m === 'noteLink' || m === 'dropLink') { // a link between two lanes THIS vault holds — any other pair is not the page's to record
      const x = String(args[0] || ''), y = String(args[1] || '')
      if (!held(x) || !held(y)) throw Object.assign(new Error('vault: this vault holds no such lanes'), { code: 'not_in_vault' })
      // ⛔ THE SAVED LINK'S REVISION (sync sweep 2026-12-11 #23): the page's old handle dropped the pair unconditionally — a replacement link
      //   made on another device was removed by it. noteLink answers the saved link's time, the page keeps it on its handle, and dropLink
      //   passes it back: a saved link newer than that is a replacement and stays (sdkAccount _dropLink, as the direct SDK compares it).
      const savedAt = () => { const l = ((a._backup && a._backup._s && a._backup._s.links) || []).find((l) => (l.a === x && l.b === y) || (l.a === y && l.b === x)); return l && !l.removed && Number.isFinite(l.at) ? l.at : undefined }
      if (m === 'noteLink') { a._noteLink(x, y, Number.isFinite(+args[2]) ? +args[2] : undefined); emitAccount(); return { at: savedAt() } }
      a._dropLink(x, y, Number.isFinite(+args[2]) ? { _linkAt: +args[2] } : null)
      emitAccount(); return {}
    }
    // archive / rename / signOut — the index is written soon after. signOut takes the DEVICE only: a page passed `reason: 'erased'`
    // behind the confirm and the other device was told its account was deleted (sync sweep 11-22 P7)
    if (m === 'signOut') a.signOut(args[0]); else a[m](...args)
    // SIGN OUT AT THE SERVICE TOO (our app's revokeAtService; sync sweep 11-19 P8): marking the index alone left the device signed in to
    // the account service until it next synced. A device whose entry names its key (spk) is revoked there as well — the email code first.
    if (m === 'signOut') {
      const b = sdk.backup, d = a._devices && a._devices[args[0]]
      if (revokesAtService(args[0])) {
        try { const epoch = privacyEpoch; await b._v2.signOutDevice(b, { spk: d.spk, getCode: await emailCodeAsker('signout', accountAddress) }); emitAccount(); const newCode = await offerNewCode((d.label || d.name || 'That device') + ' is signed out', 'one', epoch); return { revoked: true, ...(newCode ? { newRecoveryCode: newCode } : {}) } }
        catch (e) { emitAccount(); return { revoked: false, error: String((e && e.code) || 'failed').slice(0, 40) } } // marked in the index: it signs out at its next sync
      }
    }
    emitAccount()
    return {}
  }
  async function account(ns, m, ...args) {
    const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k)
    const spec = own(ACCOUNT_CALLS, ns) && own(ACCOUNT_CALLS[ns], m) ? ACCOUNT_CALLS[ns][m] : null
    if (!spec) throw Object.assign(new Error('vault: ' + String(ns).slice(0, 20) + '.' + String(m).slice(0, 30) + ' is not available to the page'), { code: 'vault_refused' })
    // the account service's own calls: refused BEFORE the person is asked to confirm (sync sweep 11-16 #15 — they confirmed, then
    // met not_on_service)
    if (ns === 'backup' && SERVICE_CALLS.has(m) && !(sdk.backup._v2 && sdk.backup.service === 'account' && sdk.backup.enabled)) throw Object.assign(new Error('witbitz: this call is for an account on the Witbitz account service, in a vault that names its tenant (wb.backup.service === \'account\')'), { code: 'not_on_service' })
    if (ns === 'cloudDevice' && m === 'register' && !(sdk.backup._v2 && sdk.backup.service === 'account' && sdk.backup.enabled)) throw Object.assign(new Error('register the cloud device from an account on the account service'), { code: 'not_on_service' })
    // AN OFFLINE COPY ONLY EVER GOES TO A FILE OR, FOR THE KEYS, THE CLIPBOARD (the offline-copy review 2026-12-15, B1): `'return'` hands
    // the file's text to the caller — for a page that is the recovery keys of every Space. Refused here, before the person is asked.
    if (ns === 'backup' && m === 'exportArchive' && args[2] !== undefined && args[2] !== 'download' && !(args[2] === 'clipboard' && args[0] === true)) throw Object.assign(new Error('witbitz: a vault saves an offline copy as a download (or the keys to the clipboard) — never back to the page'), { code: 'invalid_argument' })
    if (spec.confirm) {
      const epoch = privacyEpoch, owner = who(), account = sdk.backup._s
      await confirmCall(ns, m, args)
      if (epoch !== privacyEpoch || owner !== who() || account !== sdk.backup._s) throw Object.assign(new Error('the account changed during confirmation'), { code: 'account_changed' })
    }
    if (ns === 'cloudDevice' && (m === 'enroll' || m === 'register')) return sdk.cloudDevice[m]({ getCode: await emailCodeAsker('cloud-device', accountAddress) })
    if (ns === 'backup') return backupCall(m, args)
    if (ns === 'account') return accountCall(m, args)
    if (ns === 'invite' && m === 'collect') return inviteCollect()
    if (ns === 'siri' && m === 'shortcut') return siriShortcut()
    if (ns === 'siri' && m === 'showKey') {
      const s = sdk.siri.shortcut
      if (!s.key) throw Object.assign(new Error('no Siri key yet — enable Siri in a Space first'), { code: 'no_key' })
      const siriKeyScreen = await screenFor('siriKey')
      if (!siriKeyScreen) throw Object.assign(new Error('this vault has no Siri key screen'), { code: 'no_screen' })
      await siriKeyScreen({ key: s.key, endpoint: s.endpoint })
      return { shown: true }
    }
    const callEpoch = privacyEpoch, callOwner = who()
    const r = ns === 'connections' && m === 'spacesUsing'
      ? await spacesUsingConnection(args[0], rooms.map(r => ({ room: r.room, shared: r.lane })), room => wop('getConfig', room, { plainMark: true }))
      : await sdk[ns][m](...args)
    if (callEpoch !== privacyEpoch || callOwner !== who()) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
    if (ns === 'connections' && m === 'spacesUsing' && !sdk.backup.enabled) r.incomplete = true
    if (ns === 'connections' && (m === 'attach' || m === 'finishConnect' || m === 'attachMcp' || m === 'finishMcp') && r && r.id) { conns = [{ id: r.id, label: r.label || '', host: r.host || '', callKey: r.callKey, account: r.account || '', ...(r.provider ? { provider: r.provider } : {}), ...(r.mcp ? { mcp: true } : {}), ...hookOf(r) }, ...conns.filter((c) => c.id !== r.id)]; await connectionChange(r.account || await sdk._account(), r.id, false); saveConns(); await adoptPending([r], r.account || await sdk._account()); return pub(r) }
    if (ns === 'connections' && m === 'detach') { saveA2A(); if (r?.removed?.length) emit({ ev: 'a2aChanged', removed: r.removed }); const acct = await sdk._account(); if (callEpoch !== privacyEpoch || callOwner !== who()) throw Object.assign(new Error('The account changed'), { code: 'account_changed' }); await connectionChange(acct, String(args[0] || ''), true); conns = conns.filter((c) => c.id !== String(args[0] || '')); saveConns() }
    // GRANTABLE HERE (sync sweep 11-13 P7): the Sentinel lists every connection the account has, but a grant needs its callKey,
    // which only this vault's list holds (attached here, or kept from another device with the backup on) — the rest refuse
    // with not_in_vault. Each says which it is, so the page offers to grant only what will work.
    if (ns === 'connections' && m === 'list' && Array.isArray(r)) {
      const acct = await sdk._account()
      if (callEpoch !== privacyEpoch || callOwner !== who()) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
      await adoptPending(r, acct) // a key whose attach answer was lost, now listed (#5)
      // MOVE 3: the old-form ones whose key this vault holds are locked under it (connWrap.js) — once a launch, in the background
      if (!_lockedOnce && r.some((x) => x && x.locked === false)) { _lockedOnce = true; sdk.connections.lock(Object.fromEntries(conns.filter((c) => c.account === acct && c.callKey).map((c) => [c.id, c.callKey]))).catch(() => { _lockedOnce = false }) }
      return r.map((x) => (x && typeof x === 'object' ? { ...x, grantable: conns.some((c) => c.id === x.id && c.account === acct) } : x))
    }
    if (ns === 'siri') { saveSiri(); emit({ ev: 'siri', siri: siriShortcut() }); if (m === 'rotateKey') return siriShortcut() }
    if (ns === 'a2a') saveA2A()
    return r
  }
  async function roomAccount(room, ns, m, ...args) {
    const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k)
    const spec = own(ROOM_ACCOUNT_CALLS, ns) && own(ROOM_ACCOUNT_CALLS[ns], m) ? ROOM_ACCOUNT_CALLS[ns][m] : null
    if (!spec) throw Object.assign(new Error('vault: space.' + String(ns).slice(0, 20) + '.' + String(m).slice(0, 30) + ' is not available to the page'), { code: 'vault_refused' })
    if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
    if (ns === 'keptAgent' && (typeof args[0] !== 'string' || !held(args[0]))) throw Object.assign(new Error('vault: this vault must hold both assistants'), { code: 'not_in_vault' })
    if (ns === 'keptAgent' && (!rooms.find((x) => x.room === room).lane || rooms.find((x) => x.room === args[0]).lane)) throw Object.assign(new Error('link a private lane and a kept Space'), { code: 'invalid_argument' })
    let c = null
    if (ns === 'connections' && m === 'grant') {
      const id = String(args[0] && typeof args[0] === 'object' ? args[0].id : args[0] || '')
      const acct = await sdk._account()
      c = conns.find((x) => x.id === id && x.account === acct) // only this account's own connections
      if (c && typeof c.mcp !== 'boolean') {
        const owner = who(), epoch = privacyEpoch
        const listed = await sdk.connections.list()
        if (owner !== who() || epoch !== privacyEpoch) throw Object.assign(new Error('the account changed'), { code: 'account_changed' })
        if (!listed.some(row => row.id === id)) throw Object.assign(new Error('connection no longer attached'), { code: 'not_in_vault' })
        await adoptPending(listed, acct)
        if (owner !== who() || epoch !== privacyEpoch) throw Object.assign(new Error('the account changed'), { code: 'account_changed' })
        c = conns.find(x => x.id === id && x.account === acct)
      }
      if (!c) throw Object.assign(new Error('vault: no connection ' + id.slice(0, 40) + ' attached in this vault'), { code: 'not_in_vault' })
    }
    if (ns === 'a2a' && (m === 'setReply' || (m === 'addPeer' && args[1]?.reply === 'auto'))) {
      const sp = roomSpace(room)
      try { await assertNotKept(sp) } finally { sp.close() }
    }
    if (ns === 'a2a' && m === 'setReply' && args[1] === 'auto') await confirmWith({ title: 'Let the assistant answer this agent on its own?', text: 'Its answers will go without asking you.', ok: 'Allow', cancel: 'Cancel' }).then((ok) => { if (!ok) throw Object.assign(new Error('cancelled'), { code: 'cancelled' }) })
    if (spec.confirm) {
      const epoch = privacyEpoch, owner = who()
      let kept = false
      if (ns === 'a2a' && m === 'addPeer' && !rooms.find((r) => r.room === room)?.lane) {
        const sp = roomSpace(room)
        try { kept = await isKeptSpace(sp) } finally { sp.close() }
      }
      if (ns === 'privateRoom' && m === 'link') {
        const source = rooms.find(r => r.room === room && currentRoom(r)), target = rooms.find(r => r.room === args[0] && currentRoom(r))
        if (!source || !target) throw Object.assign(new Error('Open both rooms in this vault first.'), { code: 'not_in_vault' })
        const label = r => (r.title || r.room) + ' (' + (r.enc ? 'confidential' : 'standard') + ')'
        const downgrade = source.enc && !target.enc
        if (downgrade && args[1]?.allowStandardDestination !== true) throw Object.assign(new Error('Confirm the standard destination before linking.'), { code: 'tier_mismatch' })
        const ok = await confirmWith({ title: 'Link these rooms?', text: 'Messages from ' + label(source) + ' can be copied to ' + label(target) + '. People in that room can read them.' + (downgrade ? ' Witbitz servers and the regular model provider can read the copied messages, including messages from other members.' : ''), ok: 'Link rooms', cancel: 'Cancel' })
        if (!ok) throw Object.assign(new Error('Link cancelled'), { code: 'cancelled' })
      } else await confirmCall(ns, m, args, room, kept)
      if (epoch !== privacyEpoch || owner !== who() || !held(room)) throw Object.assign(new Error('the account or room changed during confirmation'), { code: 'account_changed' })
    }
    if (ns === 'connections' && m === 'grants') {
      const epoch = privacyEpoch, owner = who(), sp = roomSpace(room)
      try {
        const result = await sp.connections.grants()
        if (epoch !== privacyEpoch || owner !== who() || !held(room)) throw Object.assign(new Error('the account changed'), { code: 'account_changed' })
        return result
      } finally { sp.close() }
    }
    if (ns === 'a2a') return laneA2A(room, m, args)
    const sp = roomSpace(room)
    try {
      if (ns === 'roster' && m === 'sessionRole') return sessionRole(sp, await sp._gateConfig({ fresh: true, plainMark: true }))
      if (ns === 'roster' && (m === 'isOwner' || m === 'isAdmin')) return sp[m](args[0])
      if (ns === 'roster' && m === 'directPeer') return await sp.directPeer()
      if (ns === 'roster') return await (m === 'list' ? sp.roster() : sp.admission())
      if (ns === 'portable') {
        const { saveRoomExport } = await import('./sdkExports.js')
        const epoch = privacyEpoch, it = held(room) && rooms.find((r) => r.room === room)
        const earlierKeys = Object.fromEntries(rooms.filter((r) => currentRoom(r) && r.room !== room).map((r) => [r.room, 'held'])) // the worker reads each with its own key
        return await saveRoomExport(sp, it?.enc ? 'enclave' : 'standard', () => epoch === privacyEpoch && !!held(room), it?.title || '', earlierKeys)
      }
      if (ns === 'privateRoom') {
        const target = rooms.find(r => currentRoom(r) && r.room === args[0])
        if (!target || !held(target.room)) throw Object.assign(new Error('The selected room is unavailable.'), { code: 'not_in_vault' })
        if (target.lane && target.lane !== room) throw Object.assign(new Error('The room is already linked elsewhere.'), { code: 'already_linked' })
        const other = roomSpace(target.room), epoch = privacyEpoch
        try {
          const result = await sp._privateRoomChange(other, m === 'unlink', args[1]?.allowStandardDestination === true)
          if (epoch !== privacyEpoch || !rooms.includes(target)) throw Object.assign(new Error('The account changed.'), { code: 'account_changed' })
          const entry = sdk.backup.rooms.find(r => r.room === target.room)
          if (m === 'unlink') { delete target.lane; target.detachedLane = true }
          else { target.lane = room; delete target.detachedLane }
          if (entry?.mintedFor) target.mintedFor = entry.mintedFor
          if (entry?.laneOrigin === 'minted') target.laneOrigin = 'minted'; else delete target.laneOrigin
          target.associationAt = entry?.associationAt || entry?.at || Date.now()
          await saveRooms(true)
          emit({ ev: 'rooms', rooms: publicRooms() })
          return result
        } finally { other.close() }
      }
      if (ns === 'keptAgent') {
        const kept = roomSpace(args[0])
        try { return m === 'link' ? await sp.linkKept(kept, args[1] || {}) : await sp.unlinkKept(kept, args[1]) }
        finally { kept.close() }
      }
      if (ns === 'invitations') {
        await sp._gateConfig() // heal a stale worker key before reading the vault's current link
        const it = rooms.find((x) => x.room === room)
        if (it.detachedLane) sp._detachedLane = true // a detached lane is still one member's room: no invitation with its saved link (side sweep: sdk-resend-forgets-private-lane-status)
        sp.shareLink = it.link
        sp._title = it.title ? { title: it.title } : null
        return await sp.resendInvite(args[0])
      }
      if (ns === 'alwaysOn') {
        if (m === 'assertNotKept') { await assertNotKept(sp); return {} }
        if (m === 'enable') { await sp._gateConfig(); sp.shareLink = rooms.find((x) => x.room === room).link }
        const result = await sp.alwaysOn[m](...args)
        if (m === 'enable' && args[0]?.disconnectLanes) await CALLS.op('getConfig', room, { plainMark: true })
        if (m === 'enable' || m === 'disable') emitAccount() // the account view's saved mark moved (rooms[].alwaysOn)
        return result
      }
      if (c) return await sp.connections.grant(c, args[1] || {})
      if (ns === 'siri' && m === 'collect') {
        const deliver = args[0] && args[0].deliver ? (text, meta) => askPage('siriDeliver', { room, text, meta }) : undefined
        const r = await sp.siri.collect(deliver ? { deliver } : {}); saveSiri(); return r
      }
      const r = await sp[ns][m](...args)
      if (ns === 'siri') { saveSiri(); emit({ ev: 'siri', siri: siriShortcut() }); if (r && typeof r === 'object' && 'key' in r) return { ...r, key: null, hasKey: !!r.key } } // the key stays in the vault (siri.showKey)
      return r
    } catch (e) { throw vaultSignInWords(e) } finally { sp.close() }
  }
  const mirrorOk = new Map() // lane room → true, once its Space was found not attested, or the lane attested too
  async function mirrorAllowed(lane, entries) {
    const it = rooms.find((x) => x.room === lane), shared = it && it.lane
    if (it?.detachedLane && Array.isArray(entries) && entries.some((e) => String(e?.id || '').startsWith('sh:') && !e.sourceRemoved)) throw Object.assign(new Error('vault: this private assistant was disconnected'), { code: 'lanes_disabled' })
    if (shared) {
      const cfg = await wop('getConfig', shared, { plainMark: true })
      if (!cfg || cfg.gated && !cfg.allow) throw Object.assign(new Error('vault: the shared Space policy could not be read'), { code: 'policy_unreadable' })
      if (cfg.lanes === false) {
        // …and the association goes too, as the app's mirror does (deleteNegotiation) and a config read here does (op getConfig): the mirror
        // stopped this one copy and kept the lane pointing at its Space (sync sweep 2026-12-04 O37). A failed sync is sent at the next one.
        await disconnectRoomLanes(sdk, shared).catch(() => {})
        throw Object.assign(new Error('vault: private assistants are disabled in the shared Space'), { code: 'lanes_disabled' })
      }
    }
    if (mirrorOk.get(lane)) return
    if (!shared || typeof sdk._client.attestedRoom !== 'function') return
    const ask = async (r) => { try { if (isEncRoom(r)) await encReadyFor(r); return !!(await sdk._client.attestedRoom(r, null)) } catch { throw Object.assign(new Error('vault: whether this Space requires an attested app could not be read, so its lane is not copied to — try again'), { code: 'policy_unreadable' }) } }
    if ((await ask(shared)) && !(await ask(lane))) throw Object.assign(new Error('vault: this Space requires an attested app, so it is copied only into a lane that requires one too'), { code: 'attested' })
    mirrorOk.set(lane, true)
  }
  // ONE WIPE for every sign-out — the person's (CALLS.signOut) and one from another device (the account's status check / sync):
  // the session, the held Spaces' keys and the account's stores (Siri, outside agents, connections, backup) go, as our hosted
  // vault's wipeVaultAccount does (sync sweep 11-19/11-20 P7/P8: a remote sign-out kept them all, and the page could still reach
  // every Space). The page hears `accountSignedOut` / `signedOut`; a backup brings the Spaces back at the next sign-in.
  // ⛔ AS COMPLETE AS OURS (sync sweep 11-22 #3 #4; ours also reloads the page, so nothing stays in its memory either): each held Space
  //   is dropped as dropRoom drops one — the page's stream closed, off the notification list, its key forgotten by the worker,
  //   whose store reloaded every mk:/us: into the next worker (ours wipes that IndexedDB, vault-loader.js _idbWipe) — and what this
  //   vault held for the account in memory goes too: its connections (callKeys), its backup state (the next saveConns() / save wrote
  //   them back), this device's account-service key, the rooms waiting for a key.
  function wipeSignedOut() {
    if (!wipeRun) wipeRun = finishSignOut().finally(() => { wipeRun = null })
    return wipeRun
  }
  async function finishSignOut() {
    write(st, wipeMarker, true)
    try { sdk.account.stop() } catch { /* not started */ }
    privacyEpoch++
    sdk.builds._resetAccount()
    clearTimeout(privacyTimer)
    const forgetDevice = sdk.backup._v2?.forgetDevice
    const keyCleanup = (forgetDevice ? forgetDevice(sdk.backup) : idbKeyStore('wbvault-acct').clear()).then(() => null, (e) => e)
    try { sdk.signOut() } catch { /* already */ }
    for (const room of streaming) { try { syncStream(worker, room, null) } catch { /* the worker is replaced below */ } }
    streaming.clear(); streamGrants.clear() // the replay re-opened each one in the new worker, and onWorker forwarded its events to the page
    const held0 = rooms.map((r) => r.room)
    rooms = []
    write(st, KEYS.session, null)
    // OFF, as the person's own Off does (side sweep: builder-signout-retains-push-subscription): every held Space takes this device off its
    // list, the browser's subscription goes and the device's On is cleared — as the regular app's sign-out (devices.js). It kept the
    // subscription and On: a Space that missed the removal still tickled the device, and the next account's Spaces listed it unasked.
    if (vpush) await Promise.race([vpush.disable(), new Promise((r) => setTimeout(r, WIPE_PUSH_MS))]).catch(() => {}) // while the worker still holds the keys
    // ★ THE WORKER'S KEYS GO WHATEVER THE SAVE DOES (second review, 2026-11-27). A strict save that could not be confirmed threw
    //   here, before the forgets and wipeKeys below — "signed out", with every room key still in the worker's memory and store until
    //   a retry got through. Its error is kept and thrown at the end, with the key store's (the wipe marker stays, so launch retries).
    const saveError = await saveRooms(true, true).then(() => null, (e) => e)
    await wcall({ t: 'presenceQuery' }).catch(() => null) // which rooms the worker holds a key for (workerRooms) — the list may not name them all
    for (const room of new Set([...held0, ...workerRooms])) await wcall({ t: 'forget', room }).catch(() => null) // memory AND its store (awaited there)
    await wcall({ t: 'wipeKeys' }) // includes sealed keys which were neither listed nor unsealed
    workerRooms = []; pendingForget.clear()
    failWaiting('signed out — try again') // what waits on the worker that goes (P8): never answered
    conns = []; backupMem = {}; _lockedOnce = false; pageUserToken = ''
    try { sdk.account._spk = null } catch { /* */ } // or the NEXT account's index entry carried this one's device key
    try { sdk.invite._state = null; sdk.invite.status = undefined } catch { /* */ } // …and this one's invite private key (sync sweep 2026-11-23 #12): the next account's held_elsewhere slot saved it under the new address
    mirrorOk.clear(); keyWaits.clear()
    for (const k of Object.values(KEYS)) write(st, k, null)
    const rawStorage = o.storage || localStorage
    for (let i = rawStorage.length - 1; i >= 0; i--) {
      const name = rawStorage.key(i)
      if (name?.startsWith(forgetPrefix)) rawStorage.removeItem(name)
    }
    await st.flushed()
    await atRest.flushed()
    write(st, learnedBlocksKey, null)
    await idb.del(BLOCKS_SW_KEY); await idb.del(CHAT_LOCKED_SW_KEY)
    for (const k of Object.values(KEYS)) { try { (o.storage || localStorage).removeItem(k + ':unopened') } catch { /* unavailable storage */ } }
    loadSiri(); loadBackup(); clearTimeout(refreshTimer); await startWorker()
    emit({ ev: 'rooms', rooms: publicRooms() }); emitAccount()
    const keyError = await keyCleanup
    if (keyError || saveError) throw (keyError || saveError)
    write(st, wipeMarker, null)
  }
  // WHAT A SIGN-OUT HAS TO FORGET (sync sweep 11-22 #7): a sign-in, live or expired; a held Space; a connection; a backup; any store
  function onPeerSignOut(event) {
    if (event.key?.startsWith(forgetPrefix) && event.newValue) {
      const room = event.key.slice(forgetPrefix.length)
      if (rooms.some(r => r.room === room && !currentRoom(r))) {
        rooms = rooms.filter(r => r.room !== room || currentRoom(r)).map(detachFrom(room))
        streamGrants.delete(room)
        if (streaming.delete(room)) syncStream(worker, room, null)
        wcall({ t: 'forget', room }).catch(() => {})
        emit({ ev: 'rooms', rooms: publicRooms() })
      }
      return
    }
    if (event.key !== wipeMarker) return
    if (event.newValue === 'true' && !peerSignedOut) {
      peerSignedOut = true
      privacyEpoch++
      clearTimeout(refreshTimer); clearTimeout(privacyTimer); clearTimeout(idPrefetchT)
      sdk.account.stop(); sdk.signOut(); clearTimeout(sdk.backup._timer)
      rooms = []; streaming.clear(); streamGrants.clear(); conns = []; backupMem = {}
      frame.remove()
      workerHost.drop()
      failWaiting('Signed out in another tab')
    }
    if (peerSignedOut && event.newValue === null) location.reload()
  }
  if (typeof addEventListener === 'function') addEventListener('storage', onPeerSignOut)
  // ON A PROTECTED DEVICE another tab's write reaches this one under an OPAQUE name (protectedLocal.js), and only its decoded twin
  // `wb-protected-storage` names it: a Space forgotten in another tab was never dropped here (sync sweep 2026-12-09 #2). Read by its real
  // name — the overlay already holds the new value. (The sign-out marker itself stays clear — protectedLocal STAYS_CLEAR — so the plain
  // event above carries it, with its value.)
  try { if (typeof addEventListener === 'function') addEventListener('wb-protected-storage', (e) => { const k = e && e.detail && e.detail.key; if (typeof k !== 'string' || (k !== wipeMarker && !k.startsWith(forgetPrefix))) return; let v = null; try { v = (o.storage || localStorage).getItem(k) } catch { v = null } onPeerSignOut({ key: k, newValue: v }) }) } catch { /* no window (a test) */ }

  const holdsAnything = () => read(st, wipeMarker, false) || signedIn() || rooms.length > 0 || conns.length > 0 || Object.keys(backupMem || {}).length > 0
    || Object.values(KEYS).some((k) => { const v = read(st, k, null); return v != null && (typeof v !== 'object' || (Array.isArray(v) ? v.length > 0 : Object.keys(v).length > 0)) })
  const CALLS = {
    async userToken(t) { pageUserToken = typeof t === 'string' && t.length <= 4096 ? t : ''; return true },
    async op(op, room, ...args) {
      if (!PAGE_OPS.has(op)) throw Object.assign(new Error('vault: ' + op + ' is not available to the page'), { code: 'vault_refused' })
      if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
      if (op === 'state' && args[4] != null && (!Number.isSafeInteger(args[4]) || args[4] < 0)) throw Object.assign(new Error('A state version must be a nonnegative integer.'), { code: 'vault_refused' })
      if (op === 'state' && args[0] === 'agentmode' && args[1] != null && rooms.some(r => r.room === room && (r.lane || r.detachedLane))) {
        throw Object.assign(new Error('a private lane always replies'), { code: 'lane' })
      }
      if (op === 'stop') { if (isEncRoom(room) && !(await encReadyFor(room))) return { status: 503, ok: false, error: 'enclave_unreachable' }; return sdk._client.stop(room, String(args[0] || '').slice(0, 200)) } // a turn's stop: keyless, named by the turn's own random stop key — to the room's own tier (sweep 11-06 #3)
      // AN ATTESTED SPACE IS COPIED ONLY INTO AN ATTESTED LANE (sync sweep 2026-11-15 #5; the app's mirrorLoop.js, the SDK's openLane): the
      // page's lane mirror posts here — refused when the lane's Space requires an attested app and the lane does not; a failed read refuses
      if (op === 'mirror') await mirrorAllowed(room, args[0])
      if (op === 'turn' && args.length > 1) args[1] = null // the identity is the vault's (the worker signs with it), never the page's
      // the account's usage RECEIPT is the vault's too (it holds the usage key): set here, whatever the page sent (2026-10-23)
      if (op === 'turn') { const o = args[2] && typeof args[2] === 'object' ? { ...args[2] } : {}; delete o.receipt; const k = sdk.account && typeof sdk.account._usageKey === 'function' ? sdk.account._usageKey() : null; if (k) { try { o.receipt = await receiptFor(k, room) } catch { /* the turn goes without one */ } } args[2] = o }
      // what lets a Space SPEND is granted only through the vault's own calls, after the person says yes (security review):
      // a page's settings write may not carry a connection, a funding grant or the move authority
      if (op === 'setConfig' && args[0] && typeof args[0] === 'object' && ['connections', 'funding', 'forkAuthority', 'admins', 'owners'].some((k) => k in args[0])) throw Object.assign(new Error('vault: connections, funding and who manages a Space go through the vault (changeMembers asks the person first)'), { code: 'vault_refused' }) // admins/owners: a role change in place since 443e1e9d — a page must not make it in the person's name unasked (sweep 10-23 #4)
      if (op === 'setConfig' && args[0]?.lanes === true) { const sp = roomSpace(room); try { await assertNotKept(sp) } finally { sp.close() } }
      const keyIn = (o) => o.bridgeMk != null || o.mk != null || o.identity != null
      const a = args[routingIndex(op)]
      if (a && typeof a === 'object') {
        if (keyIn(a)) throw Object.assign(new Error('vault: a key or an identity is the vault\'s, not the page\'s'), { code: 'vault_refused' })
        if (a.bridgeRoom != null && !held(a.bridgeRoom)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(a.bridgeRoom).slice(0, 40)), { code: 'not_in_vault' })
        if (op !== 'carry' && (a.bridgeRoom || a.viewSource)) {
          const lane = rooms.find(r => r.room === room)
          if (lane?.detachedLane || !lane?.lane || (a.bridgeRoom && lane.lane !== a.bridgeRoom) || (a.viewSource && lane.lane !== a.viewSource)) throw Object.assign(new Error('vault: this private assistant is disconnected'), { code: 'lanes_disabled' })
        }
        // linked rooms (a lane's tell_lane): each one held here; the worker fills in its key by room
        if (op === 'turn' && a.links != null) {
          if (!Array.isArray(a.links) || a.links.some((l) => !l || typeof l !== 'object')) throw Object.assign(new Error('vault: links are Spaces named by id'), { code: 'invalid_argument' })
          if (a.links.some(keyIn)) throw Object.assign(new Error('vault: a key is the vault\'s, not the page\'s'), { code: 'vault_refused' })
          if (a.links.some(l => isEncRoom(l.room) !== isEncRoom(room))) throw Object.assign(new Error('vault: linked Spaces must use the same confidentiality tier'), { code: 'tier_mismatch' })
          if (a.links.some((l) => !held(l.room))) throw Object.assign(new Error('vault: a linked room must be a Space this vault holds'), { code: 'not_in_vault' })
        }
      }
      const isEnc = rooms.some((x) => x.room === room && x.enc)
      if (isEnc && !sdk._enc.byRegion.size) await encAttest(room).catch(() => null) // first use of a confidential room this session
      // a confidential room whose enclave key is STALE (the enclave was replaced: bad_mkseal) or not in hand yet (it was
      // asleep): attest and ask once more — the SDK's healingClient rule; ONCE per op, through the same worker (reattestOnce)
      let r = await reattestOnce({ enc: isEnc, run: () => wcall({ t: 'op', op, room, args }), reattest: () => encAttest(room).then(() => true, () => false) })
      // THE SERVER SAYS IT IS CONFIDENTIAL (sweep 11-06 P7, the root of #2/#3): a page op on a room the vault took for a regular
      // one — an older unmarked link — learns the tier (learnTier, as opHealed does) and runs once more on the enclave
      if (!isEnc && saysConfidential(r)) { learnTier(room, r); if (await encReadyFor(room)) r = await wcall({ t: 'op', op, room, args }) }
      if (r && (r.status === 401 || r.status === 200) && r.error === 'stale_key' && await followKey(room)) r = await wcall({ t: 'op', op, room, args }) // the Space was re-keyed in place: the vault takes its grant (followKey) and asks again
      // a SLEEPING confidential Space reads no settings: wake it and read once more (sweep 11-07 #8 — the page cannot: its
      // _isEnclave() is always false in a vault, so space.safeMedia.refresh() failed until something else woke it)
      if (op === 'getConfig' && isEnc && r == null) { try { await sdk._encWake(room, { tries: 8 }); pushEnclave(); r = await wcall({ t: 'op', op, room, args }) } catch { /* null: the page says it could not read */ } }
      if (op === 'getConfig') r = configForPage(r)
      if ((op === 'poll' || op === 'pollSealed') && r?.streamGrants) { const { streamGrants: _grants, ...visible } = r; r = visible }
      const lanes = op === 'getConfig' ? r && r.lanes : op === 'setConfig' && r && r.status === 200 && args[0] ? args[0].lanes : undefined
      if (lanes === false && (op === 'setConfig' || sdk._heldLaneRooms(room).length ||
          sdk.backup.rooms.some(r => r.kind === 'lane' && r.shared === room) ||
          sdk.account.links.some(l => l.a === room || l.b === room))) await disconnectRoomLanes(sdk, room)
      if (typeof lanes === 'boolean') {
        const it = rooms.find((x) => x.room === room)
        if (it && it.link) { const url = new URL(it.link); url.searchParams.delete('lanes'); const hash = new URLSearchParams(url.hash.slice(1)); if (lanes) hash.set('lanes', '1'); else hash.delete('lanes'); url.hash = hash.toString(); const link = url.href; if (link !== it.link) { it.link = link; await saveRooms(); emit({ ev: 'rooms', rooms: publicRooms() }) } }
      }
      if (op === 'title' && r && typeof r.title === 'string') { const it = rooms.find((x) => x.room === room); const t = r.title.slice(0, 200); if (it && it.title !== t) { it.title = t; await saveRooms(); emit({ ev: 'rooms', rooms: publicRooms() }) } }
      return r
    },
    async create(cfg, opts) { // opts { enclave, split }: the confidential tier, a split-key room; anything else is refused, never ignored
      if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Object.keys(opts).some((k) => k !== 'enclave' && k !== 'split' && k !== 'creator'))) throw Object.assign(new Error('vault: create takes { enclave, split } and nothing else'), { code: 'invalid_argument' })
      if (opts?.creator !== undefined && (opts.creator?.accountEpoch !== creationAccount() || opts.creator?.email !== who())) throw Object.assign(new Error('The creating account changed'), { code: 'account_changed' })
      return makeRoom(cfg, null, { enclave: !!(opts && opts.enclave === true), split: !!(opts && opts.split === true) })
    },
  }
  // An opaque revision lets the page bind a create to the current vault account without receiving its backup key.
  const creatorScopes = new WeakMap(), withoutBackup = {}
  let creatorRevision = 0
  function creationAccount() {
    const record = sdk.backup._s || withoutBackup
    const scope = JSON.stringify([privacyEpoch, sdk._archiveGeneration, who(), sdk.backup._restoreEpoch || 0])
    const previous = creatorScopes.get(record)
    if (previous?.scope === scope) return previous.revision
    const revision = ++creatorRevision
    creatorScopes.set(record, { scope, revision })
    return revision
  }
  async function makeRoom(cfg, lane, { enclave = false, split = false } = {}) {
    const revision = creationAccount()
    const current = () => { if (creationAccount() !== revision) throw Object.assign(new Error('the account changed during creation'), { code: 'account_changed' }) }
    // SPLIT: the room's key is two halves — the link holds one, the builder's app-half function (/api/appshare on THIS
    // origin; spaces/templates/appshare) the other. A vault that serves none cannot make one (`appShare: true` says it does).
    if (split && !o.appShare) throw Object.assign(new Error('vault: this vault serves no app-half function — a split-key Space needs one at /api/appshare (startVault({ appShare: true }))'), { code: 'vault_unsupported' })
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw Object.assign(new Error('vault: create takes a room config'), { code: 'invalid_argument' })
    const extra = Object.keys(cfg).filter((k) => !CREATE_FIELDS.has(k))
    if (extra.length) throw Object.assign(new Error('vault: not available in a vault: ' + extra.join(', ').slice(0, 80)), { code: 'vault_unsupported' })
    const now = Date.now(); creates = creates.filter((t) => now - t < CREATE_LIMIT.ms)
    if (creates.length >= CREATE_LIMIT.n) throw Object.assign(new Error('vault: too many new Spaces — wait a few minutes'), { code: 'rate_limited' })
    creates.push(now)
    if (cfg.usernames !== undefined && (cfg.usernames !== false || cfg.admission !== 'email')) throw Object.assign(new Error('vault: only verified Spaces can hide usernames'), { code: 'invalid_argument' })
    if (cfg.direct !== undefined && (cfg.direct !== true || cfg.admission !== 'email')) throw Object.assign(new Error('vault: a direct chat is an email-gated Space'), { code: 'invalid_argument' })
    // OWNERS AND ADMINS AS THEY PREFER (docs/spaces-usernames.md § 13.1): the vault's signed-in member, and anyone made owner or admin, by
    // the room's tag for their @username when they prefer it (the SDK's own rule, _rolesAsPreferred) — chosen HERE, never by the page
    // …and the hidden addresses whose person prefers their @username go on the list as that name's tag (§ 13; the SDK's _addAsPreferred —
    // the page sent the emails as typed: sync sweep 11-29 #6)
    if (cfg.admission === 'email' && cfg.allow) {
      cfg = { ...cfg, allow: { ...cfg.allow } }
      if (cfg.direct !== true) { try { await sdk._addAsPreferred(cfg) } catch { /* a lookup that fails: the addresses stay as typed */ } }
      try { await sdk._rolesAsPreferred(cfg) } catch { /* a lookup that fails: the roles name the emails, as before */ }
    }
    // Attest FIRST — loud on a configuration failure (no published claim: never mint a confidential room that pins
    // nothing), soft on a cold enclave (woken below) — then mint, wake, and hand the enclave its own sealed config.
    if (enclave) { await sdk._encAttestSoft(); pushEnclave() }
    current()
    const r = await wcall({ t: 'create', cfg, base: location.origin, ...(enclave && !split ? { enclave: true } : {}), ...(split ? { split: true, ...(sdk.backup.enabled ? { returnMk: true } : {}) } : {}), ...(sdk.backup.enabled ? { delAsk: true } : {}) })
    current()
    const mark = (l, m) => l + (l.includes('#') ? '&' : '#') + m
    let link = cfg.admission === 'email' ? mark(r.link, 'gate=email') : r.link // a gated Space's invite says so (inviteLinks.js): the joiner knows to sign in
    if (enclave) link = mark(link, 'enc=1') // and a confidential one, or a fresh client cannot know its tier
    if (cfg && cfg.lanes === true) link = mark(link, 'lanes=1') // and one that gives every member a private assistant, as the direct SDK's (sync sweep 2026-10-29 #3)
    if (enclave) {
      creatingEnclaveRooms.add(r.room)
      try {
        pushEnclave()
        await sdk._encWake(r.room); pushEnclave()
        if (!r.enclaveCreated && !(await sdk._encSealConfig(r.room, r.commit, r.configSealed))) throw Object.assign(new Error('vault: the new confidential Space could not receive its configuration'), { code: 'enclave_seal_failed' })
      } catch (err) {
        sdk._enc.rooms.delete(r.room)
        await wcall({ t: 'forget', room: r.room }).catch(() => {})
        throw err
      } finally { creatingEnclaveRooms.delete(r.room) }
    }
    current()
    const completeKey = split && r.mk && await keyCommit(r.mk) === linkParts(link)?.commit ? r.mk : null
    current()
    rooms = [{ room: r.room, ...joinedMark(r.room), link, ...(completeKey ? { mk: completeKey } : {}), title: '', at: Date.now(), ...(lane ? { lane, mintedFor: lane, laneOrigin: 'minted', associationAt: Date.now() } : {}), ...(enclave ? { enc: true } : {}), ...(split ? { split: true } : {}) }, ...rooms.filter(x => x.room !== r.room)]
    await saveRooms()
    current()
    seedIdentity(r.room); noteRoom(r.room).catch(() => {})
    emit({ ev: 'rooms', rooms: publicRooms() })
    return { room: r.room, ...(cfg.admission === 'email' ? { gated: true } : {}) } // gated: the admission the vault gave it — the page's handle starts with it, as a reopened one (sync sweep 2026-12-05 #6)
  }
  Object.assign(CALLS, {
    async rooms() { return publicRooms() },
    // a short-lived speech key (dictation 'stt', reading aloud 'tts'), minted with this vault's sign-in — or the page's
    // user token (its backend vouched for the user). The page streams to the speech model itself, as outside a vault.
    async speechKey(kind, userToken) {
      if (kind !== 'stt' && kind !== 'tts') throw Object.assign(new Error('vault: stt or tts'), { code: 'invalid_argument' })
      const now = Date.now(); speechKeys = speechKeys.filter((t) => now - t < SPEECH_LIMIT.ms)
      if (speechKeys.length >= SPEECH_LIMIT.n) return { status: 429, error: kind + '_rate_limited', retryAfterS: Math.max(1, Math.ceil((SPEECH_LIMIT.ms - (now - speechKeys[0])) / 1000)) } // each key costs money: a page minting in a loop is stopped here — the server's own code and wait, so the page says "try again in N s" (sync sweep, 10-16)
      const id = signedIn() ? sdk.session.idToken : ''
      const ut = typeof userToken === 'string' ? userToken.slice(0, 4000) : ''
      if (!id && !ut) return { status: 401, error: 'signin_required' } // before the budget: a refusal mints nothing, so it spends nothing (sync sweep 10-19)
      speechKeys.push(now)
      return sdk._client[kind](id, ut)
    },
    fork,
    follow,
    announce,
    changeMembers: (room, admission) => inPlace(room, admission, false),
    rotateKey: (room) => inPlace(room, null, true),
    // a private lane of a Space this vault holds: a Space of the member's own, recorded as that Space's lane
    async createLane(shared, cfg, o) {
      if (!held(shared)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(shared).slice(0, 40)), { code: 'not_in_vault' })
      { const sp = roomSpace(shared); try { await assertNotKept(sp) } finally { sp.close() } }
      const sh = rooms.find((x) => x.room === shared)
      // A TEMPORARY ROOM HAS NO LANE (as the direct SDK and the app — roomState isTempRoom; sync sweep backlog P7): a lane is a
      // durable room, and its copies of the room would outlive the wipe
      if (sh && (sh.lane || sh.detachedLane)) throw Object.assign(new Error('vault: a private lane has no lane of its own — ask from its Space'), { code: 'lane_of_lane' }) // as the direct SDK (sweep P1)
      if (String(shared).startsWith('tmp-') || (sh && sh.temporary)) throw Object.assign(new Error('vault: a temporary room has no private lane — the lane is a durable room, and its copies of the room would outlive the wipe'), { code: 'temporary_room' })
      // A VERIFIED SPACE'S LANE ADMITS ITS ONE MEMBER, whatever the page sent (laneConfig.js laneInherits; sync sweep 10-16 #1):
      // the vault decides it, so a page cannot make an open lane of a verified Space.
      // A SLEEPING CONFIDENTIAL SPACE is woken first, as the members change does (inPlace): asleep, the relay refuses op policy
      // and wakes nothing, so the read below failed every time and "try again" never helped (sync sweep 2026-11-03 #2)
      if (sh && sh.enc) { try { await sdk._encWake(shared, { tries: 8 }); pushEnclave() } catch { /* the read below says what is wrong */ } }
      let scfg = null; try { scfg = await wop('getConfig', shared, { plainMark: true }) } catch { scfg = null }
      // a plain room: read, and it has no settings — never when the vault's own link for it says verified (gate=email)
      const plain = !!(scfg && scfg.plain === true) && !(sh && roomInviteFlags(sh.link).gated); if (scfg && scfg.plain === true) scfg = null
      // the placeholder a verified Space's settings read gives before the sign-in admits ({ admission:'email', gated:true },
      // no allow) is not its settings: read as such, the lane got none of its Space's tools (sync sweep 2026-10-29 #9; the app: roomSync gatedStub)
      // …and it says the Space IS verified: wait, whatever the link says — read as "no settings", a verified Space whose link
      // carries no gate=email mark (an old invite, a restored link) got an OPEN lane (sync sweep 2026-10-31 #1)
      if (gatedStub(scfg)) throw Object.assign(new Error(signedIn() ? "vault: this Space is verified and its settings open only to an admitted member — you are signed in, but its gate has not admitted " + String(sdk.session.email || 'this email') + " yet, so its private lane cannot be made as strict as it — ask an admin of the Space, then try again" : "vault: this Space is verified and its settings open only once you are signed in and admitted, so its private lane cannot be made as strict as it yet — sign in, then try again"), { code: 'lane_wait' }) // the words for who is asking: 'sign in' to someone signed in sent them in circles (sync sweep 11-09)
      // a settings read that FAILED waits too, whatever the link says: a verified Space with no gate=email mark (an old invite,
      // a restored link) read as "no settings" got an open lane (sync sweep 2026-11-02 #3) — the vault fails closed
      // a PLAIN room is told apart by the read itself (spaceClient getConfig plainMark): its lane is made as the SDK and the app
      // make it (sync sweep 2026-11-03 #3: an open room joined from elsewhere could never get one). Anything else waits.
      // …but a read REFUSED because this member was removed, or because the room was re-keyed, is not "try again": the settings
      // read answers null for both (spaceClient getConfig), so a removed member waited for ever (sync sweep 11-09, 11-04 P7). The
      // room's grant tells them apart: removed → said by name; a new key taken → read once more.
      if (!scfg && !plain) {
        const took = await followKey(shared).catch(() => false)
        if (took) { try { scfg = await wop('getConfig', shared, { plainMark: true }) } catch { scfg = null } if (scfg && scfg.plain === true) scfg = null }
        const w = keyWaits.get(shared)
        if (w && w.why === 'removed') throw Object.assign(new Error('vault: you are no longer a member of this Space, so it has no private lane for you'), { code: 'removed' })
      }
      // A SIGN-IN THAT NAMES NO APP (agent/roomPass.mjs `pass: app_unnamed`, after the worker's own renewal): not "try again" — no retry
      // cures it; this origin is not proven for the tenant (2026-12-07, Keepwarden: a lane waited for ever). Said by name, as the SDK does.
      if (!scfg && !plain) {
        let why = null; try { why = await wop('passRefusalOf', shared) } catch { why = null }
        if (/^pass: app_unnamed/.test(String(why || ''))) throw Object.assign(new Error(`vault: this Space refused the sign-in because it names no app — this address uses room passes, and a sign-in names your app only when it is made on an origin proven for your tenant (${location.origin} is not). Prove it — serve /.well-known/witbitz-tenant.txt with your tenant id, or add a DNS TXT record _witbitz.<host> = "witbitz-tenant=<tenant id>" (apps on witbitz.app are proven for you), then declare your origins again — and sign in again`), { code: 'app_unnamed', reason: 'pass: app_unnamed' })
      }
      if (!scfg && !plain) throw Object.assign(new Error("vault: this Space's settings could not be read, so its private lane cannot be made as strict as it yet — try again"), { code: 'lane_wait' })
      if (scfg && scfg.lanes === false) throw Object.assign(new Error('vault: private lanes are disabled for this Space'), { code: 'lanes_disabled' })
      if (scfg && scfg.admission === 'email') {
        // the page asked for an OPEN lane (o.open, sdkVault): refused by name, never silently rewritten (sync sweep 10-19 #15)
        if (o && typeof o === 'object' && o.open === true) throw Object.assign(new Error("vault: this Space is verified, so its private lane must be too — an open lane would let anyone with its link read the member's private assistant. Omit `admission` to gate it to the signed-in member."), { code: 'lane_downgrade' })
        const inh = laneInherits(scfg, { email: signedIn() ? String(sdk.session.email || '').trim().toLowerCase() : '' })
        if (inh.wait) throw Object.assign(new Error('vault: this Space is verified, so its private lane is gated to you — sign in first'), { code: 'sign_in_required' })
        const { admins: _a, owners: _o, ...rest } = cfg && typeof cfg === 'object' ? cfg : {} // its one member only: no other admins or owners
        cfg = { ...rest, admission: 'email', allow: inh.gate.allow }
      }
      // AN ATTESTED SPACE (its owner policy requires an attested app): its lane is made only by the attested app (the Witbitz app on the
      // device) — refused here as the direct SDK refuses it
      // (privateLane, 'attested'); the vault made an ordinary lane of one (sync sweep 10-24, open until 10-26)
      let attested = false
      try { if (sh.enc) await encReadyFor(shared); attested = !!(await sdk._client.attestedRoom(shared, null)) } catch { throw Object.assign(new Error('vault: whether this Space requires an attested app could not be read, so its private lane waits — try again'), { code: 'lane_wait' }) } // a failed read is not 'not attested' (sync sweep 11-08) // op 'policy' is public: no room key rides (sweep 11-06 #2 — it went to the Lambda READABLE)
      if (laneInherits(scfg, { attested }).wait === 'attested') throw Object.assign(new Error('vault: this Space requires an attested app, so its private lane is made only by that app (the Witbitz app on the device), under the same rule — not by a vault'), { code: 'attested' })
      const inherited = laneInherits(scfg).config
      if (o?.inheritCustom || (o?.inheritCustom !== false && !cfg?.tools && !cfg?.immediateTools)) {
        cfg = { ...cfg }
        delete cfg.tools; delete cfg.immediateTools
        if (inherited.tools) cfg.tools = inherited.tools
        if (inherited.immediateTools) cfg.immediateTools = inherited.immediateTools
      }
      if (o?.inheritPlatform || (o?.inheritPlatform !== false && cfg?.platformTools === undefined)) {
        cfg = { ...cfg }
        if (inherited.platformTools !== undefined) cfg.platformTools = inherited.platformTools
        else delete cfg.platformTools
      }
      cfg = { ...(cfg && typeof cfg === 'object' ? cfg : {}), lane: true, region: roomRegion(shared) } /* region: its Space's, whatever the page sent — as the app and the direct SDK (sync sweep 2026-11-23) */ // a lane says so in its own sealed settings (laneConfig.js; sync sweep 11-19 P1)
      return makeRoom(cfg, shared, { enclave: !!sh.enc, split: !!sh.split }) // a lane is on its Space's tier and key model — never a silent downgrade
    },
    account,
    roomAccount,
    async answer(id, out) { const w = asks.get(id); if (!w) return { ok: false }; asks.delete(id); clearTimeout(w.timer); if (out && out.error) w.rej(Object.assign(new Error(String(out.error).slice(0, 200)), { code: 'page_refused' })); else w.res(out && out.result); return { ok: true } },
    // the page opened a held room (wb.vault.openRoom / openLane): its visit is recorded, at most once an hour (noteOpened)
    async opened(room) {
      if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
      await noteOpened(room)
      return { ok: true }
    },
    // THE CHANGE INBOX's question for the page's client (sdkChangeWatch.js; the owner, 2026-12-19: the SDK reads as the app does — "both"):
    // "which of my Spaces changed since `since`?" It carries no key and names no Space — the inbox id is the page's own (a Space is followed
    // by a read that proved its key, through op above) — so the vault only checks its form and asks the server with its client.
    async changes(inbox, since) {
      if (typeof inbox !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(inbox)) throw Object.assign(new Error('vault: not a change inbox id'), { code: 'vault_refused' })
      const v = Number(since)
      return sdk._client.changes(inbox, Number.isFinite(v) && v >= 0 ? v : 0)
    },
    // A RUN'S KEPT ANSWER for the page's client (runResult.js; sync sweep 2026-12-27 #6): space.run() in a vault sent the run's id and key
    // through `op` above, the server kept the answer of a run cut at the gateway's 30 s — and the page had no way to read it, so every
    // long run said too_slow. The read carries no key: the answer is sealed under the run's own key, which the page made and keeps, and
    // is named by its random id. The vault checks the Space is one it holds and the id's form, and asks the Space's own tier (as `stop`).
    async runresult(room, runId) {
      if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
      if (typeof runId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(runId)) throw Object.assign(new Error('vault: not a run id'), { code: 'invalid_argument' })
      if (isEncRoom(room) && !(await encReadyFor(room))) return { status: 503, ok: false, error: 'enclave_unreachable' } // waited out by the page (witbitz-sdk.js _keptRun)
      return sdk._client.runresult(room, runId)
    },
    // a live stream for a held Space while the page shows it (on: true), or no longer (on: false)
    async stream(room, on) {
      if (!held(room)) throw Object.assign(new Error('vault: this vault holds no Space ' + String(room).slice(0, 40)), { code: 'not_in_vault' })
      if (on) streaming.add(room); else streaming.delete(room)
      const ready = await workerHost.ready()
      if (ready === worker) applyStream(ready, room)
      return { streaming: streaming.has(room) }
    },
    async share(room, opts = {}) {
      const it = rooms.find((x) => x.room === room)
      if (!it || !it.link) throw Object.assign(new Error('vault: no link for that Space'), { code: 'not_in_vault' })
      if (it.lane || it.detachedLane) throw Object.assign(new Error('A private lane cannot be shared'), { code: 'private_lane' })
      if (typeof screens.share !== 'function') throw Object.assign(new Error('this vault has no share screen'), { code: 'no_screen' })
      let link = it.link
      if (opts?.hostInviteTemplate !== undefined) {
        if (!o.hostInviteTemplate || opts.hostInviteTemplate !== o.hostInviteTemplate) throw Object.assign(new Error('This host invite template is not configured in the vault.'), { code: 'invalid_argument' })
        const url = new URL(it.link)
        embeddedInvite(o.hostInviteTemplate, url.origin, pageOrigin)
        url.searchParams.set('hostInvite', '1')
        link = url.href
      }
      await screens.share({ link, gated: it.gated === true || roomInviteFlags(it.link).gated ? true : null, title: String((opts && opts.title) || it.title || '') })
      return { shown: true }
    },
    signIn,
    // THE LOCK SHEET (a vault started with `lock: true`): the person turns the lock and storage protection on or off in the vault's
    // own pixels; the page gets only the outcome { available, on, protect } — it can neither turn either on nor off
    async lockSettings() {
      if (!vlock) throw Object.assign(new Error('vault: this vault has no lock — its builder starts it with startVault({ lock: true })'), { code: 'vault_unsupported' })
      if (vlock.locked()) throw Object.assign(new Error('vault: the vault is locked'), { code: 'vault_locked' }) // the page behind the lock cover must not uncover it (review, 2026-11-13)
      return (asking.lock ||= vlock.showSheet().finally(() => { asking.lock = null })) // one sheet at a time, however often the page asks
    },
    // NOTIFICATIONS on this device (a vault started with `push: true`): the person says yes or no in the vault's card — that click
    // is the gesture the browser's permission prompt needs; the page gets only { available, on }
    async notifications() {
      if (!vpush) throw Object.assign(new Error('vault: this vault sends no notifications — its builder starts it with startVault({ push: true })'), { code: 'vault_unsupported' })
      return (asking.push ||= notificationsOnce().finally(() => { asking.push = null })) // one card at a time
    },
    async signOut() {
      // the PERSON confirms in the vault's own pixels: a page script alone cannot sign them out (security review). Whatever the sign-in:
      // once it had expired this returned at once, and the Spaces, their keys and the page's reach all stayed (sync sweep 11-22 #7)
      if (!holdsAnything()) return { signedIn: false }
      const epoch = privacyEpoch, b = sdk.backup
      if (!(await confirmWith({ title: 'Sign out?', text: 'This device forgets your Spaces and your account.' + (sdk.backup?.enabled ? recoveryNotice() : ' Backup is off here. A Space only this device holds is lost.'), ok: 'Sign out', cancel: 'Cancel' }).catch(() => false))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
      // SIGN OUT ENDS THE PAGE'S REACH (docs/sdk-vault-mode.md: "cannot reach rooms after the user signs out in the vault"; sync sweep
      // 11-20 P7/P8): the held Spaces' keys and the account's stores go too — kept, the page still reached every Space, and the next
      // account's backup took them in (noteRoom). Our hosted vault's wipe (vault-loader.js wipeVaultAccount) does the same.
      if (epoch !== privacyEpoch) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
      if (b.enabled) {
        try {
          if (keepRun) await keepRun
          let saved = false
          for (let i = 0; !saved && i <= KEEP_AGAIN_MAX; i++) {
            const revision = keepRevision
            const [rooms, kept] = await Promise.allSettled([b.save(), keepSync()])
            if (rooms.status !== 'fulfilled' || kept.status !== 'fulfilled' || !kept.value?.ok) break
            saved = revision === keepRevision && !kept.value.again
          }
          if (!saved) throw new Error('Account changes could not be saved')
        } catch {
          if (epoch !== privacyEpoch) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
          if (!await confirmWith({ title: 'Discard unsaved changes?', text: 'Some room or account changes could not be saved. Stay signed in to retry or discard changes on this device.', ok: 'Discard and sign out', cancel: 'Stay signed in' })) throw Object.assign(new Error('Sign-out cancelled'), { code: 'cancelled' })
        }
      }
      if (epoch !== privacyEpoch) throw Object.assign(new Error('The account changed'), { code: 'account_changed' })
      if (b && b.service === 'account' && b._v2 && typeof b._v2.leave === 'function') await b._v2.leave(b) // the service drops this device before its key goes: signed in again it is one device, not two (2026-12-27)
      await wipeSignedOut(); emit({ ev: 'signedOut' }); return { signedIn: false } },
    async enclaveAvailable() { return sdk._encClaimDoc().then(() => true, () => false) },
    async whoami(options) { return { ...(signedIn() ? { signedIn: true, email: sdk.session.email, keyId: sessionKeyId() } : { signedIn: false }), ...(options?.forCreate === true ? { accountEpoch: creationAccount() } : {}) } },
    async forget(room) {
      if (pendingForget.has(room)) { await purgeForgotten(room); return { forgotten: true } }
      if (!held(room)) return { forgotten: false }
      // removing a Space's key from this device can lose it for good (no other copy): the PERSON confirms it (security review)
      const it = rooms.find((x) => x.room === room)
      const accountWide = sdk.backup.enabled, epoch = privacyEpoch, owner = who(), account = sdk.backup._s
      if (!(await confirmWith({ title: 'Remove ' + (it && it.title ? '“' + it.title + '”' : 'this Space') + (accountWide ? ' from your account?' : ' from this device?'), text: accountWide ? 'This removes it from every device that syncs this account.' : 'Without its invite link you cannot open it here again.', ok: 'Remove', cancel: 'Keep' }).catch(() => false))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
      // what the person confirmed was THIS account's room: a sign-in, a restore or a backup turned on meanwhile is another (sync sweep 11-27 P7)
      if (epoch !== privacyEpoch || owner !== who() || account !== sdk.backup._s || accountWide !== sdk.backup.enabled || !held(room)) throw Object.assign(new Error('the account changed during confirmation'), { code: 'account_changed' })
      if (accountWide && sdk.backup.enabled) { sdk.account.forget(room); await fromBackup() }
      await dropRoom(room) // and from the account, on every device
      return { forgotten: true }
    },
  })

  // the lock sheet and the notifications card: ONE at a time, however often the page asks (as the sign-in screen)
  const asking = { lock: null, push: null }
  async function notificationsOnce() {
    // sync sweep 2026-12-04 N9: what the browser can do and whether the subscription was made are shown apart from the saved switch
    const now = vpush.view(), on = now.on
    if (!now.available || now.denied) {
      await confirmWith(!now.available
        ? { title: 'Notifications are not available here', text: 'This browser cannot receive notifications for this site. On an iPhone or iPad, add it to your Home Screen and open it from there.', ok: 'OK', cancel: '' }
        : { title: 'Notifications are blocked', text: 'This browser blocks notifications for this site. Allow them in the browser’s site settings, then try again.', ok: 'OK', cancel: '' }).catch(() => false)
      return now
    }
    if (now.incomplete) { // on, but this device's subscription could not be set up: Try again (the person's click is the gesture it needs)
      if (!(await confirmWith({ title: 'Notifications are not set up on this device', text: 'They are switched on, but this device could not finish setting them up, so nothing reaches it yet.', ok: 'Try again', cancel: 'Not now' }).catch(() => false))) return vpush.view()
      const v = await vpush.enable(rooms.map((r) => r.room))
      emit({ ev: 'push', push: v })
      return v
    }
    const ok = await confirmWith(on
      ? { title: 'Turn off notifications?', text: 'This device stops getting a nudge when someone posts in your Spaces.', ok: 'Turn off', cancel: 'Keep them' }
      : { title: 'Get notifications on this device?', text: 'A nudge when someone posts in your Spaces. What it says is sealed until it reaches this device.', ok: 'Turn on', cancel: 'Not now' }).catch(() => false)
    if (!ok) return vpush.view()
    const v = on ? await vpush.disable() : await vpush.enable(rooms.map((r) => r.room))
    emit({ ev: 'push', push: v })
    return v
  }

  if (read(st, wipeMarker, false)) await wipeSignedOut()
  const joining = joinInvite() // after the frame exists: the question shows over it
  let greeted = false
  window.addEventListener('message', async (e) => {
    if (e.origin !== pageOrigin || e.source !== frame.contentWindow) return // only the page this vault framed
    const d = e.data
    if (!d || d.ch !== 'wbvault') return
    if (d.t === 'hello') {
      toPage({ t: 'welcome', v: VAULT_PROTOCOL, scopedConnectionRevoke: true, hostInvites: true, tierQuery: true, billingPerCall: true, tenant: o.tenant || '', endpoint, signedIn: signedIn(), email: signedIn() ? sdk.session.email : '', keyId: sessionKeyId(), rooms: publicRooms(), siri: siriShortcut(), account: accountView(), keyStates: keyStatesNow(), ...(vlock ? { lock: vlock.view() } : {}), ...(vpush ? { push: vpush.view() } : {}), ...(tapRoom && held(tapRoom) ? { notifOpen: tapRoom } : {}) }) // lock / push: only a vault that offers them says anything
      if (!greeted) { greeted = true; if (typeof screens.ready === 'function') try { screens.ready() } catch { /* */ } joining.then(() => { if (joined) emit({ ev: 'joined', room: joined }) }) }
      return
    }
    if (d.t !== 'call' || typeof d.id !== 'number') return
    if (peerSignedOut) return
    if ((wipeRun || read(st, wipeMarker, false)) && d.op !== 'signOut' && d.op !== 'whoami') return refuse(d.id, 'Device sign-out must finish first.', 'signout_pending')
    const fn = Object.prototype.hasOwnProperty.call(CALLS, d.op) ? CALLS[d.op] : null
    if (!fn) return refuse(d.id, 'vault: unknown call ' + String(d.op).slice(0, 40), 'vault_refused')
    // a result's own words name the page's call too (wb.erasure.file's `skipped: 'signed out: wb.signIn first'` — sync sweep 2026-10-29 #10)
    const pageWords = (r) => (r && typeof r === 'object' && !Array.isArray(r) && typeof r.skipped === 'string' ? { ...r, skipped: r.skipped.replace(/\bwb\.signIn\b/g, 'wb.vault.signIn') } : r)
    // A CALL THAT RUNS LONGER THAN THE PAGE WAITS says it is still at work (sync sweep 2026-12-17 #7): removing empty Spaces deletes them
    // one at a time, up to minutes each — past the page's 15 minutes it heard vault_timeout while the vault went on deleting. Every
    // minute the page is told this call is alive (sdkVault.js resets its wait); the answer still comes when the work ends.
    const alive = keepsAlive(d) ? setInterval(() => { try { toPage({ t: 'alive', id: d.id }) } catch { /* */ } }, ALIVE_MS) : 0
    try { toPage({ t: 'res', id: d.id, result: pageWords(await fn(...(Array.isArray(d.args) ? d.args : []))) }) }
    catch (err) { const code = (err && err.code) || 'vault_error'; let msg = String((err && err.message) || err); if (code === 'sign_in_required') msg = msg.replace(/\bwb\.signIn\b/g, 'wb.vault.signIn'); refuse(d.id, msg, code, errExtra(err)) } finally { if (alive) clearInterval(alive) } // the page signs in through the VAULT — its own SDK said wb.signIn, which the page refuses (sync sweep 2026-10-28 #6)
  })
  // the page never says hello: tell the person, in the vault's own pixels
  setTimeout(() => { if (!greeted && typeof screens.failed === 'function') try { screens.failed({ page: pageUrl.href }) } catch { /* */ } }, o.loadTimeoutMs || 20_000)

  if (vpush) vpush.start(rooms.map((r) => r.room)).catch(() => {}).then(() => { if (vpush.view().incomplete) emit({ ev: 'push', push: vpush.view() }) }) // a device that turned notifications on: its subscription, kept current — one that could not be set up is said (sync sweep 12-04 N9)
  return { frame, rooms: publicRooms, signedIn, worker: () => worker, _sdk: sdk, _store: st } // _sdk: tests stand a Sentinel in; _store: the sealed secrets as the vault reads them (tests)
}
