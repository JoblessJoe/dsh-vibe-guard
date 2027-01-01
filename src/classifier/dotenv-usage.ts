import { DISPLAY } from './command-vocabulary.ts'

/** A `.env` may be used and piped, not displayed: values masked, only counted/tested, or fed into another program. */
export function dotenvUsable(cmd: string, part: string, command: string): boolean {
  if (!DISPLAY.has(cmd)) return true // source, docker --env-file, ls, cp, test, node --env-file, ...
  if (/\s-\w*[qc]\w*(\s|$)/.test(part) && (cmd === 'grep' || cmd === 'rg')) return true // existence / count only
  if (/(cut\s+-d\s*=?\s*['"]?=?['"]?\s*-f\s*1|sed\s+(-E\s+|-r\s+)?['"]s(.)[^'"]*=[^'"]*\2=?<?[\w*]*>?\2|awk\s+-F\s*['"]?=['"]?\s+'\{\s*print\s+\$1\s*\}'|\|\s*wc\b)/.test(command)) return true
  // Piped into a consumer, not printed. `tee` is NOT a consumer: it writes the
  // values to a file, so `cat .env | tee /tmp/x` is read-secrets + write-anywhere
  // (BUG-62). `xargs` stays: it feeds values into another program, and whatever
  // that program does is classified on its own terms.
  return /\.env\S*\s*\|\s*(xargs|docker|podman|psql|mysql|env|sh|bash|source|kubectl|gh|vercel|fly|heroku)\b/.test(command)
}
