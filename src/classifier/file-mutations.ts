import { words } from './shell-words.ts'

/**
 * In-place writers: `sed -i`, `awk -i inplace`, `perl -i` rewrite the file they
 * "read", so a part containing them is a write, not a read.
 */
export function inPlaceWrite(part: string): boolean {
  const argv = words(part)
  if (!['sed', 'awk', 'perl', 'ruby'].includes(argv[0] ?? '')) return false
  return argv.some((a) => a === '-i' || a === '--in-place' || a.startsWith('-i:') || a === '-i inplace')
}

/**
 * BUG-79: a plain `gunzip file.gz` is NOT a read — it deletes the archive and
 * writes the extracted file. Only `gunzip -c` / `--stdout` (stdout, source
 * kept) stays read-only, like `zcat`, which only ever prints.
 */
export function decompressWrite(part: string): boolean {
  const argv = words(part)
  if (argv[0] !== 'gunzip') return false
  return !argv.slice(1).some((a) => a === '-c' || a === '--stdout')
}
