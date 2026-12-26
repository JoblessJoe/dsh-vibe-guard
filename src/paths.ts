/**
 * The plugin's own file locations. One definition each (code review
 * 2026-12-26, JUST-NAMING-IT 9): the tier file, the rules store and the
 * telemetry DB all live under ~/.dsh/, and the three paths were spelled out
 * separately in index.ts / index.ts / telemetry.ts.
 *
 * @module dsh-vibe-guard/paths
 */

import { join } from 'node:path'
import { homedir } from 'node:os'

/** The persisted default tier (what a restart restores). */
export const TIER_FILE = join(homedir(), '.dsh', 'vibe-guard-tier.json')

/** The append-only rules store (JSONL). */
export const RULES_FILE = join(homedir(), '.dsh', 'vibe-guard-rules.jsonl')

/** The local telemetry DB (opt-in; outside the repo, never published). */
export const TELEMETRY_DB = join(homedir(), '.dsh', 'vibe-guard', 'telemetry.sqlite')