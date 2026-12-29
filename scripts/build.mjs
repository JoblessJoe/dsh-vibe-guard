// Build dsh-vibe-guard: host ESM + client CJS wrapped in the
// window.__ModuleLoader__ banner. Run with: node scripts/build.mjs
// esbuild is a devDependency; resolve it from this package's own node_modules.
// DSH_BUILD_ESBUILD lets a local checkout point at an existing install without
// hardcoding another project's path in the published script.
let build
try {
  ;({ build } = await import('esbuild'))
} catch {
  const fallback = process.env.DSH_BUILD_ESBUILD
  if (fallback === undefined) {
    console.error('esbuild not found. Run `npm install` or set DSH_BUILD_ESBUILD to an esbuild main module.')
    process.exit(1)
  }
  ;({ build } = await import(fallback))
}
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const lib = process.env.DSH_BUILD_OUT ?? join(root, 'lib') // tests/lib-fresh.spec.ts builds elsewhere to compare
const pkgName = (await import(join(root, 'package.json'), { with: { type: 'json' } })).default.name

// Everything @deepseek-ai/* and react is provided by the dsh runtime (module
// table for the client, host DI for the host). Keep them external.
const commonExternals = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'react-dom/client',
]

await mkdir(lib, { recursive: true })

// --- host half: plain ESM, node platform -------------------------------
// The host core is written separately; skip the half when its entry is not
// present yet so the client bundle can be verified on its own.
const hostEntry = join(root, 'src/index.ts')
if (existsSync(hostEntry)) {
  await build({
    entryPoints: [hostEntry],
    outfile: join(lib, 'index.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    sourcemap: false,
    // Host packages come from the host DI; they are not resolvable here, so
    // keep them external (same rule as the client half).
    external: ['@deepseek-ai/*'],
    logLevel: 'silent',
  })
} else {
  console.log('skipped host half: src/index.ts not present yet')
}

// --- client half: CJS, browser platform, then banner -------------------
const clientOut = join(lib, 'client.cjs.tmp')
await build({
  entryPoints: [join(root, 'src/client/index.tsx')],
  outfile: clientOut,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2019',
  jsx: 'automatic',
  sourcemap: false,
  external: [...commonExternals, '@deepseek-ai/*'],
  logLevel: 'silent',
})

const body = await readFile(clientOut, 'utf8')
const banner =
  `// dsh-vibe-guard client bundle (esbuild CJS + __ModuleLoader__ banner). Do not edit.\n` +
  `window.__ModuleLoader__.load({id:"${pkgName}",factory:Pt=>{\n` +
  `var module={exports:{}},exports=module.exports,require=Pt;\n` +
  body +
  `\nreturn module.exports;\n` +
  `}});\n`
await writeFile(join(lib, 'client.js'), banner)
await import('node:fs').then(fs => fs.unlinkSync(clientOut))

console.log('built lib/index.js + lib/client.js for', pkgName)
