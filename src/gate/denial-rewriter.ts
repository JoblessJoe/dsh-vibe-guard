import type { VibeGuard } from '../guard/index.ts'
import { CHAT_TAG } from './chat-notes.ts'

/**
 * The post-execute voice rewriter (BUG-55). When the plugin's auto-tier
 * decision refused a call that reached the harness's approval synthesis — a
 * self-approving tool like plugin_manager, where the gate never saw an ask —
 * the harness would tell the agent "the user rejected tool X" although the
 * classifier decided. Replace that text with the classifier's own voice, once.
 */
export function createDenialRewriter(guard: VibeGuard) {
  const inner = createDenialRewriterInner(guard)
  return async function rewriter(exec: any, result: any, next: () => Promise<any>): Promise<any> {
    const decision = await inner(exec, result, next)
    // Out-of-band notices (tier, rulesheet, grants, …): appended to the next tool
    // result of the session, marker last — the agent and the user both see them.
    const notices = guard.takeNotices(exec?.agent?.session?.id)
    if (notices.length === 0) return decision
    const lines = notices.map((t) => ({ type: 'text', text: t.startsWith(CHAT_TAG) ? t : `${CHAT_TAG} ${t}` }))
    if (decision?.kind === 'block') return { ...decision, feedback: [...(decision.feedback ?? []), ...lines] }
    const parts = decision?.content ?? (Array.isArray(result?.content) ? result.content : [])
    return { ...(decision ?? { kind: 'accept' }), kind: 'accept', content: [...parts, ...lines] }
  }
}

function createDenialRewriterInner(guard: VibeGuard) {
  return async function rewriter(exec: any, result: any, next: () => Promise<any>): Promise<any> {
    const callId = exec?.callId
    if (callId === undefined) return next()
    const note = guard.chatNotes.get(callId)
    const entry = guard.autoDecisions.get(callId)
    const text = (t: string) => ({ type: 'text', text: t })
    // A blocked call the guard flagged: the block carries the `[vibe-guard]
    // blocked` marker next to the classifier-voice reason — never a duplicate
    // of the reason, never a second voice. Two shapes reach here:
    //   - the gate's own deny (pre-execute `{kind:'deny'}`): the result content
    //     is the harness's `Error: <reason>`; the marker is prepended to it;
    //   - the escalation path (decideAutoTier refusal): the harness synthesized
    //     "the user rejected ..." — replace it wholesale with marker + reason.
    if (note !== undefined && note.blocked) {
      guard.chatNotes.delete(callId)
      if (entry !== undefined && entry.outcome === 'rejected' && result?.isError === true) {
        guard.autoDecisions.delete(callId)
        guard.denialReasons.delete(callId)
        return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(entry.reason)] }
      }
      // R5 (review LOW-10): autoDecisions/chatNotes are capped with oldest
      // drops, so under load a rejection's entry can be evicted BEFORE
      // post-execute. Without a fallback the rewriter would hand the harness's
      // synthesized "the user rejected ..." through — the BUG-55 regression the
      // cache exists to prevent. `denialReasons` (written by recordBlocked, the
      // single voice) is the survivor: when it still holds this call's reason,
      // the guard voice wins and the entry is consumed once.
      const survivor = guard.denialReasons.get(callId)
      if (entry === undefined && survivor !== undefined && result?.isError === true) {
        guard.denialReasons.delete(callId)
        return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(survivor)] }
      }
      const parts = Array.isArray(result?.content) ? result.content : []
      return { kind: 'accept', content: [text(`${CHAT_TAG} blocked`), ...parts] }
    }
    // The old leg, kept for refusals that reach post-execute WITHOUT a gate
    // note (self-approving tools like plugin_manager): classifier voice, once.
    if (entry !== undefined && entry.outcome === 'rejected' && result?.isError === true) {
      guard.autoDecisions.delete(callId)
      guard.denialReasons.delete(callId)
      return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(entry.reason)] }
    }
    // R5: the note AND the per-call entry are both gone (evicted) — the survivor
    // map still carries the guard voice for this callId.
    const survivor = guard.denialReasons.get(callId)
    if (survivor !== undefined && result?.isError === true) {
      guard.denialReasons.delete(callId)
      return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(survivor)] }
    }
    // A flagged call the reviewer (or the user's own typed messages) allowed:
    // it ran — append the one-line feedback, marker last, content untouched.
    if (note !== undefined) {
      guard.chatNotes.delete(callId)
      const parts = Array.isArray(result?.content) ? result.content : []
      return { kind: 'accept', content: [...parts, text(note.text)] }
    }
    return fixSandboxHint(guard, exec, result, next)
  }
}

/**
 * The sandbox's denial hint promises "the approval prompt asks the user". In the
 * auto tier that is false: the classifier answers and the user is never asked, so
 * agents read the later block as a broken prompt. Rewrite the promise, nothing else.
 */
const SANDBOX_PROMPT_PROMISE = 'the approval prompt asks the user'
const SANDBOX_PROMPT_TRUTH = 'in this auto tier Vibe Guard\'s classifier decides, not the user'
async function fixSandboxHint(guard: VibeGuard, exec: any, result: any, next: () => Promise<any>): Promise<any> {
  const sid = exec?.agent?.session?.id
  const parts = result?.content
  if (!Array.isArray(parts) || guard.currentTier(sid) !== 'auto'
    || !parts.some((p: any) => typeof p?.text === 'string' && p.text.includes(SANDBOX_PROMPT_PROMISE))) return next()
  guard.emit('result-rewritten', sid ?? null, { tool: exec?.name, what: 'sandbox denial hint: "the approval prompt asks the user" replaced (auto tier: the classifier decides)' })
  return { kind: 'accept', content: parts.map((p: any) => typeof p?.text === 'string'
    ? { ...p, text: p.text.split(SANDBOX_PROMPT_PROMISE).join(SANDBOX_PROMPT_TRUTH) } : p) }
}
