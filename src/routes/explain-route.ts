import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import { classify, resolvePath } from '../classifier/index.ts'
import { userNamedProject, USER_PROJECT_CLASSES } from '../gate/index.ts'
import { redactValue } from '../redact.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** Dry-run: the REAL classifier + policy on pasted text. */
export function explainRoute(guard: VibeGuard): Route {
  return {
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
  }
}
