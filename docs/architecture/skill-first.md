# Skill-first architecture: audit and design (D-034)

The governing rules are in the root charter's
[skill-first section](../../AGENTS.md#skill-first-d-034) and the
[Igor charter](../../stex-igor/AGENTS.md). This record holds the evidence
behind them: what the pinned Hermes runtime offers, what STEX already had,
and how skills reach Igor now.

## Pinned Hermes capabilities (v0.23.4, `8fc0374`)

The pinned upstream source was read through git objects. The nested
checkout on disk was not used.

| Capability | Classification | Evidence and notes |
| --- | --- | --- |
| Skill discovery and loading | Native, disabled | The skills index and `skills.auto_load` appear only when a `skills` tool is present (`agent/system_prompt.py`). STEX pins every toolset empty, so the model never sees a skill |
| `SKILL.md` format | Native parser | Parsed keys: `name`, `description`, `platforms`, `environments`, `requires_apps`, `metadata.hermes.*`, `tags`, `related_skills`, `deps`, `required_*`, `compatibility`. `version` is not parsed. Linked `references/`, `templates/`, `scripts/` and `assets/` are served with traversal checks |
| Skill authoring (`skill_manage`) | Native, disabled | Ships in the same `skills` toolset, so there is no read-only option. It can create, edit, patch, delete and write files. Defaults: `guard_agent_created: false`, `write_approval: false` |
| Procedural memory | Native, disabled | `MEMORY.md` and `USER.md` load whenever memory is on. STEX keeps memory off (D-022, D-032) |
| Session history search | Native, disabled | `session_search` toolset |
| Toolset management | Native, available | A saved empty list means no tools, no MCP merge and no context engine |
| Scheduled execution | Native, available | A cron job created through the API server takes its tools from `platform_toolsets.cron`. STEX left that key unset, so such a job would fall back to the default `hermes-cron` bundle. **Fixed locally (D-034):** the key is now pinned empty. It reaches the VM only when the profile script is next applied |
| Delegation | Native, disabled | STEX's one Knowledge consultation is run by the inference service |
| Limits and isolation | Native, available | STEX pins `agent.max_turns 4` and a network-less Docker terminal backend, which is moot with no terminal tool |
| Evaluation | Needs adaptation | Upstream evals are runtime regression probes. Skill quality is evaluated by STEX's own tests |
| Project context files | Native, unused | `.hermes.md`, `AGENTS.md` and `SOUL.md` loading. Not used, because it is runtime state outside version control |

## Inventory before D-034

- **The skills were inert.** None of the twelve `SKILL.md` files, and none
  of the four `profile.json` files, ever reached a model. Nothing installed
  them, and the toolsets were empty.
- **What models actually receive.** These texts were the real procedures:
  - the fixed identity and boundaries (`model-config.mjs`);
  - the system envelope;
  - Frige's scope-turn instructions (`stex-proposal`, about 2.3 KB);
  - Igor's workspace instructions (about 2 KB);
  - the Knowledge consultation texts.
- **Duplication.**
  - The "proposal only, never claim it was applied" rule is stated in five
    places.
  - The Knowledge contract is stated in four.
  - The consultation protocol is stated twice: in `delegation` and
    `CONSULTATION_OFFER`.
  - The editorial and layout rules exist both as skill prose and as scope
    instructions.
  - The `.codex` development roles are byte-identical copies in both
    repositories.
- **Obsolete items.**
  - `runtime/verification/native_profile_exchange.py` still lists the
    eight-profile v2 catalog.
  - The developer guide's "seven specialists" line.
  - `screen-printing` assigned to Frige.
  - Wording left from the retired specialists in the `visual-production`,
    `delegation` and Frige skills.

## How skills reach Igor now

1. **Format.** Skills stay in the native Hermes `SKILL.md` format under
   `stex-igor/hermes/skills/`. STEX metadata lives in the frontmatter as
   `metadata: {"stex": {...}}`. Single-line JSON is valid YAML, so Hermes
   parses and ignores it, and Node reads it without a YAML dependency. The
   fields are `version`, `status` (`draft` or `trusted`), `surfaces`,
   `projectKinds`, `capabilities`, `widgets`, `studio`, `checks`, `recovery`
   and `automation`.
2. **Selection.** For an Igor workspace turn, the inference service sends an
   index (name and description) of the trusted skills for that surface. It
   also sends the full bodies of those that match the active project's kind,
   or that apply to every project, within a fixed character budget. The
   order is deterministic.
3. **Operation formats.** The fenced block formats (`stex-workspace`,
   `stex-frige`) are tool contracts, not procedures. They stay as constants
   in the service, and skills refer to them.
4. **Native loading.** Enabling the native `skills` toolset would need four
   safeguards: `skills.write_approval: true`, `guard_agent_created: true`,
   read-only mounted skill directories, and no `deps`, required variables or
   credential files in STEX skills. It also needs its own decision and
   isolation evidence. Until then, nothing changes on the Hermes side.

## Second Brain OS (reference, not imported)

`undefined-ui/second-brain-os` (MIT) was reviewed again on 2026-11-30.
`secondbrainos.dev` served no readable content.

- **Patterns adopted as practice:**
  - trigger and anti-trigger wording in each skill's description;
  - a "report before repair" step with a fixed output template;
  - health metrics as gates;
  - read-only reviewers in a clean context.
- **Not found there:** an interview-to-skill workflow and any "run N times,
  then automate" rule.
- **Not adopted:** its plugin installers, scheduled vault edits and
  connectors run third-party code or write unattended. The earlier
  [reference assessment](second-brain-reference.md) stands.
