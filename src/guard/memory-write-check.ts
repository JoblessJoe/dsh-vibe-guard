import type { ClassifiedCall } from '../classifier/index.ts'
import { isMemoryPath } from '../memory.ts'

/**
 * True when this call is a memory write: it touches the agent's own memory
 * without carrying anything stricter through it. Memory writes are never
 * blocked (BUG-35): not by the class table, not by a user deny rule, not by
 * the secrets filename heuristic — a memory file named `token.md` is a note,
 * not a credential store.
 *
 * The test is "ANY resolved path lives under a memory root", not "every": a
 * compound command like `echo x >> memory/y.md` carries stray operand paths
 * (the word `x` resolves to a non-memory path) that are not real targets, and
 * an every-paths test would reject legitimate memory writes over them (review
 * B7). The stricter classes are excluded below, so what cannot be smuggled
 * through: network (memory flowing OUT is exfiltration), destructive
 * (deleting memory is a different act), exec (runs unseen code), rule-write.
 * A `secrets` class passes only when EVERY path is memory — then it is the
 * filename heuristic firing on a note; a real secret path
 * (`cat ~/.ssh/id_rsa | tee memory/x.md`) keeps the tier.
 */
export function isMemoryWrite(call: ClassifiedCall, memoryRoots: string[], root?: string): boolean {
  if (memoryRoots.length === 0 || call.opaque || call.paths.length === 0) return false
  if (!['read-only', 'workspace-write', 'outside-workspace', 'secrets'].includes(call.cls)) return false
  if (call.cls === 'secrets') return call.paths.every((p) => isMemoryPath(p, memoryRoots))
  // R8: a memory path only lifts the call when every OTHER path is a stray operand
  // word (resolves inside the workspace). `cp /tmp/x ~/.bashrc memory/` keeps its tier.
  if (!call.paths.some((p) => isMemoryPath(p, memoryRoots))) return false
  return call.paths.every((p) => isMemoryPath(p, memoryRoots) || (root !== undefined && (p === root || p.startsWith(`${root}/`))))
}
