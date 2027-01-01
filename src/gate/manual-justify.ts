import type { VibeGuard } from '../guard/index.ts'
import { classify, resolvePath } from '../classifier/index.ts'

/**
 * What the manual `vibe_guard_justify` tool tells the agent. In the auto tier an
 * `ask` verdict is a REFUSAL — the user is never asked — and a reviewer that
 * failed produced no verdict at all; only the ask tier really asks the user.
 */
export function justifyOutcome(guard: VibeGuard, scope: string, fp: string, verdict: string): { verdict: string; next: string } {
  if (verdict === 'allow') return { verdict, next: 'Run the exact command again now; it passes.' }
  const failure = guard.reflect?.peekFailure(scope, fp) ?? null
  if (failure !== null) {
    return { verdict: 'failed', next: `The reviewer could not decide (${failure}). This is a reviewer failure, not a verdict on the command; you may call this once more.` }
  }
  if (guard.currentTier(scope) === 'auto') {
    const why = guard.reflect?.peekReason(scope, fp) ?? null
    return { verdict: 'refused', next: `Blocked by the auto-approval classifier, not the user${why !== null ? `: ${why}` : ''} — do not retry or work around it; explain to the user instead.` }
  }
  return { verdict, next: 'Vibe Guard is off: run it again and the user will be asked.' }
}

/**
 * The `vibe_guard_justify` tool body, extracted from the plugin tool wiring so tests can
 * drive the real path (MED-4). Two fixes ride along: the scope fallback matches
 * the gate's ('session:anonymous' — 'current' was a key the gate never uses), and
 * the review goes through Reflector.justify WITHOUT a pre-reserved slot, so the
 * session cap counts manual justify calls too (issue 4): a tripped cap
 * short-circuits to `ask` without touching the reviewer.
 */
export async function justifyToolCall(guard: VibeGuard, args: { command?: unknown; reason?: unknown }, exec: any): Promise<{ verdict: string; next: string }> {
  const scope = exec?.agent?.session?.id ?? 'session:anonymous'
  const cwd = exec?.agent?.session?.header?.cwd ?? process.cwd()
  const command = String(args.command ?? '')
  const call = classify('bash', { command }, cwd, resolvePath)
  // Ownership-based: a parallel call's in-flight exec must not be replaced
  // (or deleted) by this one.
  const ownsExec = !guard.execByScope.has(scope)
  if (ownsExec) guard.execByScope.set(scope, exec)
  try {
    const verdict = await guard.reflect!.justify({
      scope, command, cls: call.cls,
      reason: `agent claim (untrusted): ${String(args.reason ?? '(none)')}`,
      userMessages: guard.userText?.recent(scope) ?? [],
      exec,
    }, call.fingerprint, exec?.signal)
    return justifyOutcome(guard, scope, call.fingerprint, verdict)
  } finally { if (ownsExec) guard.execByScope.delete(scope) }
}
