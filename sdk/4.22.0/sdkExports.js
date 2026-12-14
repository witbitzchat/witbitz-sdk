import { exportSpace, recreateSpace, missingAttachments, messageCount, inlineEarlier } from './spaceExport.js'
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
  return { count: messageCount(bundle.entries), ...(missing ? { attachmentsMissing: missing } : {}), ...(earlier ? { earlierCount: messageCount(earlier.entries) } : note ? { historyIncomplete: note.trim() } : {}) } // the MESSAGE count: a photo's Safe media copy is not one (side sweep: room-export-counts-hidden-records-as-messages)
}

export async function recreateExport(wb, bundle, { tier = bundle?.tier || (bundle?.device?.confidential === false ? 'standard' : 'enclave') } = {}) {
  const email = wb.vault ? (await wb.vault.whoami())?.email : wb.session?.email
  if (!email) throw Object.assign(new Error('Sign in to recreate a Space for yourself.'), { code: 'sign_in_required' })
  let space
  const result = await recreateSpace(bundle, {
    createSpace: async (cfg) => {
      space = await wb.createSpace({
        agent: { name: cfg.agentName, instructions: cfg.persona }, model: cfg.model, tools: cfg.tools,
        clientTools: cfg.clientTools, agentReplies: cfg.agentReplies,
        immediateTools: cfg.immediateTools, data: cfg.dataSchema, platformTools: cfg.platformTools,
        framing: cfg.framing, dataWrites: cfg.dataWrites, admission: { emails: [email], admins: [email] }, tier,
      })
      return { room: space.room, mk: space._mk, keyless: !!wb.vault }
    },
    mirror: (_room, _mk, entries) => space._client.mirror(space.room, space._mk, entries),
  })
  let titleWarning
  if (bundle.title) { try { await space.rename(bundle.title) } catch { titleWarning = 'The room was copied, but its title could not be saved.' } }
  return { space, carried: result.carried, total: result.total, ...(titleWarning ? { titleWarning } : {}) }
}

// `resolveRoom(room, keysOnly, attachments)`: `attachments` = the exportSealed option that puts the room's stored attachments in
// its sealed ledger — ONE cap (OFFLINE_ATTACHMENTS_MAX_BYTES) for the whole file; the room's `attachments` answer comes back
// beside its ledger and the result says how many were left out (`attachments: { included, tooLarge, failed }`).
export async function saveAccountArchive(rooms, resolveRoom, recoveryKeys, current, destination = 'download') {
  if (!['download', 'clipboard'].includes(destination) || (destination === 'clipboard' && !recoveryKeys)) throw Object.assign(new Error('Invalid archive destination'), { code: 'invalid_argument' })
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
  if (destination === 'clipboard') await navigator.clipboard.writeText(keysFileText(keys))
  else if (recoveryKeys) saveExport('witbitz-room-keys.txt', keysFileText(keys), 'text/plain')
  else saveExport('witbitz-spaces.json', JSON.stringify(makeBundle(spaces)), 'application/json')
  return { saved, unavailable, ...(att && att.total ? { attachments: { included: att.included, tooLarge: att.tooLarge, failed: att.failed } } : {}) }
}
