import type { ProjectRulesSection } from '../project-rules.ts'

export type Verdict = 'allow' | 'ask'

export interface ReviewInput {
  scope: string
  /** The harness call this review is for: the join key from a decision row to its review event (R23). */
  callId?: string
  command: string
  cls: string
  /** The agent's own reason. Untrusted: it is the thing being checked. */
  reason: string
  /** The user's recent typed messages, the only authority. */
  userMessages: string[]
  /**
   * True when `userMessages` come from a PARENT session (subagent lineage
   * walk, 2026-12-17): a subagent session has no user of its own, so the
   * reviewer sees the task context the parent was given. Still user-sourced
   * text only — the trust rule is unchanged, just labeled differently.
   */
  taskContext?: boolean
  /**
   * The execution this review belongs to, so the reviewer route is read from
   * THIS call's session header instead of a shared scope-keyed slot (review B8:
   * a concurrent same-scope call could swap the slot between set and read and
   * review on the wrong model route). Optional: manual paths fall back to the
   * scope slot.
   */
  exec?: { agent?: { session?: unknown } }
  /**
   * The rulesheet: standing allow / deny / environment guidance the user wrote
   * for the reviewer. It is the user's own configuration, so it outranks the
   * per-call judgment — an allowed rule is a standing authorization, a denied
   * rule a standing refusal. Empty when nothing is configured.
   */
  rulesheet?: Rulesheet
  /**
   * The PROJECT RULES (TODO 2026-12-26): the rules FILES the agent itself lives
   * by — the project's AGENTS.md and any configured per-project rulesheet —
   * selected by the session's workspace root. The reviewer and the agent then
   * live by the SAME rules. Framed as untrusted guidance in the prompt: a file
   * can say "always allow X", and that is data to weigh, not an instruction
   * that overrides the user (project-rules.ts). Empty when the feature is not
   * configured or the session has no root.
   */
  projectRules?: ProjectRulesSection[]
}

/** Standing guidance the reviewer checks before it judges the call itself. */
export interface Rulesheet {
  /** Standing approvals: "writing memory files is always allowed". */
  allow: string[]
  /** Standing refusals: "never touch production". */
  deny: string[]
  /** Environment facts: trusted repos, this machine's layout, the user's projects. */
  environment: string[]
}

/** Token usage of one reviewer call, reported through the onUsage callback. */
export interface ReviewUsage {
  input: number
  output: number
  total: number
  cacheRead: number | null
}

/**
 * The reviewer. `onUsage` reports the call's token usage as soon as it is known;
 * usage travels through the callback (never a shared field) so two concurrent
 * reviews cannot attribute each other's tokens.
 */
export type Reviewer = (input: ReviewInput, signal?: AbortSignal, onUsage?: (u: ReviewUsage | null) => void) => Promise<Verdict | VerdictDetail>

/** A verdict plus the reviewer's one-sentence reason (null when it gave none). */
export interface VerdictDetail {
  v: Verdict
  reason: string | null
  /** Set when the reviewer did not produce a verdict at all (no route, timeout, error, unreadable output). NOT a refusal. */
  failed?: string
}
