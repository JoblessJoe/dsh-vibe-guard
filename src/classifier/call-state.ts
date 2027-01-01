import type { EffectClass } from './effect-class.ts'
import type { ClassifiedCall } from './classified-call.ts'

/** What the classifier accumulates while it walks the subcommands of one call. */
export interface CallState {
  cls: EffectClass
  insideWorkspace: boolean
  /** True when some part could not be read safely. */
  opaque: boolean
  /** Moved by `cd` within this one command. */
  cwd: string
  paths: string[]
  hosts: string[]
}

/** The fixed inputs every classification step reads. */
export interface ClassifyContext {
  tool: string
  /** The full command string (empty for path tools). */
  command: string
  workspaceRoot: string
  home: string
  resolvePath: (p: string, home?: string) => string
  /** Classify a nested command (a `find -exec` payload) with the same tool and root. */
  classifyNested: (command: string) => ClassifiedCall
}
