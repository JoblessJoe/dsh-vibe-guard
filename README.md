<p align="center">
  <img src="https://raw.githubusercontent.com/JoblessJoe/dsh-vibe-guard/main/.github/assets/banner.svg" alt="dsh-vibe-guard: the middle permission tier for the DeepSeek Harness" width="100%">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-vibe-guard"><img src="https://img.shields.io/npm/v/dsh-vibe-guard?color=4d6bfe&label=npm" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/dsh-vibe-guard"><img src="https://img.shields.io/npm/dm/dsh-vibe-guard?color=4d6bfe" alt="npm downloads"></a>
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

Your [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) agent either **asks you for everything** (`workspace-write`) or **asks you for nothing** (`danger-full-access`). Vibe Guard is the tier in between:

- **Safe commands just run.** Reading files, editing your project, running tests.
- **Risky commands get checked.** A small model call decides if it fits what you asked for. If unsure, it asks you.
- **Secrets stay locked.** SSH keys, cloud credentials and browser profiles are never read, whatever anyone says.

```bash
npx @deepseek-ai/dsh plugin --profile web add dsh-vibe-guard
```

Restart `dsh web`. A **Vibe Guard** tab appears in the right sidebar. More under [Install](#install).

*Unofficial: built by a community member, not an official DeepSeek product.*

## Why it is fast and safe

Two layers, each doing what it is best at.

| | 1. Rules | 2. Model reviewer |
|---|---|---|
| **Looks at** | every command | only what the rules paused |
| **Cost** | free, instant | one short model call |
| **Good at** | clear cases, same answer every time | gray areas: "does this fit what the user asked?" |
| **Safety floor** | holds it: secrets, catastrophic, your deny rules | can never override it |

> Rules make it fast and safe. The model makes it smart where rules run out. Rules alone nag you; a model alone is slow, costly and can be talked into things.

## What it does

- **Reads the whole command**, never just the start. `a && rm -rf x` is judged by its worst part. Anything it cannot parse is treated as unknown and never auto-passes.
- **Lets safe work through:** reads, project edits, `npm test`.
- **Pauses once** on network, outside-project, destructive and unparseable calls. The identical retry runs.
- **Blocks secrets outright.** No rule, grant or setting lifts it.
- **Never blocks the agent's memory notes**, so nothing is lost to a policy fence.
- **Shows why.** Every decision is logged in the sidebar tab.

## How a call flows

```text
tool call -> classify (full command, no prefix match)
   memory write? ............. pass
   secrets / your deny rule? . DENY (nothing lifts it)
   in trust ledger? .......... pass
   class default auto? ....... pass   (unparseable commands never pass here)
   else ...................... reviewer -> allow once | ask you
```

1. **Memory** writes pass (deleting memory and exfiltration keep their gating).
2. **Secrets** deny tier. Nothing overrides it — not a tier change, not a rule, not the reviewer.
3. **Your deny rules.** Permanent until you revoke them.
4. **Network:** default-deny; a domain you approve is allowed for the session. Only plain read-only `curl`/`wget` fetches ride the auto-pass — `ssh`, `scp`, `git clone`, uploads and installs all need an allowlist entry.
5. **Trust ledger:** a grant is the exact parsed command + resolved target, never a glob. `rm -rf build/` approved does not cover `rm -rf ../data`.
6. **Unparseable commands** (`$VAR`, `$(...)`, `-c`/`-e` payloads) never auto-pass on their class — at any tier. The reviewer decides them, or you do. Unparseable is not *dangerous*: it goes to the reviewer even when the class would otherwise be safe. The parser reads what bash really reads — quoted heredoc bodies, escaped `\$`, `$((1+2))` math and `#` comments are data, not code — so ordinary commands are not flagged for being "unreadable".
7. **Class default** (`auto` / `ask`). The two tiers are `auto` (the table below) and `ask` (guard off — the host's rules decide; only the secrets tier and rule writes keep their guard).
8. **Reviewer** (if enabled) on calls that would ask. Otherwise **you** are asked. No answerer means denied (fail closed).

| Class | Default | Examples |
|---|---|---|
| `read-only` | auto | `ls`, `cat`, `grep`, `git status/diff` |
| `workspace-write` | auto | write/edit inside the workspace |
| `exec` | auto | parsed commands that cross no boundary |
| `network` | pause once | `curl`, `ssh`, `pip/npm install`, `git push` |
| `outside-workspace` | pause once | writes, `cp`/`mv`, redirects outside |
| `destructive` | auto inside, pause outside | `rm`, `git reset --hard`, `chmod -R` |
| `catastrophic` | **reviewer decides** | `rm -rf /` or `~`, `dd if=`, `mkfs`, `DROP`, force-push |
| `secrets` | **deny** | see above |
| `rule-write` | ask, never auto | the `vibe_guard_rule` tool |

> **Pause once.** The first soft call is stopped with a plain "this is an automatic flag from the plugin, not the user" message. The identical retry runs. This catches small-model blunders without nagging.

## Auto-approval reviewer (zero prompts)

With the guard on, **you are never asked to approve a tool call.** Every approval is decided here — like Claude Code auto mode: the model decides, or the call is blocked and the agent must explain to you and reason about what to do instead.

- **Permissive, with two hard rules:** ① anything you explicitly asked for, accepted or confirmed — "yes do it", "pls you do the drop table" — is **never blocked**, however destructive it looks. ② a necessary or expected step of the task you asked for is allowed even when you never named that exact command. Otherwise it allows unless the call contradicts you or is destructive beyond recovery.
- **Blind to the agent:** it sees only your messages and the bare call, never the agent's prose or tool output (that invites rationalization and injection). In a subagent session — which has no user of its own — it follows the parent session and judges against **your** messages there, labeled as task context; the trust rule is unchanged, still only user-typed text.
- **Your answers count:** replying to an `ask_user_question` is user text like any other — an approval recorded that way reaches the reviewer, and a stale refusal never survives your next message.
- **No standing grant:** `allow` runs that call (provenance `reviewer`) and never creates a ledger grant. The verdict is remembered for that command's fingerprint for 10 minutes — a retry of the *same* command auto-passes within the window — then a fresh review is paid for. Error, timeout or odd output **blocks the call** — the agent gets told it cannot run the tool.
- **Two floors it cannot cross:** secrets and your deny rules are never reviewable — everything else, including calls that look catastrophic (`rm -rf /`, `dd if=`, `DROP`, force-push, `shutdown`…), reaches the reviewer, which judges it like anything else. There are no hard blocks.
- **The rulesheet:** standing `allow` / `deny` / `environment` rules. The reviewer checks them FIRST — an allow rule is a standing authorization (you already decided), a deny rule a standing refusal. Generic defaults ship built in (the philosophy: the agent follows what the user asks; the classifier only stops *unwanted + dangerous* calls), and a built-in rule you cannot remove: **writing the agent's own memory files is always allowed** (BUG-35). Add your own on top via `rulesheet`.
- **The agent helps maintain it:** the agent is told the rulesheet exists and that you can edit it at any time. When a call was blocked by a rule you no longer want — or you state a new standing preference ("committing is always fine", "never read table X in the db") — the agent **proposes the exact rule edit** and applies it only after you confirm. It never writes a rule from its own prose alone.
- **Backstop:** 3 failures in a row stop auto-review for the session (blocks, no prompts); a cap of 50 per session is the runaway guard.
- **Frequency is yours:** `sampleRate` (0–1) says what fraction of flagged calls actually get a review; a skipped one blocks like any unreviewed refusal. `classes` says which effect classes consult the reviewer at all. Defaults = every flagged call in the configured classes, up to the caps.
- **Route per session:** `provider`/`model` pin reviews on a spare model; a single session can be pinned elsewhere via `POST /api/dsh-vibe-guard/review-route` (cleared with an empty body). At startup a configured provider/model that the host's registry does not offer is a logged warning.
- **Still reaches you:** rule confirmations and explicit `vibe_guard_escalate` calls — those are how you *grant* authority, so they must be your click, not the model's.

```yaml
autoReview:
  enabled: true            # false = every block is rejected, no review
  provider: <route>        # optional; default = the session's own model route.
                           # Independent of `model`: set one alone, blank = session.
                           # A per-session pin (POST /api/dsh-vibe-guard/review-route)
                           # overrides both for one session; empty body clears it.
  model: <model-id>        # optional; no second model needed in VRAM. Checked against
                           # the host's registry at startup — a mismatch is a warning,
                           # not a crash; reviews fail closed until it is fixed.
  reasoningEffort: <effort> # optional adapter effort id (e.g. low); unset = adapter default
  timeoutMs: 30000
  classes: [network, outside-workspace, destructive, exec]  # default set
  sampleRate: 1            # fraction of FLAGGED calls that get a review, in [0,1].
                           # 1 = every flagged call (default, today's behavior);
                           # 0 = the reviewer never fires; a skipped call blocks
                           # like any unreviewed deterministic refusal.
  maxPerSession: 50
  maxConsecutiveFailures: 3
  rulesheet:               # standing rules the reviewer checks before judging
    # Generic defaults ship built in; add your own here (they merge on top).
    allow:
      - "deploying with ./deploy.sh is always authorized"
    deny:
      - "never touch production"
    environment:
      - "the trusted repo is ~/dsh/projects/vibe-guard"
```

## Using it

- **Tiers** (right-sidebar tab, or the chat-box access dropdown), **per session**: `auto` = the table above, `ask` = guard off (the host's rules decide; only the secrets tier and rule writes keep their guard). They move the real knobs (`workspace-write` + approval policy). No fake preset is registered. Switching the tier in one session never changes another.
- **Web research phrase:** if your latest message says e.g. "pls research in the web for X", plain `curl`/`wget` fetches run unprompted **for that turn only**. Uploads, `curl -o file`, `curl | sh`, `ssh`, `git push` and installs are not covered. Only your typed words count.
- **Rules:** the agent may *propose* a rule; only a confirmed call writes one, using your own wording. `allow` is exact, never a glob; `deny` / `never-read` are permanent until you revoke. Scope is `session` or `project` (a project rule covers every session opened in that checkout). Stored in `~/.dsh/vibe-guard-rules.jsonl`.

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
npx @deepseek-ai/dsh plugin --profile web add dsh-vibe-guard
```

Restart `dsh web` (a new `insert:` entry needs a restart). Update with `npx @deepseek-ai/dsh plugin --profile web update dsh-vibe-guard`, then restart. Needs `pnpm` in PATH. Verified on dsh 0.2.2-rc.1; compatible with `>=0.2.0-rc.1`. Or straight from GitHub: `dsh plugin --profile web add "github:JoblessJoe/dsh-vibe-guard#main"`.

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
npm test                               # full suite (node:test + tsx)
```

More: [WHAT-IT-DOES.md](WHAT-IT-DOES.md) (behavior as built).

## License

MIT
