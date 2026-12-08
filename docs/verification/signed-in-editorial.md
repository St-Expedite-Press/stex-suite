# Signed-in editorial workflow

The paired browser acceptance passed on 2026-12-02 with clean Suite
`c9b1a8ed80f0dd885513621759b1ebe45c0c2909` and Igor
`8954acfae6fef286211374dd35c63f7886272990` on Windows, Node `22.23.5`.
The [earlier integration sprint record](integration-delivery.md) keeps the
earlier browser and full-gate revision pairs separate.

## Reproduce

Build the Igor renderer in its checkout. From Suite, use the pinned Node
version, Chrome or Edge, LuaLaTeX and `pdftotext`. Choose a fresh output
directory.

```text
node scripts/verify/verify-project-directory.mjs --igor-root "<clean Igor checkout>" --editorial-out "<artifact directory>"
```

The verifier creates disposable local accounts, project membership,
services, credentials and a synthetic book. It writes `report.json` and
`fletcher-proof.pdf` after the browser downloads the compiler proof. The
browser reaches the actual hosted admission code through a local fixture
proxy. Inference uses a loopback recording gateway with scripted replies.

On the same candidate code, the Pantheon suite passed 75 tests, Frige
passed 236 with one Unix-socket skip, and the platform passed 217 with
one skip. Igor's standalone test chain, renderer build and typecheck passed.

## What passed

- The signed-in author selected *Fletcher* in Pantheon and started an Igor
  session. **Open book in Frige** carried the conversation ID. Frige initially
  presented its password prompt and opened the bound book after its own
  unlock check.
- Frige proposed changing “hawk turned once” to “hawk wheeled once” against
  that piece's exact source digest. The canonical bytes stayed intact through
  review. **Apply** wrote the new text. LuaLaTeX typeset the updated poem, and
  the browser downloaded the exact bytes identified by the compiler page map.
- The author confirmed the reason, “Wheeled conveys the bird’s circular flight
  in a single verb.” The decision `812ef86a-e949-4bbf-9332-229836ec25c6`
  links contract `520cdcd0-daad-4b2e-8b54-44d909108904` to the Frige revision
  `d16b63b7-27a2-474e-9889-c67fee4efad9`. Frige read that revision back and
  its bytes matched the accepted hash.
- A fresh Igor conversation asked what changed and why through the composer.
  The turn reached the recording gateway with the private, Frige-verified
  editorial evidence already in context and an empty tool list. Its displayed
  answer named the edit, gave the confirmed reason and cited
  `stex://frige/revision/d16b63b7-27a2-474e-9889-c67fee4efad9`.
- Reopening the session after Igor restarted and continuing it into a new
  session retained the book handoff. Rotating Frige's password refused the
  earlier unlock for the workstation and recall. Withdrawing Suite membership
  refused the other account's handoff and continuation. While that account
  still had both project access and a current Frige unlock, its independent
  conversation received no private decision evidence.

The edited source SHA-256 is
`b8488253631f40d19e24442bc0b25590dea399bfbc572967a4d33f0739149eb1`.
The PDF SHA-256 is
`640f6b1b0cdd61fb9c7968779fafa8d96d273426f172466ce56207ba238f6fab`.
The downloaded proof is 8,323 bytes. Poppler reported one 432 × 648 pt page
with embedded Latin Modern fonts and extracted the revised line. The
earlier four-page 5.5 × 8.5 in production fixture is recorded separately.

## Release and live-model gates

This fixture verifies the joined local workflow with a scripted gateway.
The canonical local gate passed 25 checks on the separate, clean pair of
Suite `c9b1a8e` and pinned Igor `37368dc` under Node `22.23.5` and pnpm
`9.15.9`. The gate summary recorded zero drift and the report passed
`run-gates.mjs --check <report> --release` in that checkout. The first
attempt passed 24 checks and failed the Corepack prerequisite because the
disposable Node directory lacked its Corepack installation. The complete
rerun used Corepack beside that executable. The approved pin's skill files
used their committed LF form in a detached verification worktree.

The joined Igor candidate is `8954acf`. Its full release gate requires a
clean release checkout with the chosen Igor revision pinned and trusted CI.

The owner-run live plan remains separate from local verification. Approval
has four parts.

| Approval | Proposed live run |
| --- | --- |
| Gateway target | Name the specific Igor and Frige gateway targets in the private operator record. Confirm both targets have current conversational-only acknowledgements. |
| Credential access | Authorize the operator to use the configured private key file and the disposable fixture account. Keep actual keys and gateway addresses in private configuration. |
| Spend cap | Approve a maximum of US$1 and ten model turns, stopping at whichever limit is reached first. |
| Cleanup | Approve cleanup of the synthetic book, temporary accounts, created conversations and gateway sessions. Retain the redacted report and proof. |

The established [private harness dry-run record](integration-delivery.md)
covers spend and access preflight for the earlier verifier. Its plan-only run
was repeated under Node 22.23.5 with placeholder targets, with no connection
made. The live run of the joined workflow remains pending.
