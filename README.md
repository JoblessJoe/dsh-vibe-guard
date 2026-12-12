<p align="center">
  <img src="https://raw.githubusercontent.com/JoblessJoe/dsh-vibe-guard/main/.github/assets/banner.svg" alt="dsh-vibe-guard: the middle permission tier for the DeepSeek Harness" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.2.0-4d6bfe" alt="version 0.2.0">
  <img src="https://img.shields.io/badge/dependencies-0-4d6bfe" alt="zero runtime dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/JoblessJoe/dsh-vibe-guard?color=4d6bfe" alt="MIT license"></a>
  <a href="https://joblessjoe.com/dsh-vibe-guard"><img src="https://img.shields.io/badge/website-joblessjoe.com-4d6bfe" alt="project page on joblessjoe.com"></a>
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/topic-dsh--plugin-0b6bcb" alt="dsh-plugin topic"></a>
</p>

<h1 align="center">dsh-vibe-guard</h1>

<p align="center">
  <a href="#how-a-call-flows">How it works</a> &nbsp;|&nbsp;
  <a href="#auto-approval-reviewer">Auto-approval</a> &nbsp;|&nbsp;
  <a href="#install">Install</a> &nbsp;|&nbsp;
  <a href="#threat-model">Threat model</a> &nbsp;|&nbsp;
  <a href="WHAT-IT-DOES.md">Full behavior</a>
</p>

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) plugin that adds **the middle permission tier** between `workspace-write` (asks too often) and `danger-full-access` (asks never). A **deterministic classifier plus a model reviewer**: safe calls pass instantly, secrets are hard-blocked, and a model only looks at the few calls the rules paused.

```bash
dsh plugin --profile web add "github:JoblessJoe/dsh-vibe-guard#main"
```

Then restart `dsh web`. A **Vibe Guard** tab appears in the right sidebar. Details under [Install](#install).

## Fast and safe, by design

Two layers, each doing what it is best at.

| | Layer 1: deterministic classifier | Layer 2: model reviewer |
|---|---|---|
| **Runs on** | every call | only calls Layer 1 paused |
| **Cost** | zero tokens, no latency | one short model call |
| **Decides** | the clear cases, the same way every time | the gray area: does this fit what you asked for? |
| **Holds** | the safety floor: secrets, catastrophic, deny rules | nothing. It can never override the floor |
| **Weakness** | cannot judge intent | slow and persuadable, so it sees only your messages and the bare call |

> **Rules make it fast and safe. The model makes it smart where rules run out.** Rules-only nags you; model-only is slow, costly and talkable-into-anything.

*Unofficial: built by a community member, not an official DeepSeek product.*

## What it does

- **Classifies every tool call** before it runs, on the full command and never by prefix. Compound commands (`a && rm -rf x`) take the strictest part. Anything it cannot parse (variables, substitution, wildcards) is treated as unknown.
- **Auto-allows the safe stuff:** reads, workspace writes, `npm test`, and (after one pause) network, outside-workspace and destructive-in-workspace calls.
- **Hard-denies secrets:** `~/.ssh`, `~/.aws`, `~/.gnupg`, browser profiles, credential files. No allow rule, grant or tier setting lifts this.
- **Reviews what it paused, automatically.** A blocked call goes to an approval model, not back through the agent. See [Auto-approval](#auto-approval-reviewer).
- **Never blocks the agent's memory.** Memory writes pass before everything else, so notes are never lost to a policy fence.
- **Shows why.** Every decision is logged with reason and provenance in the sidebar tab.

## How a call flows

```text
tool call -> classify (full command, no prefix match)
   memory write? ............. pass
   secrets / your deny rule? . DENY (nothing lifts it)
   in trust ledger? .......... pass
   class default auto? ....... pass
   else ...................... reviewer -> allow once | ask you
```

1. **Memory** writes pass (deleting memory and exfiltration keep their gating).
2. **Secrets** deny tier. Nothing overrides it.
3. **Your deny rules.** Permanent until you revoke them.
4. **Network:** default-deny; a domain you approve is allowed for the session.
5. **Trust ledger:** a grant is the exact parsed command + resolved target, never a glob. `rm -rf build/` approved does not cover `rm -rf ../data`.
6. **Class default** (`auto` / `ask`). A table `deny` becomes an ask, so you can still approve it.
7. **Reviewer** (if enabled) on calls that would ask. Otherwise **you** are asked. No answerer means denied (fail closed).

| Class | Default | Examples |
|---|---|---|
| `read-only` | auto | `ls`, `cat`, `grep`, `git status/diff` |
| `workspace-write` | auto | write/edit inside the workspace |
| `exec` | auto | parsed commands that cross no boundary |
| `network` | pause once | `curl`, `pip/npm install`, `git push` |
| `outside-workspace` | pause once | writes, `cp`/`mv`, redirects outside |
| `destructive` | auto inside, pause outside | `rm`, `git reset --hard`, `chmod -R` |
| `catastrophic` | **always asks you** | `rm -rf /` or `~`, `dd if=`, `mkfs`, `DROP`, force-push |
| `secrets` | **deny** | see above |
| `rule-write` | ask, never auto | the `vibe_guard_rule` tool |

> **Pause once.** The first soft call is stopped with a plain "this is an automatic flag from the plugin, not the user" message. The identical retry runs. This catches small-model blunders without nagging.

## Auto-approval reviewer

When the gate would ask, a separate model call decides, with no agent round trip. The model runs only on calls the free deterministic gate already flagged, so it costs far less than a mode that reviews every call.

- **Permissive:** it traces your task from your own typed messages and allows unless the call contradicts you or is destructive beyond recovery.
- **Blind to the agent:** it sees only your messages and the bare call, never the agent's prose or tool output (that invites rationalization and injection).
- **One call only:** `allow` runs that call (provenance `reviewer`) and never creates a ledger grant. Error, timeout or odd output goes to you.
- **Two floors it cannot cross:** catastrophic calls skip it, and secrets and your deny rules are never reviewable.
- **Backstop:** 3 failures in a row stop auto-review for the session; a cap of 50 per session is the runaway guard.

```yaml
autoReview:
  enabled: true            # false = blocks go straight to you
  provider: <route>        # optional; default = the session's own model route
  model: <model-id>        # optional; no second model needed in VRAM
  timeoutMs: 15000
  classes: [network, outside-workspace, destructive]
  maxPerSession: 50
  maxConsecutiveFailures: 3
```

## Using it

- **Tiers** (right-sidebar tab, or the chat-box access dropdown): `auto` = the table above, `ask` = strict (ask at every boundary), `deny` = auto table + approval policy `never`. They move the real knobs (`workspace-write` + approval policy). No fake preset is registered.
- **Web research phrase:** if your latest message says e.g. "pls research in the web for X", plain `curl`/`wget` fetches run unprompted **for that turn only**. Uploads, `curl | sh`, `ssh`, `git push` and installs are not covered. Only your typed words count.
- **Rules:** the agent may *propose* a rule; only a confirmed call writes one, using your own wording. `allow` is exact, never a glob; `deny` / `never-read` are permanent until you revoke. Stored in `~/.dsh/vibe-guard-rules.jsonl`.

### Tools it adds

| Tool | Purpose |
|---|---|
| `vibe_guard_status` | State: tables, deny tier, domains, grants, memory roots, ledger |
| `vibe_guard_rule` | Propose a rule (always asks you, never auto) |
| `vibe_guard_revoke` | Revoke a grant (user action) |
| `vibe_guard_justify` | Manual "review this now" after a soft block; mostly redundant with auto-review |
| `vibe_guard_escalate` | Ask you to lift a hard block for one exact command, once. Your own deny rules cannot be escalated past |

## Install

```bash
dsh plugin --profile web add "github:JoblessJoe/dsh-vibe-guard#main"
```

Restart `dsh web` (a new `insert:` entry needs a restart). Update with `dsh plugin --profile web update dsh-vibe-guard`, then restart. Needs `pnpm` in PATH. Verified on dsh 0.2.2-rc.1; compatible with `>=0.2.0-rc.1`. Not on npm yet.

<details>
<summary><b>One-time setup: let the host fence see your memory dirs</b></summary>


The guard never blocks a memory write, but the host sandbox is a separate layer. Under `workspace-write` it only allows the workspace, `/tmp` and `additionalWritableRoots`. A memory dir outside the workspace needs one grant, or writes die with `[sandbox: file access denied under workspace-write mode]` (that error comes from the host, not this plugin).

Memory roots are discovered from `~/.claude/projects/*/memory/`, `~/.agents/` and `$DSH_PROJECTS_ROOT`, plus the config `memoryRoots` list. If a root is not covered, the plugin logs a startup warning with the exact lines. In `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- id: sandbox-policy
  config:
    mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'
    workspaceRoot: !!js process.cwd()
    additionalWritableRoots:
      - /ABS/PATH/TO/.claude/projects
      - /ABS/PATH/TO/.agents
```

Restart dsh. `vibe_guard_status` shows `memoryRoots` and `sandboxCoversMemory` to check.

</details>

## Threat model

**Protects:** secrets (read then exfiltrate), user data outside the workspace, your approval clicks (approval fatigue: people accept ~93% of prompts), and the trust ledger.

| Attack | Control |
|---|---|
| Prefix-match bypass (`rm -rf ${x}`) | full-string parse; unparseable = ask |
| Deny overridden by an allow rule or hook | deny tier evaluated first, never upgradable |
| Agent writes its own trust | ledger is append-only and agent-unwritable |
| "Always allow" drift | grant = normalized command AST + resolved target |
| Unknown network host | default-deny, per-session allowlist |
| Injected text authorizes an action | only user-typed text counts as authority |
| Agent talks the reviewer into it | reviewer never sees agent prose or tool output |

**Known limits. Read before trusting it:**

- **Not an egress proxy.** `nc`, a Python socket or any binary that opens its own socket is not caught. The network fence is a policy fence on the classifier.
- Terminal sessions, subagent creation, model calls and MCP tools that skip `tools/pre-execute` are outside the fence.
- Ledger, grants and audit live in memory and reset on restart. Rules persist.
- Built to stop small-model blunders and injection, not a determined adversary with shell access.

## Comparison

| | dsh-perm-guard | dsh Auto review | **Vibe Guard** |
|---|---|---|---|
| Deterministic rules | ✅ | ❌ (LLM on every call) | ✅ |
| Model review | ❌ | every call | only calls the rules paused |
| Network fence | ❌ | ❌ | ✅ default-deny allowlist |
| Secrets tier | ask | LLM-judged | ✅ hard deny |
| Agent-writable trust | n/a | n/a | ✅ impossible |
| Works headless | ✅ | ❌ | ✅ |

Prior art: [dsh-perm-guard](https://github.com/a903067276-rgb/dsh-perm-guard) (discontinued 2026-10-01).

## Develop

```bash
node scripts/build.mjs                 # rebuild lib/ (committed lib/ is what runs)
node scripts/validate-registration.mjs # run BEFORE any restart
node --import tsx --test tests/acceptance.spec.ts tests/rules.spec.ts
```

More: [WHAT-IT-DOES.md](WHAT-IT-DOES.md) (behavior as built), [DESIGN-auto-approval.md](DESIGN-auto-approval.md), [PLAN.md](PLAN.md) (design + research), [BUGS.md](BUGS.md).

## License

MIT
