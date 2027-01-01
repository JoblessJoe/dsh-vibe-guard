/**
 * The vibe-check stage: one ordered pre-execute listener, its answerer
 * observer, the auto-tier decision and the post-execute voice rewriter.
 *
 * @module dsh-vibe-guard/gate
 */

export type { GateDecision, GateExec } from './gate-types.ts'
export { createGate } from './gate.ts'
export { createAnswerer } from './answerer.ts'
export { decideAutoTier } from './auto-tier.ts'
export { createDenialRewriter } from './denial-rewriter.ts'
export { aliasTool } from './tool-alias.ts'
export { userMessagesFor } from './session-messages.ts'
export { USER_PROJECT_CLASSES, userNamedProject } from './user-named-project.ts'
export { CHAT_TAG, chatNote, chatNoteAppend } from './chat-notes.ts'
export { classifierDenyReason, recordAllowed, recordBlocked, type AutoTierSite } from './block-voice.ts'
export { classifierHead } from './classifier-head.ts'
export { justifyOutcome, justifyToolCall } from './manual-justify.ts'
// The failure-head constant lives in strings.ts (shared with the guide side);
// re-exported so existing importers keep working.
export { REVIEWER_FAILURE_HEAD } from '../strings.ts'
