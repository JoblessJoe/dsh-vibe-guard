import type { EffectClass } from '../classifier/index.ts'

export type Mode = 'auto' | 'ask' | 'deny'

/** The agent-facing line on every blocked call: escalate, do not work around it. */
export const ESCALATE_HINT = 'Blocked. Do not retry another way — escalate to the user (approval prompt, or ask for the access you need).'

/** Per-class tri-state override, user-configurable. */
export type ClassTable = Record<EffectClass, Mode>

/** The original posture: ask at every boundary, and never auto-allow what the parser cannot read. */
export const STRICT_TABLE: ClassTable = {
  'read-only': 'auto', 'workspace-write': 'auto', exec: 'ask', 'outside-workspace': 'ask',
  network: 'ask', destructive: 'ask', secrets: 'ask', 'rule-write': 'ask',
}

/** Vibe Guard off: the host's own sandbox/approval rules decide. Rule-write and the
 *  opaque-command floor keep their guard — the promise "never auto-allow what cannot
 *  be parsed" holds at every tier. Secrets are reviewable, not hard-blocked. */
export const OFF_TABLE: ClassTable = {
  'read-only': 'auto', 'workspace-write': 'auto', exec: 'ask', 'outside-workspace': 'auto',
  network: 'auto', destructive: 'auto', secrets: 'ask', 'rule-write': 'ask',
}

/** Default "steer" posture: work flows; only destructive and non-fetch network calls are stopped, and the model is asked to reflect first. */
export const DEFAULT_TABLE: ClassTable = {
  'read-only': 'auto',
  'workspace-write': 'auto',
  exec: 'auto',
  'outside-workspace': 'auto',
  network: 'auto',
  destructive: 'ask',
  secrets: 'ask',
  // The rule tool can never be auto-allowed: a rule is written only by a
  // confirmed call. Policy.resolve refuses to auto-allow this class even if the
  // table is set to auto, so the requirement is enforced by the gate.
  'rule-write': 'ask',
}
