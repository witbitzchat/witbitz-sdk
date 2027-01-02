// spaces/public/codeModes.js — the Code composer's ACCEPT EDITS mode, as OpenCode permission rules.
//
// The owner, beside Claude Code's modes: "What about an equivalent of accept edits" — and chose "secrets still ask".
// Unlike Auto (decided by the connector), Accept edits is decided by OpenCode ITSELF: the page appends rules to the
// session (PATCH /session/:id {permission}), so it holds with every phone closed and on any connector.
//
// Measured on opencode 1.18.30 (the evaluator and matcher below are copied from its bundle, and a real turn confirmed it):
//   • evaluate = rules.flat().findLast(match permission && match pattern) ?? ask — the LAST matching rule wins
//   • PATCH /session/:id {permission} APPENDS to the session's rules; it never replaces them
//   • the edit/write/apply_patch tools ask as `edit`, with the path RELATIVE to the worktree ("src/a.ts", ".env")
//   • a wildcard `*` crosses "/", the match is anchored and case-sensitive
// So switching appends: Accept edits = allow every edit, then ask again for protected files; Manual = one "ask" rule.
// Edits outside the project still ask first through `external_directory`, which these rules never touch.

/** OpenCode 1.18 Wildcard.match. */
export const unsuitableCodeModels = catalog => (catalog || []).filter(m => m?.maxTools).map(m => String(m.wire || '')).filter(Boolean)

export function wildcardMatch(str, pattern) {
  const s = String(str).replaceAll('\\', '/')
  let re = String(pattern).replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  if (re.endsWith(' .*')) re = re.slice(0, -3) + '( .*)?'
  return new RegExp('^' + re + '$', 's').test(s)
}

/** OpenCode 1.18 Permission.evaluate over one ruleset → 'allow' | 'ask' | 'deny'. */
export function evaluateRules(permission, pattern, rules) {
  const hit = (Array.isArray(rules) ? rules : []).findLast((r) => r && wildcardMatch(permission, r.permission) && wildcardMatch(pattern, r.pattern))
  return hit ? hit.action : 'ask'
}

// Protected files — the same families tools/code-auto.mjs keeps out of Auto's fast allow. Each name is matched at the
// project root AND under any folder ("*/" — a wildcard crosses "/"). OpenCode's match is case-sensitive, so the common
// spellings are listed.
const DIRS = ['.git', '.ssh', '.aws', '.gnupg', '.kube', '.docker']
const NAMES = ['.env', '.env.*', '.npmrc', '.netrc', '.pypirc', ...['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'].flatMap((k) => [k, k + '.pub'])]
const KEY_EXTS = ['pem', 'key', 'p12', 'pfx', 'jks', 'keystore'].flatMap((e) => [e, e.toUpperCase()])
const WORDS = ['secret', 'Secret', 'SECRET', 'credential', 'Credential', 'CREDENTIAL']
const SAFE_ENV = ['.env.example', '.env.sample', '.env.template', '.env.dist']

const rule = (pattern, action) => ({ permission: 'edit', pattern, action })
const atAnyDepth = (p) => [p, '*/' + p]

/** Appended to switch a session to Accept edits. */
export function acceptEditsRules() {
  return [
    rule('*', 'allow'),
    ...NAMES.flatMap(atAnyDepth).map((p) => rule(p, 'ask')),
    ...SAFE_ENV.flatMap(atAnyDepth).map((p) => rule(p, 'allow')), // a template is not a secret — but only here: the
    ...DIRS.flatMap((d) => atAnyDepth(d + '/*')).map((p) => rule(p, 'ask')), // asks after it still win (.git/…, secrets/…)
    ...KEY_EXTS.map((e) => rule('*.' + e, 'ask')),
    ...WORDS.map((w) => rule('*' + w + '*', 'ask')),
  ]
}

/** Appended to go back: the last matching rule wins, so one rule undoes all of the above. */
export const askEditsRules = () => [rule('*', 'ask')]

/** Whether a session's rules let an ordinary edit through without asking — how the chip knows the mode. */
export const acceptsEdits = (rules) => evaluateRules('edit', 'src/index.ts', rules) === 'allow'

// ── FULL ACCESS — the agent works without asking (the owner, 2026-12-23: "can we have full access settings like chatgpt").
// Like Codex's "Full access": every permission our sessions ask for (opencodeWire.js OC_ASK_PERMISSIONS — commands, edits
// of ANY file, web fetches, subagents, skills, folders outside the project) is allowed for THIS session, by OpenCode's own
// rules, so it holds with every phone closed. What it never does: open a door a rule DENIES (a deny stays a deny, its
// scoped denies are carried after the allow). The agent's own questions still come to you — they are not permissions.
// Leaving it appends "ask" again for each permission, then the folders the person allowed and every deny, as the SDK's
// mode switch does (sdkComputers.js setApprovalMode) — the last match wins, so the session is exactly Manual or Accept edits.
export const FULL_ACCESS_PERMISSIONS = ['bash', 'edit', 'webfetch', 'websearch', 'task', 'skill', 'external_directory'] // = OC_ASK_PERMISSIONS (codeModes.test.mjs holds them equal)

const lastStar = (rules, p) => (Array.isArray(rules) ? rules : []).findLast((r) => r && typeof r.permission === 'string' && wildcardMatch(p, r.permission) && r.pattern === '*')
const deniedOutright = (rules, p) => lastStar(rules, p)?.action === 'deny'
/** The rules to carry after a '*' rule for `p`: every scoped deny, and for folders every scoped rule (an allowed folder). */
function scopedAfter(rules, p) {
  const keep = new Map()
  for (const r of Array.isArray(rules) ? rules : []) {
    if (!r || r.permission !== p || r.pattern === '*') continue
    if (r.action === 'deny' || p === 'external_directory') keep.set(r.pattern, r)
  }
  return [...keep.values()]
}

/** Appended to switch a session to Full access. */
export function fullAccessRules(rules) {
  return FULL_ACCESS_PERMISSIONS.filter((p) => !deniedOutright(rules, p))
    .flatMap((p) => [{ permission: p, pattern: '*', action: 'allow' }, ...scopedAfter(rules, p).filter((r) => r.action === 'deny')])
}

/** Appended to leave Full access for Manual (or Accept edits): every permission asks again; allowed folders and denies are kept. */
export function leaveFullAccessRules(rules, { accept = false } = {}) {
  return FULL_ACCESS_PERMISSIONS.filter((p) => !deniedOutright(rules, p))
    .flatMap((p) => [...(p === 'edit' && accept ? acceptEditsRules() : [{ permission: p, pattern: '*', action: 'ask' }]), ...scopedAfter(rules, p)])
}

// How the chip knows: a command, a secret's edit and a folder outside the project all pass without asking.
const FULL_PROBES = [['bash', 'git push'], ['edit', '.env'], ['external_directory', '/witbitz-probe/*']]
export const fullAccessOn = (rules) => FULL_PROBES.every(([p, pattern]) => evaluateRules(p, pattern, rules) === 'allow')
