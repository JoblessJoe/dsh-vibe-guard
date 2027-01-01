/**
 * `/api/dsh-vibe-guard` JSON routes — the only way the client half can read the
 * host's state. A client plugin cannot read a host service: the client runs in the
 * browser against the module table, and the host/client boundary is the /api channel
 * (same shape as dsh-projects).
 *
 * Routes are read-only except revoke, which is a user action: the agent can never
 * add a grant, and the deny tier is never upgradable.
 *
 * @module dsh-vibe-guard/routes
 */

import type { VibeGuard } from './guard.ts'
import type { Tier } from './tier.ts'
import type { RulesheetFile } from './rulesheet-store.ts'
import { classify, resolvePath } from './classifier/index.ts'
import { redactText, redactValue } from './redact.ts'
import { userNamedProject, USER_PROJECT_CLASSES } from './gate/index.ts'

/** Same marker as gate.ts CHAT_TAG (kept literal: gate.ts imports the guard, not the routes). */
const CHAT_TAG_R = '[vibe-guard]'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/**
 * Defense in depth for every route. The host gateway already fences every
 * /api request (`packages/client/connection/src/api-request-trust.ts`: Host fence,
 * `sec-fetch-site: cross-site` refusal, Origin fence), so a cross-site POST from a
 * browser cannot reach these. The checks here cost nothing and keep the routes safe
 * even if they were ever served behind a different front door. A non-browser local
 * client (curl, the CLI) sends no Sec-Fetch-Site and no Origin and is unaffected.
 *
 * Origin (review B11): when an Origin header IS present it must be same-origin —
 * a DNS-rebinding page or another local origin cannot read the decision history
 * (commands, fingerprints, session ids) even if the gateway fence regresses.
 *
 * The GET routes (state, decisions) check BOTH fences too: they are read-only,
 * but they leak commands, fingerprints and session ids, and a cross-site embed
 * that could read them would be a (limited) information disclosure. The fence is
 * uniform now; there is no read/write split to remember.
 */
const crossSite = (request: Request): boolean =>
  request.headers.get('sec-fetch-site') === 'cross-site'

const foreignOrigin = (request: Request): boolean => {
  const origin = request.headers.get('origin')
  if (origin === null || origin === '') return false
  try {
    return new URL(origin).host !== new URL(request.url).host
  } catch {
    return true // unparseable Origin: refuse
  }
}

/** Session ids are scope keys: reject control characters and absurd lengths so a
 *  caller cannot spray unbounded scope-keyed state (review B11). */
const sessionKeyOk = (s: string): boolean => s.length <= 200 && !/[\u0000-\u001f\u007f]/.test(s)

export interface Route {
  path: string
  methods: string[]
  handle: (request: Request) => Promise<Response>
}

/** A per-session reviewer route pin, as accepted by the review-route route. */
export interface RoutePin {
  provider?: string
  model?: string
  reasoningEffort?: string
}

/** Read/write seam for the per-session reviewer route pin (see buildRoutes). */
export interface RouteControl {
  /** The pin for one session, or null when it reviews on the deployment default. */
  get: (sessionId: string) => RoutePin | null
  /** Set (or, with null, clear) the pin. `current` maps to the requesting session id when known. */
  set: (sessionId: string, pin: RoutePin | null) => void
}

/**
 * @param guard - the policy core.
 * @param applyTier - moves the TWO REAL KNOBS for a session
 *   (`setSandboxMode` + `setApprovalPolicy`). Without it the route would only
 *   change plugin state, which is exactly the bug this fixes: a tier pick in the
 *   picker must change what the session actually does, not just what the tab shows.
 * @param routeControl - optional. The per-session reviewer route pin: GET reads
 *   it, POST sets it (empty body clears). Overrides the deployment's
 *   `autoReview.provider`/`model` for ONE session. Without it the route reports
 *   `pinned: null` and a POST is a no-op.
 */
export function buildRoutes(
  guard: VibeGuard,
  applyTier: (sessionId: string, tier: Tier) => void = () => {},
  routeControl?: RouteControl,
): Route[] {
  return [
    {
      path: '/api/dsh-vibe-guard/state',
      methods: ['GET'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const url = new URL(request.url)
        const session = url.searchParams.get('session') ?? 'current'
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        return json(redactValue(guard.view(session)))
      },
    },
    {
      path: '/api/dsh-vibe-guard/decisions',
      methods: ['GET'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const url = new URL(request.url)
        const session = url.searchParams.get('session') ?? 'current'
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        // C1/C5: `persisted=1` reads the telemetry DB (survives restarts) with filters;
        // `format=jsonl` downloads it. Rows are redacted at write time and again here.
        if (url.searchParams.get('persisted') !== '1') return json(redactValue(guard.audit.view(session)))
        const q = url.searchParams
        const num = (k: string): number | undefined => { const n = Number(q.get(k)); return q.get(k) !== null && Number.isFinite(n) ? n : undefined }
        const sess = q.get('session')
        const rows = redactValue(guard.telemetry?.query({
          session: sess !== null && sess !== 'current' ? sess : undefined,
          outcome: q.get('outcome') ?? undefined, cls: q.get('cls') ?? undefined,
          since: num('since'), until: num('until'), limit: num('limit'), withReview: q.get('review') === '1',
        }) ?? [])
        if (q.get('format') === 'jsonl') {
          return new Response(rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''), {
            headers: { 'content-type': 'application/x-ndjson', 'content-disposition': 'attachment; filename="vibe-guard-decisions.jsonl"' },
          })
        }
        return json({ ok: true, telemetry: guard.telemetry !== null, decisions: rows })
      },
    },
    {
      // C2: reviewer backstop status (read-only) …
      path: '/api/dsh-vibe-guard/reviewer',
      methods: ['GET'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const session = new URL(request.url).searchParams.get('session') ?? 'current'
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        return json({ ok: true, reviewer: guard.reflect?.status(session) ?? null })
      },
    },
    {
      // … and its user-sourced reset: the only state change here, and it is emitted
      // (telemetry + trajectory + a notice to the agent) like every other one.
      path: '/api/dsh-vibe-guard/reviewer/reset',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        if (guard.reflect === null) return json({ ok: false, code: 'noReviewer' }, 400)
        const body = await request.json().catch(() => ({})) as { session?: unknown }
        const session = String(body.session ?? 'current')
        if (!sessionKeyOk(session) || session === 'current') return json({ ok: false, code: 'invalidSession' }, 400)
        const before = guard.reflect.status(session)
        guard.reflect.reset(session)
        guard.backstopNoted.delete(session)
        guard.emit('reviewer-reset', session, { before, via: 'ui' },
          `${CHAT_TAG_R} the user reset the reviewer backstop (was ${before.failures} failures in a row, ${before.used}/${before.cap} reviews) — auto-review is available again.`)
        return json({ ok: true, reviewer: guard.reflect.status(session) })
      },
    },
    {
      // C3: dry-run. Runs the REAL classifier + policy on pasted text. Nothing is executed,
      // no reviewer call, no state touched (the live gate also has host-side steps — memory
      // roots, tier stand-down, reviewer — so `mode: ask` means "would go to the reviewer").
      path: '/api/dsh-vibe-guard/explain',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const body = await request.json().catch(() => ({})) as { command?: unknown; session?: unknown }
        const command = typeof body.command === 'string' ? body.command : ''
        if (command.trim() === '' || command.length > 20_000) return json({ ok: false, code: 'invalidCommand' }, 400)
        const session = String(body.session ?? 'current')
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        const root = guard.sessionRoot?.(session) ?? process.cwd()
        const call = classify('bash', { command }, root, (p) => resolvePath(p))
        const res = guard.policy.resolve({
          cls: call.cls, fingerprint: call.fingerprint, scope: session, host: call.hosts[0] ?? null, hosts: call.hosts,
          tool: 'bash', command: call.summary, path: call.paths[0] ?? null, ruleAction: call.fingerprint,
          commandPart: call.commandPart, opaque: call.opaque, insideWorkspace: call.insideWorkspace,
          project: guard.sessionRoot?.(session) ?? undefined, webResearch: guard.userText?.webResearchActive(session) === true,
        })
        // R21: mirror the gate's host-side steps so "would it run?" is not wrong. Same order as the
        // gate: memory write, then tier stand-down, then the user-named-project fast-path.
        let { mode, reason, provenance } = { mode: res.mode as string, reason: res.agentReason ?? res.reason, provenance: res.provenance as string }
        const memoryWrite = guard.isMemoryWrite(call, root)
        if (memoryWrite && res.mode !== 'deny') { mode = 'auto'; reason = "auto: memory write — the agent's own memory files are never blocked."; provenance = 'class-default' }
        else if (guard.currentTier(session) === 'ask' && call.cls !== 'secrets' && call.cls !== 'rule-write' && mode !== 'deny') { mode = 'auto'; reason = "auto: Vibe Guard is off for this session — the host's own rules decide."; provenance = 'class-default' }
        else if (mode === 'ask' && USER_PROJECT_CLASSES.has(call.cls) && !call.opaque && userNamedProject(guard, session, call.paths)) { mode = 'auto'; reason = 'auto: the user named this project in their own messages.'; provenance = 'user-instruction' }
        return json(redactValue({
          ok: true, root: guard.sessionRoot?.(session) ?? null, cls: call.cls, summary: call.summary, fingerprint: call.fingerprint, paths: call.paths,
          hosts: call.hosts, opaque: call.opaque, insideWorkspace: call.insideWorkspace,
          memoryWrite, mode, reason, provenance, hint: res.hint ?? null,
          note: mode === 'ask' ? 'ask = would go to the reviewer (auto tier) or to you (ask tier)' : undefined,
        }))
      },
    },
    {
      // C4: approved-≥N-times fingerprints from telemetry (read-only) …
      path: '/api/dsh-vibe-guard/suggestions',
      methods: ['GET'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const min = Number(new URL(request.url).searchParams.get('min') ?? 3)
        return json({ ok: true, suggestions: redactValue(guard.telemetry?.suggestions(Number.isFinite(min) ? min : 3) ?? []) })
      },
    },
    {
      // … and accept = the user adds an allow line to the reviewer rulesheet, through the same
      // store + emit as the rulesheet editor. Only a fingerprint that IS currently suggested.
      path: '/api/dsh-vibe-guard/suggestions/accept',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const body = await request.json().catch(() => ({})) as { fingerprint?: unknown }
        const hit = guard.telemetry?.suggestions(3).find((s) => s.fingerprint === body.fingerprint)
        if (hit === undefined) return json({ ok: false, code: 'notSuggested' }, 404)
        const cur = guard.rulesheets.view()
        // R12: the text is re-derived HERE from telemetry (the body only names a fingerprint),
        // collapsed to one line so it cannot add rulesheet-looking lines.
        const line = `The user routinely approves this exact command (approved ${hit.n}×): ${redactText(hit.command).replace(/[\s\u0085]+/g, ' ').trim().slice(0, 300)}`
        if (cur.allow.includes(line)) return json({ ok: true, rulesheet: cur })
        const res = guard.rulesheets.save({ ...cur, allow: [...cur.allow, line] })
        if (!res.ok) return json({ ok: false, code: res.code }, 400)
        guard.emit('rulesheet-edit', null, { allow: res.user.allow, deny: res.user.deny, environment: res.user.environment, via: 'suggestion' })
        guard.notifyAll(`${CHAT_TAG_R} the user added a reviewer allow rule from repeated approvals — it applies from the next review.`)
        return json({ ok: true, rulesheet: res.user })
      },
    },
    {
      path: '/api/dsh-vibe-guard/revoke',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const body = await request.json().catch(() => ({})) as { fingerprint?: string; session?: string }
        const fingerprint = String(body.fingerprint ?? '')
        if (fingerprint === '') return json({ ok: false, code: 'missingFingerprint' }, 400)
        // Revoke is user-sourced only. There is no route that adds a grant.
        const revoked = guard.revoke(fingerprint)
        const rs = typeof body.session === 'string' && sessionKeyOk(body.session) ? body.session : null
        guard.emit('revoke', rs, { fingerprint, ok: revoked, via: 'ui' },
          revoked ? `${CHAT_TAG_R} the user revoked a grant/rule (${fingerprint.slice(0, 60)}) — it no longer applies.` : undefined)
        if (revoked && rs === null) guard.notifyAll(`${CHAT_TAG_R} the user revoked a grant/rule (${fingerprint.slice(0, 60)}) — it no longer applies.`)
        return json({ ok: revoked, fingerprint })
      },
    },
    {
      path: '/api/dsh-vibe-guard/tier',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const body = await request.json().catch(() => ({})) as { session?: string; tier?: string }
        const tier = String(body.tier ?? '')
        if (tier !== 'auto' && tier !== 'ask') return json({ ok: false, code: 'invalidTier' }, 400)
        const session = String(body.session ?? 'current')
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        // The deny tier is never lifted by a tier change: applyTier keeps secrets = deny.
        // And the tier must move the session's real knobs, not just the class table.
        // applyTier (the injected knob mover) already applies the class table once —
        // applying it again here would be a no-op double write.
        // B12: the "from" is THIS session's previous tier — 'current' has no
        // session entry of its own, so it reads the default.
        const from = guard.currentTier(session === 'current' ? undefined : session)
        applyTier(session, tier)
        const view = guard.view(session)
        const tierLine = `${CHAT_TAG_R} the user switched Vibe Guard to the "${tier}" tier${tier === 'ask' ? ' (guard off: flagged calls become real prompts; only secrets, rule writes and deny rules keep their guard)' : ' (a reviewer decides flagged calls; no prompts)'}.`
        guard.emit('tier-change', session, { from, to: tier, via: 'ui' }, tierLine)
        if (session === 'current') guard.notifyAll(tierLine)
        return json({ ok: true, mode: view.mode, classes: view.classes })
      },
    },
    {
      // The per-session reviewer route pin: which model ONE session's reviews
      // run on. Empty body (POST) clears the pin → that session reviews on the
      // deployment default again. Read-only state + a user pin: no grant is
      // involved, and the deployment default still wins for every other session.
      path: '/api/dsh-vibe-guard/review-route',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const url = new URL(request.url)
        if (routeControl === undefined) return json({ pinned: null })
        if (request.method === 'GET') {
          const session = url.searchParams.get('session') ?? 'current'
          if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
          return json({ pinned: routeControl.get(session) })
        }
        const body = await request.json().catch(() => ({})) as { session?: unknown; provider?: unknown; model?: unknown; reasoningEffort?: unknown }
        const session = String(body.session ?? 'current')
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        const str = (v: unknown): string | undefined => typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined
        const pin: RoutePin = {
          ...str(body.provider) !== undefined ? { provider: str(body.provider) } : {},
          ...str(body.model) !== undefined ? { model: str(body.model) } : {},
          ...str(body.reasoningEffort) !== undefined ? { reasoningEffort: str(body.reasoningEffort) } : {},
        }
        const empty = pin.provider === undefined && pin.model === undefined && pin.reasoningEffort === undefined
        routeControl.set(session, empty ? null : pin)
        const routeLine = empty
          ? `${CHAT_TAG_R} the reviewer model pin was cleared — reviews use the default route.`
          : `${CHAT_TAG_R} the user pinned the reviewer to ${pin.provider ?? '(session provider)'}/${pin.model ?? '(session model)'}.`
        guard.emit('review-route-change', session, { pin: empty ? null : pin, via: 'ui' }, routeLine)
        return json({ ok: true, pinned: empty ? null : pin })
      },
    },
    {
      // The user's EDITABLE rulesheet (free-text allow/deny/environment lines).
      // GET reads the stored user sections; POST replaces them. This is a USER
      // action: the browser route is same-origin fenced, and the agent reaches the
      // same store only through a confirmed vibe_guard_rulesheet call. The
      // built-in floor is NOT stored here — it is re-added at review time (BUG-60).
      path: '/api/dsh-vibe-guard/rulesheet',
      methods: ['GET', 'POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        if (request.method === 'GET') return json({ ok: true, rulesheet: guard.rulesheets.view() })
        const body = await request.json().catch(() => ({})) as Record<string, unknown>
        const res = guard.rulesheets.save(body as Partial<RulesheetFile>)
        if (!res.ok) return json({ ok: false, code: res.code }, 400)
        guard.emit('rulesheet-edit', null, {
          allow: res.user.allow, deny: res.user.deny, environment: res.user.environment, via: 'ui',
        })
        guard.notifyAll(`${CHAT_TAG_R} the user edited the reviewer rulesheet (${res.user.allow.length} allow, ${res.user.deny.length} deny, ${res.user.environment.length} environment rules) — it applies from the next review.`)
        return json({ ok: true, rulesheet: res.user })
      },
    },
  ]
}
