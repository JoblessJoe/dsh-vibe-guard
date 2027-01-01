/**
 * The host is reached through the /api channel, not a service read: a client
 * plugin runs in the browser against the module table and cannot read a host
 * service (same shape as dsh-projects).
 */
export const api = (p: string) => '/api/dsh-vibe-guard/' + p

/** C1: a non-2xx response is an error, never a body. The old version returned
 *  error JSON (or threw on an HTML error page) and callers cast it to a view —
 *  a 500 turned into a white-screen tab. */
export async function getJson(path: string): Promise<any> {
  const res = await fetch(api(path), { headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`)
  return res.json()
}

export async function postJson(path: string, body: unknown): Promise<any> {
  const res = await fetch(api(path), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`POST ${path}: HTTP ${res.status}`)
  return res.json()
}
