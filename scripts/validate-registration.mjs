#!/usr/bin/env node
/**
 * Validate every tool registration BEFORE a restart, per the plugin recipe.
 *
 * Every tool needs `output: { schema, render }` or `ctx.tools.register()` throws
 * and NO session opens in dsh-web (2026-11-19 outage). This runs the real
 * ToolsService.register against a minimal fake context, so a tool that would
 * throw at boot throws here instead.
 *
 *   node scripts/validate-registration.mjs
 */
import { pathToFileURL } from 'node:url'

const HARNESS_TOOLS = (process.env.DSH_SRC ?? '/nonexistent') + '/packages/core/tools/lib/index.js'

const mod = await import(pathToFileURL(HARNESS_TOOLS).href)
const ToolsService = mod.ToolsService
if (ToolsService === undefined) {
  console.error('ToolsService not exported from', HARNESS_TOOLS)
  process.exit(1)
}

const fakeCtx = {}
const fakeThis = { layers: { effect: () => () => {} }, ctx: fakeCtx }

const { TOOL_DEFINITIONS } = await import(new URL('../src/tools.ts', import.meta.url).href)

let failed = 0
for (const tool of TOOL_DEFINITIONS) {
  try {
    ToolsService.prototype.register.call(fakeThis, tool)
    console.log(`ok    ${tool.name}`)
  } catch (error) {
    failed += 1
    console.error(`FAIL  ${tool.name}: ${String(error)}`)
  }
}

if (failed > 0) {
  console.error(`\n${failed} tool(s) not ready — do not restart dsh web.`)
  process.exit(1)
}
console.log(`\nAll ${TOOL_DEFINITIONS.length} tools validated against the real ToolsService.register.`)
