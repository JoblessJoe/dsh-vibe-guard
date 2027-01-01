import type { Context } from '@deepseek-ai/cordis'
import { setLogSink } from '../log.ts'

/** Write a warning to the host logger, or the console when the host has none. */
export function warnHost(ctx: Context, message: string): void {
  const logger = (ctx as any).logger
  if (typeof logger?.warn === 'function') logger.warn(message)
  else console.warn(message)
}

/** Fail-soft errors go to the host logger with a stable `[vibe-guard] component:` prefix. */
export function routeLogsToHost(ctx: Context): void {
  setLogSink((level, line) => {
    const l = (ctx as any).logger
    const fn = level === 'error' ? l?.error : l?.warn
    if (typeof fn === 'function') fn.call(l, line)
    else (level === 'error' ? console.error : console.warn)(line)
  })
}
