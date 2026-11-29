# Frige workstation stabilization

The baseline was suite revision `9c4f77c`. The change is in Pantheon's
workstation and its disposable browser verification. Frige still owns
manuscript bytes, saved editorial records, publication profiles and proofs.
The publishing APIs and manuscript format are unchanged.

## Reproduced and repaired

- A delayed failure in the main conversation put its message into the
  continued conversation's composer. Pending content, draft text, the
  selected passage, answers and notices now follow the originating thread.
  A failed switch returns to the last conversation that opened successfully.
- A delayed navigation load replaced Markdown typed after the request
  started. The regression checks the exact editor text, selected tree row
  and URL. Back or Forward restores the current URL when a load fails or the
  author keeps editing.
- A successful response with a malformed turn receipt is treated as
  unconfirmed. The verified fixture lets the real engine record the turn
  before replacing the response. The transcript reloads, the draft remains
  available, and retrying it opens a confirmation before another request.
- Delayed and malformed profile saves preserve later input. In the
  malformed-response case, a separate write advances the saved revision.
  The next workstation save uses its original baseline and is refused,
  preserving the separate write. The draft keeps its override scope when
  browsing and still guards page exit with its panel closed.
- Chrome checks that a transient excerpt approval failure can be retried,
  two failures in one conversion batch are reported by filename, and a
  startup outage can be recovered from the book page. Confirmations inside
  the workstation use the same keyboard-accessible dialog. The page-exit
  guard uses the browser's own warning.

## Review and verification

Independent review used two rounds with a disposable book and simulated
inference. It reproduced additional cases involving overlapped navigation,
unconfirmed sends, and a malformed design receipt removing the revision
guard. The browser regressions cover the confirmed fixes.

- `corepack pnpm verify:frige` passed 32 workflow checks in Chrome. It
  generated a real LuaLaTeX proof and captured desktop and mobile screenshots
  at 1440, 1024, 768, 390 and 320 pixels. The default report location is
  `stex-frige-verification/report.json` under the system temporary directory.
- A disposable Chrome smoke check through `dev:alpha` opened Frige, checked
  the initial focus on **Keep editing**, and confirmed the draft survived
  dismissal of the confirmation.
- JavaScript syntax checks, `git diff --check`, and
  `corepack pnpm build:pantheon` passed. On Node 22.23.5 the full
  `corepack pnpm test` passed with 511 tests, zero failures and three Windows
  skips for a Python Unix-socket test and two symlink cases. The first full
  run hit a Windows `EBUSY` while removing a disposable proof directory.
  The isolated compiler test and the full retry both passed.

The workstation retains Markdown in the browser editor and unsent
conversation drafts in the open tab. Live accounts, paid model turns,
virtual keyboards and on-device touch selection require separate acceptance.
The writing, editorial and production layout presets and the editor
prototype are follow-on interface work.
