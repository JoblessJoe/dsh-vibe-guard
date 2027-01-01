import { GUIDE_BLOCK_NOTE } from '../strings.ts'

/**
 * Agent-facing guide (injected as a system-prompt section). It makes the mechanism
 * discoverable: the agent learns WHAT its permission setting is, that standing rules
 * exist and the user can edit them, and that it should PROPOSE an edit when a block
 * was caused by a rule the user no longer wants — or when the user wants a new rule.
 * The opening line is chosen per tier at assembly time; it changes no decision.
 */
/** The shared body. Tier-neutral; the reviewer's question + the rulesheet. */
const GUIDE_REST = `The tier can differ per session and can change mid-session: call vibe_guard_status (field "mode") for yours; a "[vibe-guard]" line on a tool result tells you when it changes. The reviewer's one question: is this call needed to finish the user's task, and destructive in an unknown way? Needed and not newly-destructive → runs; otherwise → blocked. It checks the standing RULESHEET (allow/deny rules you can edit yourself: in the Vibe Guard tab, via vibe_guard_rulesheet, or in the profile config) — and, when configured, the project's own rules files (its AGENTS.md) — first. Propose rule edits when a block was a stale rule or the user states a preference; apply after they confirm. Memory writes are always allowed. Reads and writes inside a project the user NAMED in their own messages ("pls change the code in project X") are never blocked — no review, no prompt.`

/** The auto-tier head: no prompts; a block means rethink, then ask. */
const GUIDE_AUTO_HEAD = `Vibe Guard auto tier: automatic approvals between the sandbox and full access. No approval prompts reach the user — a reviewer LLM judges flagged calls against your task, in context (the same command can pass in one worktree and be blocked in another). When BLOCKED: rethink and find a safer way if one exists; if the blocked action really is what's needed, finish your turn and ask the user — their "yes" in chat is what the reviewer sees next. Never promise a prompt or wait for one. ${GUIDE_BLOCK_NOTE} Rule confirmations and explicit sandbox-escalation requests are the only things that reach the user.
` + GUIDE_REST

/** The ask-tier head: prompts are literal here. */
const GUIDE_ASK_HEAD = `Vibe Guard ask tier: guard on, NO auto-review — flagged calls become real approval prompts to the user; you may tell them one is coming.
` + GUIDE_REST

/**
 * The guide for one prompt assembly. The head follows the SESSION's tier when the
 * assembly names its session (`scope.id`); otherwise the guard's default tier,
 * which a restart restores from the tier file (B5/T23).
 */
export function guideText(core: { currentTier(sessionId?: string): 'auto' | 'ask' }, assembleCtx?: unknown): string {
  const sid = (assembleCtx as { scope?: { id?: unknown } } | undefined)?.scope?.id
  const tier = core.currentTier(typeof sid === 'string' ? sid : undefined)
  return tier === 'ask' ? GUIDE_ASK_HEAD : GUIDE_AUTO_HEAD
}
