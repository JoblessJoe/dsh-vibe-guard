import type { VibeGuard } from '../guard/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'
import { blockedLead, REVIEWER_FAILURE_HEAD } from '../strings.ts'

/**
 * The guard's own block voice (BUG-53/BUG-55): names the decider, states the
 * user never saw the call, and forbids workarounds. Every auto-tier block the
 * plugin can produce goes through this, so the agent never reads a classifier
 * or policy block as a USER rejection. The lead sentence is the shared
 * `blockedLead` (strings.ts) — the system-prompt guide quotes the same phrase.
 */
export function classifierDenyReason(decider: string, head: string): string {
  const lead = `${blockedLead(decider)} ${head}.`
  // A reviewer failure is not a verdict: one retry is the right move, not "do not retry".
  if (head.includes(REVIEWER_FAILURE_HEAD)) return `${lead} Retry the exact call once; if it fails again, explain to the user.`
  const tail = ' Do not retry or work around it; explain to the user and ask how to proceed.'
  // Only the classifier reads the user's chat; the deterministic policy ignores it.
  return decider === 'auto-approval classifier'
    ? `${lead}${tail} If the user says in chat that they want this, the classifier will see that on the next try.`
    : `${lead}${tail}`
}

/**
 * The single voice for auto-tier decisions (review R1): ONE pair of recorders
 * that every auto-tier block/allow goes through — the gate's own conversion AND
 * decideAutoTier's backstop — so the agent reads one voice no matter which
 * site decided. The per-site `head` still names that site's actual reason; the
 * helper owns the audit row and the guard-voice wrapper around it.
 */
export interface AutoTierSite {
  guard: VibeGuard
  scope: string
  callId: string | undefined
  tool: string
  command: string
  fingerprint: string
  cls: string
  provenance: 'reviewer' | 'class-default'
  /** Present on the gate's own rows (it measured the call); absent on decideAutoTier's. */
  latencyMs?: number
  /** Sandbox level the call escalated to, when it did. */
  sandbox?: string
}

/** Record one blocked auto-tier call: a single audit row plus the guard-voice
 *  deny reason the caller hands the agent (never the harness's "user rejected").
 *  Also records the reason against the callId in `guard.denialReasons` (R5):
 *  autoDecisions and chatNotes are capped with oldest-drops, so under load a
 *  rejection's entry could be evicted before post-execute and the rewriter
 *  would fall through to the harness's "the user rejected ..." synthesis. This
 *  map is the voice survivor — only rejections land in it, and the rewriter
 *  consumes the entry once the voice has been delivered. */
export function recordBlocked(site: AutoTierSite & { decider: string; head: string }): string {
  site.guard.audit.record({
    id: site.callId ?? crypto.randomUUID(), at: Date.now(), session: site.scope,
    tool: site.tool, command: site.command, fingerprint: site.fingerprint,
    cls: site.cls, outcome: 'deny',
    reason: `blocked: ${site.head} — not a user decision; the user never saw this call.`,
    provenance: site.provenance,
    ...(site.latencyMs !== undefined ? { latencyMs: site.latencyMs } : {}),
  })
  const agentReason = classifierDenyReason(site.decider, site.head)
  if (site.callId !== undefined) {
    if (site.guard.denialReasons.size >= CALL_MAP_CAP) {
      const oldest = site.guard.denialReasons.keys().next()
      if (!oldest.done) site.guard.denialReasons.delete(oldest.value)
    }
    site.guard.denialReasons.set(site.callId, agentReason)
  }
  return agentReason
}

/** Record one allowed auto-tier call: exactly one audit row with the FINAL outcome. */
export function recordAllowed(site: AutoTierSite & { reason: string }): void {
  site.guard.audit.record({
    id: site.callId ?? crypto.randomUUID(), at: Date.now(), session: site.scope,
    tool: site.tool, command: site.command, fingerprint: site.fingerprint,
    cls: site.cls, outcome: 'auto', reason: site.reason, provenance: site.provenance,
    ...(site.sandbox !== undefined ? { sandbox: site.sandbox } : {}),
    ...(site.latencyMs !== undefined ? { latencyMs: site.latencyMs } : {}),
  })
}
