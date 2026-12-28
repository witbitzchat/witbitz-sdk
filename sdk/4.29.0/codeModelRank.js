// codeModelRank.js — HOW CODE ORDERS A COMPUTER'S MODELS AND WHICH ONE IT FALLS BACK TO. One rule for the app (codeCatalog.js
// catalogFromProviders) and the SDK (sdkComputers.js modelCatalog). Sync sweep 2026-12-06: the SDK kept each provider's own
// order and tried every provider's default in turn, so with no usable configured model it could fall back to another model
// than the app — and its attachment warning judged a file against that one.

/** The operator's declared models (GET /config, projected by the connector: names only) → Map ref → their order. */
export function declaredOrder (config) {
  const order = new Map()
  const providers = (config && config.provider) || {}
  for (const [pid, p] of Object.entries(providers)) for (const id of Object.keys((p && p.models) || {})) order.set(`${pid}/${id}`, order.size)
  return order
}

/** One provider's [id, model] entries: what the operator declared first, in their order; then the rest in the server's
 *  order (the server lists its built-in routes first — on the owner's box two that need further setup led the menu). */
export function sortByDeclared (pid, entries, declared) {
  const rank = (id, i) => { const r = declared.get(`${pid}/${id}`); return r !== undefined ? r : declared.size + i }
  return entries.map((e, i) => [e, rank(e[0], i)]).sort((a, b) => a[1] - b[1]).map(([e]) => e)
}

/** The model used when none is chosen: the configured one, else the FIRST provider's default (in the providers' order),
 *  else the first model offered — each only if it is offered. '' when nothing is. */
export function codeFallback ({ configModel, providers = [], defaults, offered = [] }) {
  const has = (ref) => offered.some((m) => m.ref === ref)
  const first = providers.find((p) => defaults && defaults[p.id])
  return [configModel, first && `${first.id}/${defaults[first.id]}`, offered[0] && offered[0].ref].find((r) => r && has(r)) || ''
}
