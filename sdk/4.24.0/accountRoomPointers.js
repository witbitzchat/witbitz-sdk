import { pointerToPublish } from './accountIndexDoc.js'

export const accountRoomKinds = Object.freeze(['index', 'pipes', 'msgs'])
const roomId = /^sp-ar2-[a-f0-9]{40}$/
export const isProtectedAccountRoom = room => typeof room === 'string' && roomId.test(room)
const roomKey = /^[A-Za-z0-9_-]{43}$/
const field = kind => kind + 'Room'

// Protected pointers travel in the authenticated backup. An outstanding index
// write can still target a link room while this device adopts the new directory.
export function publishedAccountPointer(local, remote) {
  return isProtectedAccountRoom(local?.room) || isProtectedAccountRoom(remote?.room) ? null : pointerToPublish(local, remote)
}

export function protectedRoomPointers(record) {
  const manifest = record?.accountRooms
  if (manifest == null) return null
  if (manifest.v !== 1 || typeof manifest.setId !== 'string' || !/^[a-f0-9]{32}$/.test(manifest.setId) ||
      !['preparing', 'active'].includes(manifest.phase) ||
      !accountRoomKinds.every(k => isProtectedAccountRoom(manifest[k]?.room) && typeof manifest[k]?.mk === 'string' && roomKey.test(manifest[k].mk)) ||
      new Set(accountRoomKinds.map(k => manifest[k].room)).size !== accountRoomKinds.length) throw new Error('invalid account room manifest')
  return manifest
}

// Local edits already live in each device's persistent Space list and lane registry.
// Resolve the signed directory on reconnect, then run their ordinary merge/CAS writers.
export async function replayAccountRoomEdits(record, { adopt, pushIndex, pushLanes, current }) {
  const directory = protectedRoomPointers(record)
  if (directory?.phase !== 'active' || !current()) return false
  adopt(directory)
  if (current()) await pushIndex()
  if (current()) await pushLanes()
  return true
}

export function applyProtectedRoomPointers(record, manifest) {
  if (!manifest) return record
  const out = { ...record, accountRooms: manifest }
  if (manifest.phase === 'active') for (const kind of accountRoomKinds) out[field(kind)] = manifest[kind]
  return out
}

// A previously published manifest wins over the device's cached link-room pointers.
// Competing room sets are a conflict, not a reason to guess which data to overwrite.
export function mergeProtectedRoomPointers(record, local, remote) {
  const a = protectedRoomPointers(local), b = protectedRoomPointers(remote)
  if (a && b && (a.setId !== b.setId || accountRoomKinds.some(k => a[k].room !== b[k].room || a[k].mk !== b[k].mk))) throw new Error('conflicting account room manifests')
  return applyProtectedRoomPointers(record, b?.phase === 'active' ? b : a || b)
}

export function roomDirectoryTag(record) {
  const m = protectedRoomPointers(record)
  return m ? m.phase + '.' + m.setId : undefined
}
