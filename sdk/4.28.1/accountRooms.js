// Provision the three account rooms in the trusted client that owns the v2 backup.
// The pending manifest and its random keys are encrypted in the same backup as
// the active pointers. Publishing and resuming use the backup's versioned write.
import { newKey } from './e2ee.js'
import { backupLocation } from './backupVault.js'
import { seal, unseal } from './recovery.js'
import { makeAccountRoomAccess } from './roomPass.js'

import { accountRoomKinds as kinds, protectedRoomPointers, applyProtectedRoomPointers, roomDirectoryTag } from './accountRoomPointers.js'
const field = kind => kind + 'Room'

// Normal setup is limited to backups without predecessor rooms.
export function initializeAccountRooms(options) {
  return provisionRooms(options)
}

// The isolated staging runner supplies proof for its own three sources and verifies
// their contents and retirement before this client can publish replacement pointers.
export function migrateStagingAccountRooms(options, migration) {
  if (options.base !== 'https://preview.witbitz-spaces.pages.dev' || typeof migration?.verifySources !== 'function' ||
      typeof migration?.copyAndRetire !== 'function') throw new Error('staging migration controller required')
  return provisionRooms(options, migration)
}

async function provisionRooms({ api, master, makeClient, base, split = false, hasLocalPredecessor = () => false, current = () => true }, migration) {
  const loc = await backupLocation(master)
  const guard = () => { if (!current()) throw new Error('account changed during room setup') }
  for (let attempt = 0; attempt < 6; attempt++) {
    guard()
    const head = await api.readBackup(loc.id)
    if (!head?.blob || !head.ver) throw new Error('account backup unavailable')
    const record = await unseal(loc.key, head.blob)
    if (record?.v !== 1 || !Array.isArray(record.recents)) throw new Error('invalid account backup')
    let manifest = protectedRoomPointers(record)
    guard()
    if (manifest?.phase === 'active') return manifest
    if (migration) {
      await migration.verifySources(record)
      guard()
    }
    else if (hasLocalPredecessor() || kinds.some(k => record[field(k)])) throw new Error('existing account rooms require migration')
    const setId = manifest?.setId || [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')
    const access = makeAccountRoomAccess({ setId, issue: (kind, set, pub) => { guard(); return api.accountRoomPass(kind, set, pub) } })
    let rooms
    try { rooms = await Promise.all(kinds.map(k => access.room(k))) }
    catch (err) {
      if (err?.code === 'unknown_account_room' && (await api.readBackup(loc.id)).ver !== head.ver) continue
      throw err
    }
    guard()
    if (!manifest) {
      manifest = { v: 1, setId, phase: 'preparing' }
      kinds.forEach((k, i) => { manifest[k] = { room: rooms[i], mk: newKey() } })
    } else {
      const client = makeClient(access)
      for (const [i, kind] of kinds.entries()) {
        guard()
        const { room, mk } = manifest[kind]
        if (room !== rooms[i]) throw new Error('account room issuer changed')
        try { await client.create({ room, mk, kind, agentReplies: false, ...(kind === 'msgs' ? { retention: 'purgeable' } : {}) }, { base, split }) }
        catch (e) { if (e?.status !== 409 || e.code !== 'exists') throw e }
        const check = await client.state(room, mk, 'accountsetup')
        if (check?.status !== 200) throw new Error('could not open protected account room')
      }
      if (migration) {
        guard()
        await migration.copyAndRetire(record, manifest, client)
        guard()
      }
      manifest = { ...manifest, phase: 'active' }
    }
    const blob = await seal(loc.key, applyProtectedRoomPointers(record, manifest))
    guard()
    const result = await api.writeBackup(loc.id, blob, head, roomDirectoryTag({ accountRooms: manifest }))
    if (result === 'ok' && manifest.phase === 'active') return manifest
    if (result !== 'ok' && result !== 'conflict') throw new Error('account backup write failed')
  }
  throw new Error('account backup changed during room setup')
}
