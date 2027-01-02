import { exportSpace, recreateSpace, missingAttachments, messageCount, inlineEarlier, importViews, appsListed, makeIsMine } from './spaceExport.js'
import { earlierForExport } from './earlierHistory.js'
import { readEpochChain } from './spaceFork.js'
import { makeBundle, sealSpaceMeta, keysFileText, OFFLINE_ATTACHMENTS_MAX_BYTES, addAttachmentStats } from './offlineBundle.js'

// Downloads stay in the document doing the export. A vault never returns the
// contents or a recovery key to its embedding page.
export function saveExport(name, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export async function saveOfflineReader() {
  const response = await fetch(new URL('./decrypt.html', import.meta.url))
  if (!response.ok) throw new Error('The offline reader could not be downloaded.')
  saveExport('witbitz-offline-decryptor.html', await response.text(), 'text/html;charset=utf-8')
}

// `earlierKeys` ({ room: key } — the account's rooms this client can open): a LINKED CONTINUATION's earlier versions ride along, read
// as the Spaces app reads them (offlineExport.js, earlierHistory.js); when they cannot be, the result says so (`historyIncomplete`)
export async function saveRoomExport(sp, tier, current = () => true, title = sp.title, earlierKeys = null) {
  const reader = Object.fromEntries(['poll', 'getConfig', 'blob', 'state'].map((op) => [
    op, (room, ...args) => sp._client[op](room, sp._mk, ...args),
  ]))
  const bundle = await exportSpace(sp.room, reader, { title })
  if (!current()) throw new Error('account_changed')
  bundle.tier = tier
  const keys = earlierKeys && typeof earlierKeys === 'object' ? earlierKeys : {}
  const { earlier, note } = await earlierForExport({ parent: bundle.config?.parent?.room, epochKeys: keys, configRead: !!bundle.config, readChain: (p, mk, ek) => readEpochChain(sp._client, p, mk, ek, 0, { whole: true }) })
  if (earlier) { earlier.entries = await inlineEarlier(earlier.entries, (room, ref) => (room && keys[room] ? sp._client.blob(room, keys[room], ref) : null)); bundle.earlier = earlier }
  if (!current()) throw new Error('account_changed')
  // A readable file carries no credential (a connection's callKey, the room's earlier keys): exportSpace leaves them out for
  // every caller — spaceExport.js portableConfig (side sweep: portable-export-includes-room-credentials).
  saveExport('witbitz-space-' + sp.room + '.json', JSON.stringify(bundle), 'application/json')
  // the attachments the file still carries only as a pointer to this room (their read failed): said, as the app says it — a
  // recreated room cannot open them (side sweep: portable-export-silent-attachment-read-failure)
  const missing = missingAttachments(bundle)
  const apps = (bundle.apps || []).length // its mini-apps, without any member's own answers; `appsMissing`: the ones that could not be read
  return { count: messageCount(bundle.entries), ...(apps ? { apps } : {}), ...(bundle.appsMissing ? { appsMissing: bundle.appsMissing } : {}), ...(missing ? { attachmentsMissing: missing } : {}), ...(earlier ? { earlierCount: messageCount(earlier.entries) } : note ? { historyIncomplete: note.trim() } : {}) } // the MESSAGE count: a photo's Safe media copy is not one (side sweep: room-export-counts-hidden-records-as-messages)
}

export async function recreateExport(wb, bundle, { tier = bundle?.tier || (bundle?.device?.confidential === false ? 'standard' : 'enclave') } = {}) {
  const email = wb.vault ? (await wb.vault.whoami())?.email : wb.session?.email
  if (!email) throw Object.assign(new Error('Sign in to recreate a Space for yourself.'), { code: 'sign_in_required' })
  let space, ownKey = ''
  // AS THE APP BRINGS A FILE BACK (offlineExport.js copyExportInto; sync sweep 2026-12-26): the cards its messages point at are written
  // into the new Space (the messages alone pointed at cards it did not hold), and the member's own messages are marked theirs with the
  // key this session signs the NEW Space with (`impBy` — space.isMine reads it). Which are theirs (spaceExport.js makeIsMine): written
  // under this session's key, stamped with their @username, or under a key the old Space's guest book names with their email.
  let username = ''
  try { const u = wb.usernames && typeof wb.usernames.mine === 'function' ? await wb.usernames.mine() : null; username = (u && u.username) || '' } catch { /* not known here: the key and the email decide */ }
  const keyOfId = (id) => { const p = String(id || '').split(':'); return p.length === 4 && p[2] && p[3] ? { x: p[2], y: p[3] } : null } // 'kty:crv:x:y' (space._ownKeyId)
  let rule = null // made at the first message: the new Space, and so this session's key id, exists by then
  const mine = (e) => (rule || (rule = makeIsMine({ seen: bundle?.guestBook?.seen, keys: [keyOfId(ownKey)].filter(Boolean), usernames: [username], emails: [email] })))(e)
  const result = await recreateSpace(bundle, {
    createSpace: async (cfg) => {
      space = await wb.createSpace({
        agent: { name: cfg.agentName, instructions: cfg.persona }, model: cfg.model, tools: cfg.tools,
        clientTools: cfg.clientTools, agentReplies: cfg.agentReplies,
        immediateTools: cfg.immediateTools, data: cfg.dataSchema, platformTools: cfg.platformTools,
        framing: cfg.framing, dataWrites: cfg.dataWrites, admission: { emails: [email], admins: [email] }, tier,
      })
      try { ownKey = (typeof space._ownKeyId === 'function' && space._ownKeyId()) || '' } catch { ownKey = '' }
      return { room: space.room, mk: space._mk, keyless: !!wb.vault, impBy: ownKey }
    },
    mirror: (_room, _mk, entries) => space._client.mirror(space.room, space._mk, entries),
    isMine: mine,
    writeView: async (_room, name, v) => { const w = await space._client.state(space.room, space._mk, name, v.state, v.summary || '', 'you'); return !!(w && w.status === 200) },
    writeApp: async (_room, name, app) => { const w = await space._client.state(space.room, space._mk, name, { manage: 'import', app }, undefined, 'A member', 0); return !!(w && w.status === 200) },
  })
  let titleWarning
  if (bundle.title) { try { await space.rename(bundle.title) } catch { titleWarning = 'The room was copied, but its title could not be saved.' } }
  // `cards`: how many of the file's cards (an itinerary, a places map…) were put back; `cardsMissing`: the ones that could not be written
  // `apps` / `appsMissing`: its mini-apps, likewise
  const cards = Object.keys(importViews(bundle)).length, apps = appsListed(bundle)
  return { space, carried: result.carried, total: result.total, ...(cards ? { cards: result.views, ...(result.views < cards ? { cardsMissing: cards - result.views } : {}) } : {}), ...(apps ? { apps: result.apps, ...(result.apps < apps ? { appsMissing: apps - result.apps } : {}) } : {}), ...(titleWarning ? { titleWarning } : {}) }
}

// `resolveRoom(room, keysOnly, attachments)`: `attachments` = the exportSealed option that puts the room's stored attachments in
// its sealed ledger — ONE cap (OFFLINE_ATTACHMENTS_MAX_BYTES) for the whole file; the room's `attachments` answer comes back
// beside its ledger and the result says how many were left out (`attachments: { included, tooLarge, failed }`).
export async function saveAccountArchive(rooms, resolveRoom, recoveryKeys, current, destination = 'download') {
  if (!['download', 'clipboard', 'return'].includes(destination) || (destination === 'clipboard' && !recoveryKeys)) throw Object.assign(new Error('Invalid archive destination'), { code: 'invalid_argument' })
  const spaces = [], keys = [], unavailable = []
  let att = null
  for (const r of rooms) {
    if (!current()) throw new Error('account_changed')
    try {
      const { key, ledger, count, attachments } = await resolveRoom(r, recoveryKeys, { budget: Math.max(1, OFFLINE_ATTACHMENTS_MAX_BYTES - ((att && att.bytes) || 0)) })
      if (!key || (!recoveryKeys && !ledger)) throw new Error('room_unavailable')
      if (recoveryKeys) keys.push({ room: r.room, title: r.label || r.title || '', key })
      else { spaces.push({ meta: await sealSpaceMeta(key, { room: r.room, title: r.label || r.title || '', count }), ledger }); att = addAttachmentStats(att, attachments) }
    } catch { unavailable.push(r.room) }
  }
  if (!current()) throw new Error('account_changed')
  const saved = recoveryKeys ? keys.length : spaces.length
  if (!saved) throw Object.assign(new Error('No rooms could be exported.'), { code: 'archive_empty', unavailable })
  // 'return' (outside a vault only — witbitz-sdk.js refuses it there): the file's text comes back to the caller instead of a download
  const text = recoveryKeys ? keysFileText(keys) : JSON.stringify(makeBundle(spaces))
  if (destination === 'clipboard') await navigator.clipboard.writeText(text)
  else if (destination === 'download') saveExport(recoveryKeys ? 'witbitz-room-keys.txt' : 'witbitz-spaces.json', text, recoveryKeys ? 'text/plain' : 'application/json')
  return { saved, unavailable, ...(destination === 'return' ? { file: text } : {}), ...(att && att.total ? { attachments: { included: att.included, tooLarge: att.tooLarge, failed: att.failed } } : {}) }
}

// ── COPY CHATS FROM AN OFFLINE COPY (offlineRestore.js; the owner, 2026-12-14/15; the offline-copy review of 2026-12-15) ──
/** Open an offline copy with its keys → { exportedAt, conversations: [{ id, room, title, messages, entries, attachmentsMissing, partial }], unreadable } */
export async function readOfflineCopyFor (file, keysText) {
  const { readOfflineCopy } = await import('./offlineRestore.js')
  return readOfflineCopy(file, keysText)
}
const ACCOUNT_ROOMS_MAX = 500 // sdkBackup.js MAX_ROOMS: a Space past it is made but not kept in the account's list
/**
 * Copy the chosen conversations, each into a NEW Space of `wb`'s account (direct mode; a vault refuses before this). The account's Spaces
 * stay as they are; a chat whose Space is still in the account is skipped. Each new Space: createSpace with the signed-in email as its
 * only member and admin, its history written in batches (op mirror), named, CHECKED to be in the account's list, and its handle closed.
 *   · the account must be backed up (H2): a Space the list does not keep could not be found again after a reload — refused
 *     `backup_required`, and `too_many_rooms` when the list has no room for them all, before anything is made
 *   · `began` = the account as it was when the call was made (witbitz-sdk.js, before any await — round 2): a sign-out, another account or
 *     a new backup stops the copy; nothing more is made, written or named
 *   · a Space made but not kept in the list, or whose history did not finish, is in `failed` with its `room` and `link` (its own handle's)
 *     — the person's to open or delete; a later call makes a new Space (no continuation across calls — round 2)
 *   · every handle made here is closed (H9), and a name that could not be saved says so (`titleWarning`, L1)
 * → { restored: [{ id, from, title, room, link, carried, total, titleWarning? }], skipped, failed, unreadable, stopped? }
 */
export async function restoreOfflineCopyFor (wb, file, keysText, { only, tier, onProgress, began } = {}) {
  const current = () => !!began && wb._archiveGeneration === began.generation && (wb.session && wb.session.email) === began.email && ((wb.backup && wb.backup._s && wb.backup._s.master) || null) === began.master && !!(wb.backup && wb.backup.enabled)
  if (!current()) throw Object.assign(new Error('witbitz: the account changed before the copy started'), { code: 'account_changed' })
  const { readOfflineCopy, copyChatsCore, markInAccount, chosen } = await import('./offlineRestore.js')
  if (!current()) throw Object.assign(new Error('witbitz: the account changed before the copy started'), { code: 'account_changed' })
  const b = wb.backup, email = began.email
  const opened = await readOfflineCopy(file, keysText)
  if (!current()) throw Object.assign(new Error('witbitz: the account changed before the copy started'), { code: 'account_changed' })
  const conversations = markInAccount(opened.conversations, { rooms: b.rooms.map((r) => ({ room: r.room })) })
  const toMake = chosen(conversations, only).filter((c) => !c.inAccount).length
  if (b.rooms.length + toMake > ACCOUNT_ROOMS_MAX) throw Object.assign(new Error(`witbitz: the account's list keeps ${ACCOUNT_ROOMS_MAX} Spaces; it has room for ${Math.max(0, ACCOUNT_ROOMS_MAX - b.rooms.length)} more`), { code: 'too_many_rooms' })
  const made = new Map() // room → its Space handle, closed at the end
  const linkOf = (room) => { const x = wb.backup.rooms.find((y) => y.room === room); return x ? x.link : (made.get(room) && made.get(room).shareLink) || null }
  try {
    const r = await copyChatsCore(conversations, {
      only, onProgress, current, tier: tier || 'enclave',
      create: async () => {
        const space = await wb.createSpace({ agent: { name: 'Assistant' }, admission: { emails: [email], admins: [email] }, tier: tier || 'enclave' })
        made.set(space.room, space)
        if (!current()) throw Object.assign(new Error('account_changed'), { code: 'account_changed', room: space.room })
        if (!wb.backup.rooms.some((x) => x.room === space.room)) throw Object.assign(new Error('the new Space is not in the account\u2019s list'), { code: 'not_kept', room: space.room })
        return { room: space.room, mk: space._mk }
      },
      mirror: (room, mk, entries) => { const sp = made.get(room); if (!sp) throw Object.assign(new Error('not a Space this copy made'), { code: 'not_made_here' }); return sp._client.mirror(room, sp._mk, entries) },
      name: async (room, title) => { const sp = made.get(room); if (!sp) return 'The Space could not be named.'; try { await sp.rename(title) } catch (e) { return 'The Space was copied, but its name could not be saved (' + ((e && e.code) || 'failed') + ').' } },
    })
    const { continuations: _drop, ...rest } = r
    return { ...rest, restored: r.restored.map((x) => ({ ...x, link: linkOf(x.room) })), failed: r.failed.map((x) => (x.room ? { ...x, link: linkOf(x.room) } : x)), unreadable: opened.unreadable }
  } finally {
    for (const sp of made.values()) { try { sp.close() } catch { /* */ } }
  }
}
