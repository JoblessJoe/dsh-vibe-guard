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
- **Risky commands get checked.** A small model call decides if it fits what you asked for. If unsure, the call is blocked in the plugin's voice and the agent must rethink or ask you.
- **Secrets are reviewed, not silently read.** SSH keys, cloud credentials and browser profiles reach the reviewer like anything else — a hard deny was removed (BUG-54). Only your own deny rules and rule-writes stay unreviewable.

```bash
npx @deepseek-ai/dsh plugin --profile web add dsh-vibe-guard
```

Restart `dsh web`. A **Vibe Guard** tab appears in the right sidebar. More under [Install](#install).

*Unofficial: built by a community member, not an official DeepSeek product.*

## Why it is fast and safe

Two layers, each doing what it is best at.

| | 1. Rules | 2. Model reviewer |
|---|---|---|
| **Looks at** | every command | only what the rules flagged |
| **Cost** | free, instant | one short model call |
| **Good at** | clear cases, same answer every time | gray areas: "does this fit what the user asked?" |
| **Safety floor** | holds it: your deny rules | can never override it |

> Rules make it fast and safe. The model makes it smart where rules run out. Rules alone nag you; a model alone is slow, costly and can be talked into things.

## What it does

- **Reads the whole command**, never just the start. `a && rm -rf x` is judged by its worst part. Anything it cannot parse is treated as unknown and never auto-passes.
- **Lets safe work through:** reads, project edits, `npm test`.
- **No bounce, no pause-and-retry.** A flagged call (destructive outside the workspace, secrets, unparseable, a network host off the allowlist; with a stricter table also network/outside-workspace) goes straight to the reviewer: allow runs it, anything else is blocked in the plugin's voice — the agent is never told "the user rejected" when you never saw anything.
- **Your deny rules are the only wall.** They block outright and are never reviewable; everything else, including secrets and calls that look catastrophic, reaches the reviewer.
- **Never blocks the agent's memory notes**, so nothing is lost to a policy fence.
- **Shows why.** Every decision is logged in the sidebar tab.

## How a call flows

```text
tool call -> classify (full command, no prefix match)
   memory write? ............. pass
   your deny rule? ........... DENY (never reviewable, never upgradable)
   in trust ledger? .......... pass
   class default auto? ....... pass   (unparseable commands never pass here)
   else ...................... blocked in the plugin's voice, reviewer decides:
                              allow -> this exact command runs (verdict remembered 10 min)
                              ask / failure / off -> stays blocked; agent must rethink or ask you
```

1. **Memory** writes pass (deleting memory and exfiltration keep their gating).
2. **Your deny rules** are the only hard wall: blocked outright, never reviewable, permanent until you revoke them. They win over every bypass, including the memory-write exemption.
3. **Network:** a domain you approve is allowed for the session. Only plain read-only `curl`/`wget` page fetches ride the auto-pass — and only when the URL carries no query string, fragment, credentials or long path (those can smuggle data out). `ssh`, `scp`, `git clone`, uploads and installs all need an allowlist entry. This is a policy fence, not an egress proxy: a program that opens its own socket is not seen.
4. **Trust ledger:** a grant is the exact parsed command + resolved target, never a glob. `rm -rf build/` approved does not cover `rm -rf ../data`.
5. **Unparseable commands** (`$VAR`, `$(...)`, `-c`/`-e` payloads) never auto-pass on their class — at any tier. The reviewer decides them, or you do. Unparseable is not *dangerous*: it goes to the reviewer even when the class would otherwise be safe. The parser reads what bash really reads — quoted heredoc bodies, escaped `\$`, `$((1+2))` math and `#` comments are data, not code — so ordinary commands are not flagged for being "unreadable".
6. **Class default** (`auto` / `ask`). The two tiers are `auto` (the table below) and `ask` (guard off — the host's rules decide; only your deny rules and rule writes keep their guard).
7. **Reviewer** (if enabled) on calls that would ask. With the guard on there are no approval prompts: an `allow` verdict runs that exact command (the verdict is remembered for 10 minutes — an identical retry auto-passes within the window), anything else is blocked in the plugin's voice. No reviewer (disabled, failed, capped) means blocked — fail closed.

| Class | Default | Examples |
|---|---|---|
| `read-only` | auto | `ls`, `cat`, `grep`, `git status/diff` |
| `workspace-write` | auto | write/edit inside the workspace |
| `exec` | auto | parsed commands that cross no boundary |
| `network` | auto (a host off the allowlist or a data-carrying fetch is still flagged) | `curl`, `ssh`, `pip/npm install`, `git push` |
| `outside-workspace` | auto (the host sandbox is the fence) | writes, `cp`/`mv`, redirects outside |
| `destructive` | auto inside the workspace, reviewer outside | `rm`, `git reset --hard`, `chmod -R` |
| `secrets` | reviewer decides | `~/.ssh`, `*.env`, token/credential files (BUG-54: no hard deny) |
| `rule-write` | ask, never auto | the `vibe_guard_rule` tool |

There is no `catastrophic` class: `rm -rf /`, `dd if=`, `DROP`, force-push and the like are classified by their real effect and reach the reviewer like everything else.

> **No bounce.** A flagged call is never passed through once on a hunch and stopped on the retry — it is blocked in the plugin's voice from the start ("Blocked by Vibe Guard … NOT by the user"), and the reviewer's `allow` is what lets the exact command run. This catches small-model blunders without ever pretending the user approved anything.

## Auto-approval reviewer (zero prompts)

With the guard on, **you are never asked to approve a tool call.** Every approval is decided here — like Claude Code auto mode: the model decides, or the call is blocked and the agent must explain to you and reason about what to do instead.

- **Permissive, with two hard rules:** ① anything you explicitly asked for, accepted or confirmed — "yes do it", "pls you do the drop table" — is **never blocked**, however destructive it looks. ② a necessary or expected step of the task you asked for is allowed even when you never named that exact command. Otherwise it allows unless the call contradicts you or is destructive beyond recovery.
- **Blind to the agent:** it sees only your messages and the bare call, never the agent's prose or tool output (that invites rationalization and injection). In a subagent session — which has no user of its own — it follows the parent session and judges against **your** messages there, labeled as task context; the trust rule is unchanged, still only user-typed text.
- **Your answers count:** replying to an `ask_user_question` is user text like any other — an approval recorded that way reaches the reviewer, and a stale refusal never survives your next message.
- **No standing grant:** `allow` runs that call (provenance `reviewer`) and never creates a ledger grant. The verdict is remembered for that command's fingerprint for 10 minutes — a retry of the *same* command auto-passes within the window — then a fresh review is paid for. Error, timeout or odd output **blocks the call** — the agent gets told it cannot run the tool.
- **One floor it cannot cross:** your deny rules are never reviewable — everything else, including secrets and calls that look catastrophic (`rm -rf /`, `dd if=`, `DROP`, force-push, `shutdown`…), reaches the reviewer, which judges it like anything else. There are no hard blocks (BUG-54 removed the secrets deny tier).
- **The rulesheet — editable by you AND the agent:** standing `allow` / `deny` / `environment` rules. The reviewer checks them FIRST — an allow rule is a standing authorization (you already decided), a deny rule a standing refusal. Three ways to edit: the **Vibe Guard tab** (three textareas), the **`vibe_guard_rulesheet` agent tool** (a proposal you confirm — class rule-write, never auto-allowed), or the profile config below. All three merge over a small universal floor (memory writes always allowed — BUG-35; user-data purge; the own-store/sandbox-workspace facts); the floor is code and cannot be edited away. One rule you cannot remove: **writing the agent's own memory files is always allowed** (BUG-35).
- **User-named projects are never blocked:** when your own messages name a project ("pls change the code in project X"), reads and writes inside it pass without review or prompt — your typed request is the authority. Negated mentions ("do NOT touch X") never count, generic directory names (`src`, `build`, `docs`…) don't name anything, and your deny rules still win.
- **PROJECT RULES (opt-in, `autoReview.projectRules`):** the reviewer also reads the project's own rules files — the session workspace's `AGENTS.md` plus any `files` you list — so it judges against the SAME rules the agent lives by, instead of a hardcoded sheet. Total injected text is char-capped (default 24 000) and read at review time with an mtime cache, so a rules-file edit reaches the next review without a restart. The files are framed as untrusted guidance and are **snapshotted when the session's first message arrives** (the agent can edit its own `AGENTS.md`, so a live read would let it write its own pre-approvals); an edit applies from the next session. A project file can add restrictions but never lift a deny line.
- **The agent helps maintain it:** the agent is told the rulesheet exists and that you can edit it at any time. When a call was blocked by a rule you no longer want — or you state a new standing preference ("committing is always fine", "never read table X in the db") — the agent **proposes the exact rule edit** and applies it only after you confirm. It never writes a rule from its own prose alone.
- **Backstop:** 3 failures in a row stop auto-review for the session (blocks, no prompts); a cap of 200 per session is the runaway guard.
- **Frequency is yours:** `sampleRate` (0–1) says what fraction of flagged calls actually get a review; a skipped one blocks like any unreviewed refusal. With the reviewer ON it judges **every** flagged call, whatever its class — `classes` only shapes the deterministic tier (auto/ask/deny) and is shown in the tab. Defaults = every flagged call, up to the caps.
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
  classes: [network, outside-workspace, destructive, exec]  # deterministic tier only;
                            # the reviewer (when ON) judges every flagged call regardless
  sampleRate: 1            # fraction of FLAGGED calls that get a review, in [0,1].
                           # 1 = every flagged call (default, today's behavior);
                           # 0 = the reviewer never fires; a skipped call blocks
                           # like any unreviewed deterministic refusal.
  maxPerSession: 200
  maxConsecutiveFailures: 3
  rulesheet:               # standing rules the reviewer checks before judging
    # The built-in floor is small and universal (memory, user-data purge,
    # own-store facts); personal rules go here or in projectRules below.
    allow:
      - "deploying with ./deploy.sh is always authorized"
    deny:
      - "never touch production"
    environment:
      - "the trusted repo is ~/dsh/projects/vibe-guard"
  projectRules:            # opt-in: the reviewer reads the project's own rules
                           # files (its AGENTS.md + the files below), so it lives
                           # by the SAME rules the agent does. Char-capped.
    agentsMd: true         # default: inject <workspace>/AGENTS.md when it exists
    files:                 # absolute/~/ or workspace-relative; missing = skipped
      - "~/.dsh/AGENTS.md"
    maxChars: 24000        # total budget across all sections (default 24000)
```

## Using it

- **Tiers** (right-sidebar tab, or the chat-box access dropdown), **per session**: `auto` = the table above, `ask` = guard off (the host's rules decide; only rule writes and the unparseable-command floor keep their guard — secrets are reviewable, not hard-blocked). They move the real knobs (`workspace-write` + approval policy). No fake preset is registered. Switching the tier in one session never changes another.
- **Web research phrase:** if your latest message says e.g. "pls research in the web for X", plain `curl`/`wget` fetches run unprompted **for that turn only**. Uploads, `curl -o file`, `curl | sh`, `ssh`, `git push` and installs are not covered. Only your typed words count.
- **Rules:** the agent may *propose* a rule; only a confirmed call writes one, using your own wording. `allow` is exact, never a glob; `deny` / `never-read` are permanent until you revoke. Scope is `session` or `project` (a project rule covers every session opened in that checkout). Stored in `~/.dsh/vibe-guard-rules.jsonl`.

- **Tab tools (0.11):** a persistent, filterable **decision log** (from telemetry, survives restarts, JSONL export, redacted), a **reviewer status card** with a user-only reset, a **"why was this blocked?" check** (runs the real classifier and policy, executes nothing), and **suggested rules** from commands you approved repeatedly (accepting one appends an allow line to your rulesheet). Routes: `GET /decisions?persisted=1`, `GET /reviewer`, `POST /reviewer/reset`, `POST /explain`, `GET /suggestions`, `POST /suggestions/accept` under `/api/dsh-vibe-guard/`.

### Tools it adds

| Tool | Purpose |
|---|---|
| `vibe_guard_status` | State: tables, deny tier, domains, grants, memory roots, ledger |
| `vibe_guard_rule` | Propose a rule (always asks you, never auto) |
| `vibe_guard_rulesheet` | Propose an edit to your editable rulesheet sections (always asks you, never auto) |
| `vibe_guard_revoke` | Revoke a grant (user action) |
| `vibe_guard_justify` | Manual "review this now" after a soft block; mostly redundant with auto-review |
| `vibe_guard_escalate` | Ask you to allow a blocked call once, for that exact command. Your own deny rules cannot be escalated past |

## Install

```bash
npx @deepseek-ai/dsh plugin --profile web add dsh-vibe-guard
```

Restart `dsh web` (a new `insert:` entry needs a restart). Update with `npx @deepseek-ai/dsh plugin --profile web update dsh-vibe-guard`, then restart. Needs `pnpm` in PATH. Verified on dsh 0.2.2-rc.1; compatible with `>=0.2.0-rc.1`. Or straight from GitHub: `dsh plugin --profile web add "github:JoblessJoe/dsh-vibe-guard#main"`.

<details>
<summary><b>One-time setup: let the host fence see your memory dirs</b></summary>


The guard never blocks a memory write, but the host sandbox is a separate layer. Under `workspace-write` it only allows the workspace, `/tmp` and `additionalWritableRoots`. A memory dir outside the workspace needs one grant, or writes die with `[sandbox: file access denied under workspace-write mode]` (that error comes from the host, not this plugin).

Memory roots are discovered from `~/.claude/projects/*/memory/`, `~/.agents/memory/` and each project's `AGENTS.local.md` under `$DSH_PROJECTS_ROOT` (not `~/.agents/` itself or the whole projects root — those also hold instructions and skills), plus the config `memoryRoots` list. Discovery re-runs on a miss (at most every 30 s), so a memory dir created after startup is picked up without a restart. If a root is not covered, the plugin logs a startup warning with the exact lines. In `~/.dsh/profiles/<profile>/cordis.patch.yml`:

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

**Protects:** secrets (reviewed before they are read, not silently passed), user data outside the workspace, your approval clicks (approval fatigue: people accept ~93% of prompts), and the trust ledger.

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
| Model review | ❌ | every call | only flagged calls |
| Network fence | ❌ | ❌ | ✅ default-deny allowlist |
| Secrets tier | ask | LLM-judged | reviewer-decided, no hard deny |
| Agent-writable trust | n/a | n/a | ✅ impossible |
| Works headless | ✅ | ❌ | ✅ |

Prior art: [dsh-perm-guard](https://github.com/a903067276-rgb/dsh-perm-guard) (discontinued 2026-10-01).

## Develop

```bash
node scripts/build.mjs                 # rebuild lib/ (committed lib/ is what runs)
node scripts/validate-registration.mjs # run BEFORE any restart
npm test                               # full suite (node:test + tsx); set DSH_SRC=<built harness checkout> for the 4 pipeline specs
                                       # DSH_SKIP_LIB_CHECK=1 skips the 'lib/ equals a fresh build' check
```

More: [WHAT-IT-DOES.md](WHAT-IT-DOES.md) (behavior as built).

## License

MIT

## Telemetry (opt-in)

Off by default. Set `telemetry: { enabled: true }` in the plugin config to log every decision to `~/.dsh/vibe-guard/telemetry.sqlite` (local only, 30-day retention, secrets masked). Analyse with `node scripts/analyze-telemetry.mjs`. The persisted decision log in the tab needs it on.
