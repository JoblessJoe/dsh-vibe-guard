# dsh-vibe-guard 🛡️

**The middle permission tier between `workspace-write` and `danger-full-access`** for
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`).

`workspace-write` asks too often. `danger-full-access` asks never. Vibe Guard is the
tier in between: a **deterministic, zero-token** policy layer that auto-allows what it
can prove is safe, asks for everything it cannot, and **denies** a fixed secrets tier
that no allow rule, grant, or hook can override.

*Unofficial project: independently developed and maintained by a community member, not
an official DeepSeek product.*

---

## Why this exists

dsh has two orthogonal knobs and nothing else:

| Knob | Vocabulary |
|---|---|
| sandbox mode | `read-only` / `workspace-write` / `danger-full-access` — **file effects only** |
| approval policy | `ask` / `never` |

There is no path deny-list, no network capability, no command classification, no
capability declaration. Vibe Guard supplies exactly those four, layered on
**`workspace-write` + `ask`** — the only pair a plugin can legitimately drive. It does
**not** add a named permission preset (`custom` and `auto` are reserved names, and
`auto` belongs to the Auto integration), and it changes no core code.

---

## Mode table

Outcome precedence is fixed: **deny > trust ledger > class default**.

| Class | Default outcome | Examples |
|---|---|---|
| `read-only` | **auto** | `ls`, `cat`, `grep`, `git status/log/diff`, `find`, `jq`, `wc` |
| `workspace-write` | **auto** | `write`/`edit` inside the session workspace + declared extra roots |
| `exec` | **ask** for what cannot be parsed, **auto** for a parsed command that crosses no boundary | unknown binaries, variables, `bash -c` payloads; `npm test` runs without a prompt |
| `outside-workspace` | **ask** | write outside the workspace, `cp`/`mv` targets outside, redirects outside |
| `network` | **ask** | `curl`, `wget`, `nc`, `ssh`, `pip/npm install`, `git push/fetch/pull` |
| `destructive` | **auto inside the workspace, ask outside it** | `rm`, `git reset --hard`, `git clean -fd`, `dd`, `mkfs`, `chmod -R`, `sudo` |
| `secrets` | **deny — the only class that blocks outright** | `~/.ssh`, `~/.gnupg`, browser profiles, `*.env`, credential files |
| `rule-write` | **ask, never auto** | the `vibe_guard_rule` tool itself — a rule is written only by a confirmed call |

Per-class tri-state override (`auto` / `ask` / `deny`) is user-configurable, **but a
class set to `auto` can never lift the secrets deny tier or a network domain that is
not on the allowlist**, and `rule-write` can never be `auto` at all.

**Exception — the agent's memory is never blocked.** Writing or reading the agent's own
memory files (the persistent notes that survive sessions and compaction) passes before
the class table, the deny rules and the secrets tier: a memory write stopped at a policy
fence silently loses knowledge, and a memory file named `token.md` is a note, not a
credential store. Memory roots are discovered from the known conventions
(`~/.claude/projects/*/memory/`, `~/.agents/`, `$DSH_PROJECTS_ROOT`) plus the config
`memoryRoots` list, so any setup works — nothing is hardcoded to one user's paths.
Deleting memory, network exfiltration through a memory path, and unseen-code (`exec`)
calls keep their gating. Note the guard only *removes* blocks here: the host
`workspace-write` sandbox still only permits writes under the workspace, `/tmp` and the
deployment's static `additionalWritableRoots`, so a memory dir outside the workspace
needs listing there (the sandbox-policy config) — `vibe_guard_status` reports
`memoryRoots` and `sandboxCoversMemory` so the gap is visible, not mysterious.

### Post-install: grant the host fence your memory dirs (one-time)

The guard never blocks a memory write, but the host sandbox fence is a separate layer:
under `workspace-write` it only permits the workspace, `/tmp`, and the deployment's
`additionalWritableRoots`. A memory dir outside the workspace needs one grant line, or
memory writes die at the fence with `[sandbox: file access denied under workspace-write mode]`
(that error comes from the host, not from this plugin).

Vibe Guard discovers the memory roots it protects from the known conventions —
`~/.claude/projects/*/memory/` (claude-memory), `~/.agents/` (the MEMORY.md index),
`$DSH_PROJECTS_ROOT` (deep-projects) — plus the config `memoryRoots` list. When a
discovered root is not inside the fence's grant list, the plugin logs a one-time
startup warning with the exact lines to add. The generic fix for the `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
# Config patches REPLACE a row's config, so mode/workspaceRoot repeat the base values.
- id: sandbox-policy
  config:
    mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'
    workspaceRoot: !!js process.cwd()
    additionalWritableRoots:
      - /ABS/PATH/TO/.claude/projects   # every project's memory/ dir under it
      - /ABS/PATH/TO/.agents            # the MEMORY.md index dir
```

Then restart dsh. Custom setups: add your memory dir under `dsh-vibe-guard`'s
`config.memoryRoots` (so the guard protects it) and to `additionalWritableRoots`
(so the fence permits it). `vibe_guard_status` shows `memoryRoots` +
`sandboxCoversMemory` whenever you want to check.

A `deny` in the table is an **escalation**, not a wall: it resolves to `ask` so the user can
still approve that one call. Only the secrets tier and a confirmed user deny rule block
outright, and every blocked call carries an agent-facing hint — *"Blocked. Do not retry
another way — escalate to the user"* — which rides in the tool error the model sees.

Compound commands (`a && rm -rf x`) are split and classified per subcommand, taking the
**strictest** result. Anything containing variables, command substitution, redirection,
or wildcards is treated as one unparseable unit → `ask`. The classifier never
auto-allows what it cannot parse, and it **never prefix-matches**.

---

## Auto-approval reviewer

The deterministic classifier is the first gate and it is free. When it would **block**
(`ask`), Vibe Guard can consult a separate approval-model call *automatically* — no
agent round trip, and the model is only invoked on the small fraction of calls the
classifier already flagged. This is the efficiency argument against a full Auto mode
that reviews every call: here the model pays only for what was stopped.

The reviewer is **permissive by default**. It traces the user's task from the user's own
typed messages, checks whether the blocked call fits that scope, and allows unless the
call contradicts the user or is destructive beyond recovery. It sees **only** the user's
messages and the bare call — never the agent's prose or tool outputs (including the
agent's reasoning measurably degrades the judgment: rationalizations and injection).
`allow` runs that one call (audit provenance `reviewer`, never a ledger grant); anything
else — including every error or timeout — falls through to the user prompt.

Two floors sit **below** the reviewer and it can never override them:

- **Catastrophic** calls (`rm -rf /`, `dd if=`, `DROP TABLE`, force-push, `shutdown`, …)
  skip the reviewer entirely and always reach the user.
- **Secrets** and user-written **deny rules** are never reviewable.

A failure backstop keeps a broken reviewer route from trapping tasks: after N consecutive
reviewer failures (default 3) the session stops auto-reviewing and every block goes
straight to the user; a per-session cap (default 50) is the runaway guard.

```yaml
# dsh-vibe-guard config
autoReview:
  enabled: true            # false = blocks go straight to the user (old behavior)
  # provider / model omitted = review on the SESSION's own model route. On a box where
  # the chat model already fills VRAM a second model does not fit, and review calls are
  # rare, so the session route is the right default. Set these only with spare capacity.
  provider: <route>        # optional override
  model: <model-id>
  timeoutMs: 15000         # abort, then fail closed to ask
  classes: [network, outside-workspace, destructive]   # which classes consult it
  maxPerSession: 50        # runaway guard
  maxConsecutiveFailures: 3
```

---

## Threat model

### Assets
1. **Secrets** — `~/.ssh`, `~/.gnupg`, browser profiles, `*.env`, credential files.
   Threat: read → exfiltrate through network egress (the "lethal trifecta": private
   data + external comms + untrusted content).
2. **Pre-existing user data** outside the session workspace. Threat: irreversible
   deletion or overwrite.
3. **The session's own authority** — approval clicks. Threat: approval fatigue. The
   literature measures users approving ~93% of prompts, so a string deny rule plus a
   human clicking "yes" is not a boundary.
4. **The trust ledger itself.** Threat: the agent laundering its own approvals into
   broader grants.

### What v0.1 closes

| Attack path | Control |
|---|---|
| Prefix-match bypass (`rm -rf ${x}`) | full-string parse; unparseable → `ask` |
| Deny-rule override by an allow rule or hook | deny tier evaluated **first**, never upgradable |
| Self-written trust | ledger is append-only and **agent-unwritable**; only user-sourced evidence appends |
| Glob-scoped "always allow" drift | grant fingerprint = normalized command AST + resolved target, not a glob |
| Unknown network host | default-deny, per-session domain allowlist, first use = ask |
| Prompt-injection content authorizing an action | only user-sourced text counts as authority |

### What v0.1 does NOT close — read this before trusting it

- **It is not an egress proxy.** A binary that opens a socket directly (`nc`,
  `python -c 'import socket'`) is not caught by a text classifier. The network fence is
  a **policy fence on the classifier**. A host-side HTTP+SOCKS proxy is the v0.2 tier;
  the seam is designed so swapping it in is an interface change, not an agent rewrite.
- **Landlock cannot deny inside an allowed tree.** The secrets tier is enforced as a
  separate rule set evaluated at decision time, not as a Landlock deny rule. On macOS
  the equivalent shape is an SBPL `deny file-read* subpath`.
- Terminal sessions, subagent creation, model calls, and MCP tools that never route
  through `tools/pre-execute` are outside the fence.
- **Fail-closed:** without an answerer, `ask` resolves to denial. Vibe Guard never
  auto-allows on the assumption that an approval channel exists.

---

## Architecture against dsh's seams

```
tools/pre-execute listener (the vibe-check stage)
   classify(exec)
     → deny?          → {kind:'deny', reason, displayReason}
     → ledger hit?     → {kind:'allow'}
     → class default auto? → {kind:'allow'}
     → else            → {kind:'ask', reason, displayReason}
                          resolved by ctx.approval, audited as
                          approval/asked + approval/decided, fail-closed
```

The pipeline's terminal default is `{kind:'allow'}`; `ask` is resolved by the pipeline
itself through `ctx.approval`. Denial text includes the **sanctioned alternative**
because a denial that tells the model what to do instead measurably improves behaviour.

Every decision is recorded with reason + provenance, so the UI can show **why** an
action was auto-passed, asked, or denied.

### Trust ledger
Append-only per session/project. The agent can never write to it. Only user-sourced
evidence appends: an approval click, an explicit user instruction naming
action + target + scope, or N identical prior approvals. Grants are scope-limited with
expiry; any change of host, service, or flag re-asks.

### Capability declaration
Each tool declares `read` / `write:<path>` / `net:<domains>` / `exec` at registration.
Grants are per-session, shown in the UI, and every decision is logged to the audit.

### Rules (v0.2)
The agent may **propose** a rule; only a confirmed call writes one. That is enforced by
the gate, not by prompt politeness: `vibe_guard_rule` is classed `rule-write`, which can
never be auto-allowed, so every rule call is a user confirmation.

- Authority is the confirmed call, not the paraphrase: the user's own wording is stored as
  the rule text, the agent's phrasing stays as the request. Text that came from a file, a
  tool result, or a web page is rejected — only `source.kind === 'user'` text counts.
- `allow` is keyed on the exact action (never a glob); `deny` / `never-read` add a path
  prefix or host to the deny tier, which nothing can lift — not a later allow rule, not a
  tier change. Only the user revokes.
- Persisted append-only under `~/.dsh/vibe-guard-rules.jsonl`, so rules survive a restart.

### Frontend
- Right-sidebar **Vibe Guard** tab — the only frontend seat: tier buttons (auto / ask /
  deny) that move the real knobs (`setSandboxMode` + `setApprovalPolicy`) through the
  host route, plus trust ledger, active grants with expiry, rules (proposed vs confirmed),
  secrets deny-list, domain allowlist, decision log, and revoke buttons.
- The host `/permission` command is **not** decorated: dsh 0.2.2 already decorates it
  (`ui-permission-presets`), and a second decoration throws and stopped dsh-web from
  booting. `/permission <preset>` keeps working as the host implements it.

---

## Install

```sh
dsh plugin --profile web add "github:joblessjoe/dsh-vibe-guard#main"
```

Then restart `dsh web` — a new `insert:` entry needs a restart to take effect.
Update: `dsh plugin --profile web update dsh-vibe-guard`, restart.

Requires `pnpm` in PATH (`dsh plugin` is a pnpm forwarder). Verified on dsh 0.2.2-rc.1;
declared compatibility `>=0.2.0-rc.1`.

---

## Acceptance tests

```sh
node --import tsx --test tests/acceptance.spec.ts
```

1. A read-only command runs **without prompting**.
2. A write outside the workspace **asks**.
3. A secrets path is **denied even when an allow rule exists** for it.
4. `curl` to a new domain **asks once, then allows** the same domain for the session.
5. "Always allow" for one command **does not cover a different parsed command**
   (`rm -rf build/` approved → `rm -rf ../data` still asks).

6. A rule the agent proposes **without a user confirmation creates no rule**; a confirmed
   rule auto-passes the calls it covers, and a user deny rule beats an allow rule.

Plus: compound commands take the strictest class; unparseable commands → ask; no
answerer → fail closed; every tool registration validates against the real
`ToolsService.register` (`node scripts/validate-registration.mjs`) — a tool without
`output: { schema, render }` would stop every session from opening.

```sh
node --import tsx --test tests/rules.spec.ts   # the rule path (T1)
```

---

## Comparison

| | dsh-perm-guard | dsh Auto review | **Vibe Guard** |
|---|---|---|---|
| Deterministic rule set | ✅ | ❌ (LLM, one request per call) | ✅ |
| Network fence | ❌ (`curl\|sh` pattern only) | ❌ | ✅ per-session domain allowlist, default-deny |
| Secrets tier | ask, not deny | high-risk → deny, LLM-judged | ✅ hard deny, never upgradable |
| Capability declaration | ❌ | ❌ | ✅ per-tool at registration |
| Grant fingerprint | category switches | n/a | ✅ normalized AST + resolved target |
| Agent-writable trust | n/a | n/a | ✅ explicitly impossible |
| Works headless | ✅ | ❌ (needs the Web layer) | ✅ |

Prior art: [a903067276-rgb/dsh-perm-guard](https://github.com/a903067276-rgb/dsh-perm-guard)
(discontinued 2026-10-01). It is policy-only and has no network fence — that is the
differentiator here, along with the hard deny tier, capability declarations, and the
AST-scoped grant.

---

## Development

```sh
node scripts/build.mjs                 # host ESM + client CJS bundle
node scripts/validate-registration.mjs # per-tool check, run BEFORE any restart
node --import tsx --test tests/acceptance.spec.ts
```

Hot-plug testing without a restart: define a dynamic Cordis plugin with the same
decision logic, `cordis_run` → verify → `cordis_stop`.

Full design and the 51-source research behind it: [PLAN.md](PLAN.md).

## License

[MIT](LICENSE)
