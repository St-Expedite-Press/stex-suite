# Frige publishing and compatibility boundaries

## Publishing v1

`stex.frige.publishing.v1` is the additive engine API used by Pantheon's
publishing library and mature manuscript workstation. The engine prefix is
`/api/stex/publishing/v1`, mounted through Pantheon at
`/frige/api/stex/publishing/v1`. Successful responses carry
`X-STEX-Contract: stex.frige.publishing.v1`; the version is in the URL, and
existing operation response bodies are preserved. Pantheon owns presentation
only. Frige owns source, hashes, proposals, builds, attachments and preflight.

| Method | Suffix after the version prefix | Operation |
| --- | --- | --- |
| GET / POST | `/books` | List eligible books / create a new title-author scaffold |
| GET | `/project/graph`, `/project/artifacts`, `/project/reference-map`, `/project/page-map` | Read the selected book's graph and derived artifacts/maps |
| POST | `/project/refresh` | Refresh the selected book's derived graph |
| GET / PUT | `/nodes/<id>` | Read a source node / explicitly save `{source,baseHash}` |
| GET | `/nodes/<id>/revisions`, `/nodes/<id>/revisions/<revision>` | List revision metadata / read a historical source |
| POST | `/nodes/<id>/revisions/<revision>/restore` | Restore exact source as a new revision: an explicit Apply naming `{baseHash, baseRevisionId, afterHash, operationId}` (H2.4) |
| GET / POST | `/nodes/<id>/decisions` | List recorded decisions / record a reason against the current source |
| GET / PUT | `/project/design` | Read (the effective design: house plus the book's overrides, with `house`, `defaultHash` and `canRestorePrevious`) or validate/save the publication profile, including section and piece overrides (below). Only values differing from the house are stored. The house constitution itself is [`house-style.v1`](house-style.v1.schema.json), shipped with Frige, never copied into a book |
| POST | `/project/design/house` | Author-initiated: clear the book-level overrides so the book follows the house style (D-037); the previous profile is kept. Replies `{ design, hash, canRestorePrevious }` |
| POST | `/project/design/restore` | Restore the profile saved before the last house-style application; `409 NO_PREVIOUS_DESIGN` when none |
| GET / POST | `/project/build` | Read build state / compile `{scopeId,mode}` with LuaLaTeX |
| GET | `/project/preview`, `/project/preflight` | Read the existing PDF / diagnostic preflight |
| GET / POST | `/project/live-build` | Read staging state / explicitly stage a current verified book-order proof |
| GET / POST | `/project/attachments` | Read source manifest / upload bounded source documents |
| GET | `/project/attachments/<id>/excerpt` | Preview the exact bounded excerpt and its hash |
| POST | `/project/attachments/<id>/approve` | Approve the previewed excerpt using `{hash}` |
| POST | `/project/attachments/<id>/convert` | Convert a stored attachment that has no text yet. With a converter, uploads return `awaiting-extraction` and are converted one by one this way (503 without a converter, 409 once it has text) |
| GET | `/project/attachments/<id>/outline` | Likely piece openings of a converted upload: `{id, name, chars, outline: [{text, offset}]}` (see [Importing pieces](#importing-pieces-from-a-converted-upload-d-036)) |
| POST | `/project/import` | The author's own import of pieces from a converted upload, applied at once (same section) |
| GET | `/artifacts/<id>` or `/artifacts/<id>/content` | Read artifact metadata / inert content, optionally `?download=1` |
| GET | `/scopes/<id>/turns`, `/scopes/<id>/changes` | Read that scope's editorial thread (its first conversation) / current change contract |
| | `/scopes/<id>/conversations…` | A scope's named conversations, summaries and continue: see [Editorial sessions](#editorial-sessions) |
| POST | `/scopes/<id>/turn` | Offer selected sources and a message or validated answer to inference |
| POST | `/scopes/<id>/changes/decide` | The author's decision `{changeSetId, nodeId, decision}`. Accepting is explicit Apply and also needs `expected`: see [Explicit Apply](#explicit-apply-d-038) |
| GET | `/project/contracts` | List change contracts, newest first, without manuscript text; optional `?scope=<id>` or `?node=<id>` |
| GET | `/contracts/<id>` | Read one change contract in full |
| POST | `/contracts/<id>/revert` | Roll back the contract's accepted changes: `{nodeId?, expected}`, an explicit Apply (see [Explicit Apply](#explicit-apply-d-038)) |
| GET | `/inference/health` | Read the labelled inference availability |
| GET / PUT | `/settings/models` | Read/save existing server-side role/model settings |
| GET | `/settings/model-catalog` | Read the gateway's model catalog |

Book selection is explicit in `?book=<id>`. Stable node ids, source hashes,
compiler-derived page maps and profile hashes keep their existing semantics.
New compiler maps include `pdfSha256`, the SHA-256 digest of the PDF
generated with the map. Preflight and live-build handoff reject a mismatched PDF
for a map carrying this field. Existing maps retain their prior fields.
A section's scope id is `section-<16 hex>`, derived from its top-level folder
without regard to case, so it survives renaming or reordering the section's
first piece. A folder that appears in several places in the reading order
gets `-2`, `-3`…. Each run keeps the id of the run it shares the most pieces
with: first the previous graph's runs, then every id the folder has had,
which `.texgraph/section-aliases.json` keeps with the pieces it last held (so
a run that leaves the book and returns, or a graph that is rebuilt, gets its
id back). A run whose pieces were all replaced keeps the id of a run whose
pieces all left, only when that pairing is one for one. Any other run gets an
id never issued before. Ids are matched by pieces, so a run can take over the
id, and the conversation and proposals, of a run whose pieces it now holds;
when runs merge, the larger overlap wins and the other id's records stay
unattached until a run holding its pieces returns. Each
section in the graph lists `legacyIds`: the earlier `scope-<node id>` form
for every piece it now holds, plus any such id with recorded data that
`.texgraph/section-aliases.json` remembers for it (the first section to claim
an id keeps it). Any of them is accepted wherever a scope id is, including
proof and live-build matching, and conversations, proposals, contracts and
artifacts recorded under them belong to the section; new records are written
under the current id. An acceptance refuses, as `stale`, a change to a piece
outside its conversation's scope: for a section, its current pieces; for the
book, the reading order and the table of contents.
Frige validates selections and paths, serializes accepted source writes, and
rejects stale saves/proposals with `409`. A source write containing an
unpaired UTF-16 surrogate returns `400 INVALID_SOURCE` before replacing bytes.
A save that detects another edit after writing returns `409 STALE_SOURCE`
and leaves the later edit in place. JSON bodies are decoded as a UTF-8
stream, and malformed encodings are refused with `400`.
A response is not a press-readiness claim.
Source lineation, stanza/indentation, Unicode, provenance and review
authority are independent of Pantheon layout or typography.

The facade also exposes the existing local one-page compatibility operations
(`/health`, `/book`, `/pages`, `/pages/<id>` and their preview/turns/proposal/
build/turn/proposal-accept-or-reject actions) over the same validators. The
current platform library opens manuscript books, not a second book store.
PDF.js files remain static resources at `/frige/vendor/pdfjs/…`.

Unknown facade routes fail `404`, unsupported methods `405` with Allow, invalid
input `400`, stale source/proposals or duplicate answered prompts `409`, and
unavailable inference `503`. Failed compilation returns `422` and preserves
the last successful PDF. Requests retain the 12,000,000-character bound;
editorial messages are at most 12,000 characters, recent inference context is
bounded by the existing scope/turn contract, LuaLaTeX has a 30-second timeout
with shell escape disabled, and editorial inference waits at most 300 seconds.
Existing store/contract limits on sources, attachments and reply parts remain
authoritative; the facade adds no automatic retries or authority.

This remains local single-user access with the same Host/Origin checks as the
legacy boundary below. Pantheon holds no inference secret and never opens
engine files. The old unversioned APIs stay available for compatibility, with
no meaning changed in place. Engine UI entries redirect to the configured
loopback Pantheon `/frige/`, preserving project queries. A breaking publishing
API change requires a parallel v2 and consumer migration.

### Editorial history and decisions

The additive `stex.frige.editorial.v1` records belong to the selected
manuscript book. Use the same publishing v1 prefix and `?book=<id>`. These
routes share its project-password check and hosted account gate. Historical
source and decision text are returned only for the selected book and piece.

- **List revisions.** `GET /nodes/<id>/revisions` returns
  `{schemaVersion,nodeId,currentHash,currentRevisionId,entries,nextBefore}`.
  Each entry has `id,parentId,hash,kind,at,summary,provenance` and, when
  restored, `restoredFrom`. IDs are UUIDs and hashes are SHA-256 of exact
  UTF-8 source. Kinds are `baseline`, `observed`, `save` and `restore`.
  Baseline and observed entries have `provenance: {role: "unattributed"}`.
  Saves and restores use `{role: "author"}` for the explicit user operation.
  A restore made since H2.4 also names `actor`, `operationId` and
  `requestDigest`, so the entry is the restore's receipt.
  An untouched piece has an empty list and null current revision. If the
  file differs from its last journal entry, the list reports the on-disk
  hash and null current revision.
- **Read a revision.** `GET /nodes/<id>/revisions/<revision>` adds
  `schemaVersion,nodeId,source` to one revision entry. `source` is the
  exact snapshot, including line endings, BOM and any missing final newline.
- **Restore (explicit Apply, D-038, H2.4).** Restoring replaces canonical
  text, so `POST /nodes/<id>/revisions/<revision>/restore` names what the
  author reviewed. The body is `{baseHash, baseRevisionId, afterHash,
  operationId}`:
  - `baseHash` and `baseRevisionId` come from the latest listing. An explicit
    null revision id is valid when that listing has no current revision.
  - `afterHash` is the hash of the revision being restored, which is the
    target side of the comparison shown.
  - `operationId` (8–96 of `[A-Za-z0-9_-]`) is kept for retries of the same
    staged comparison.

  The actor is the admitted actor from the request, never a body field.
  Under the source-write queue, Frige checks the base (`409 STALE_SOURCE`),
  that the revision's snapshot still hashes to its recorded hash
  (`409 CONTRACT_INTEGRITY`), and that this hash is `afterHash`
  (`409 REVIEW_REQUIRED`; a missing `afterHash` is refused the same way).
  None of these refusals writes anything. A missing `operationId` is
  `400 INVALID_EDITORIAL_REQUEST`, and no admitted actor is
  `401 ACTOR_REQUIRED`.

  A restore returns `{node, revision, receipt, replayed}`:
  - `revision` is the new revision event, linked to the preceding event
    (`parentId`) and to `restoredFrom`.
  - `receipt` is `{nodeId, revisionId, priorRevisionId, restoredFrom, hash,
    actor, operationId, at}`. It is read from that journal entry, which is
    written under the journal's existing intent.
  - An identical retry, including one after a stop that the next journal
    load settled, returns the recorded receipt with `replayed: true` and
    writes nothing. The same `operationId` with a different body, or from
    another actor, is `409 OPERATION_CONFLICT` and returns no receipt. A
    malformed base is `400 INVALID_EDITORIAL_REQUEST` before any replay
    lookup.
  - Restoring identical bytes returns `revision: null` and `receipt: null`.
  - A proof built from the replaced text no longer matches the manuscript,
    and clients label it Historical. The snapshot's bytes must verify against
  its hash and decode exactly as UTF-8. A preexisting source above the
  new-save size limit can still be restored from its verified snapshot.
- **Record or list decisions.** `POST /nodes/<id>/decisions` accepts
  `{baseHash,baseRevisionId,reason}`. A nonblank reason of at most 4,000
  UTF-16 units is saved with `id,at,revisionId,reason,provenance` and returned
  with `schemaVersion,nodeId` and status `201`. The role is `author`. A
  decision can establish a baseline for a piece with no edits and never
  writes manuscript source. Repeating the same trimmed reason on the same
  current revision returns the existing record. If the original request
  established an initial revision, reload the list after a stale reply to
  obtain that revision id. `GET /nodes/<id>/decisions` returns
  `{schemaVersion,nodeId,entries,nextBefore}`.

Both lists return at most 50 entries newest first. Pass the preceding
response's non-null `nextBefore` as `?before=<id>` to continue. Unknown
revision ids or cursors return `404 REVISION_NOT_FOUND`, invalid bodies
return `400 INVALID_EDITORIAL_REQUEST`, and a moved source hash or event id
returns `409 STALE_SOURCE`. Inaccessible or damaged journal state returns
`503 EDITORIAL_UNAVAILABLE`.

The existing guarded `PUT /nodes/<id>` response is preserved and a changed
save now adds a revision. Canonical Markdown stays in `manuscript/`.
Frige stores an atomic metadata journal and hash-deduplicated snapshots in
private project state. For a save or restore, Frige records the prior bytes
and a pending event before it writes the source. After interruption it
commits the event only if the file contains the intended bytes. A different
or missing file is left alone. A subsequent editorial write can record an
observed revision when it encounters untracked source. Existing proposal
acceptance and rollback can advance source outside this journal. They
reconcile a pending save before writing and continue to use the change
contract for their own provenance.

### Approved document excerpts

The selected book's password boundary applies to upload, excerpt preview,
approval and the Frige conversation. The excerpt route returns
`{id,name,excerpt,hash}` for supported UTF-8 text and `404 EXCERPT_UNAVAILABLE`
when an excerpt cannot be read. Approval accepts its SHA-256 hash and
returns `409 STALE_SOURCE` if the displayed excerpt changed. A changed
extraction requires a fresh preview and approval.
Publishing and legacy attachment changes share one per-book write queue.
Unavailable or damaged attachment metadata returns `503 ATTACHMENTS_UNAVAILABLE`
and is preserved.

New attachment records include a lowercase SHA-256 `sourceSha256` of the
original bytes. This digest is separate from the approved excerpt hash.
Both upload APIs still create an independent attachment record. On a
successful upload, the response may include `duplicateOf`, the ID of an
earlier available, byte-identical original in that book. This advisory
value is limited to the upload response. It never transfers approval.
The engine compares at most 64 plausible originals with a combined
declared size of at most 32 MB per upload. It also considers available
digestless records without rewriting them. If deferred conversion reads
bytes that differ from a recorded original digest, it refuses with
`409 ATTACHMENT_CHANGED`.

Frige checks the 32 most recent approvals and offers up to eight matching
excerpts to Igor. Each excerpt is at most 6,000 UTF-16 units with intact
Unicode boundaries. The gateway may omit optional excerpts to fit the
turn budget. An old approval without an excerpt hash remains a legacy
record until the reader approves the displayed excerpt. A successful
MarkItDown extraction makes supported PDFs and DOCX documents eligible
for the same excerpt review.

### Passages v1 (approved excerpts)

`stex.frige.passages.v1` is a read-only export of passages from approved
document excerpts (`apps/frige/src/passages.mjs`). It is separate from
`stex.project.context.v1`, which stays manuscript-only.

| Method and path (under `/frige`) | Response |
| --- | --- |
| `GET /api/stex/passages/v1/projects/:id/search?q=` | `{schemaVersion,project,passages,truncated}`; at most 20 passages with citation fields and a snippet of at most 240 characters |
| `GET /api/stex/passages/v1/projects/:id/attachments/:attachmentId?excerpt=&start=&end=&passage=` | `{schemaVersion,project,passage}` with the exact `text` |

Only attachments in `approved` state whose current excerpt still hashes to
`approvalHash` are searched or read; nothing beyond the approved excerpt
bytes is ever returned. Passages are deterministic segments (paragraphs,
long ones split at whitespace) of the excerpt. A citation is
`{reference,attachmentId,title,originalSha256,excerptHash,start,end,passageSha256}`,
with `start`/`end` as UTF-8 byte offsets into the approved excerpt. Reads
re-verify every field: an unapproved or changed document is `404 NOT_FOUND`,
a range that no longer names a segment with the same bytes is
`409 STALE_PASSAGE`. The project password applies as for the context export;
server-to-server readers without an unlock cookie cannot read a protected
project. Nothing is stored.

### Layout overrides

The publication profile may carry overrides for a section or a piece,
additively: a profile without them is unchanged and keeps its hash.

| Field | Keys | Allowed settings |
| --- | --- | --- |
| `sections` | A section's top-level folder name (at most 255 characters), as in the graph's `book.sections[].folder` | `fontSize` with `leading`, `opensRecto`, `headText` (the recto running head: 1–120 characters on one line) |
| `nodes` | A piece's node id | `fontSize` with `leading`, `opensRecto`, `opensVerso` (the piece opens on the next left-hand page, for example an epigraph facing a preface; not with `opensRecto`) |

- The nearest level that sets a value wins: the piece, then its section, then
  the book.
- A section's `opensRecto` applies to the first of its pieces that prints. A
  folder that appears in separate runs of the reading order forms a separate
  section each time, and its override applies to each run.
- Trim, margins, body font, folios and running heads stay book-wide.
  Footnotes keep the book's note size whatever size their piece is set in.
- The book setting `movementOpening` is `standard` (the default, stored as
  absent so existing books keep their hash) or
  `title-recto-epigraph-verso`: a section opened by a section note prints the
  note's heading alone on a recto, the rest of the note (its epigraph) on the
  facing verso, or a blank verso when there is none, and the section's first
  piece on the next recto. A note whose rest is only a `*(no epigraph …)*`
  line has no epigraph: that line is a composition instruction, listed in the
  build's `compositionWarnings` and not printed.
- Trims: 5 × 7, 5 × 8, 5.5 × 8.5, 6 × 9, 6.14 × 9.21 and 8.5 × 11 in.
- Size and leading are set together, with the book's rules: size 8–18pt,
  leading 8–30pt and not below the size. An empty value counts as not set.
  No value is LaTeX.
- A `PUT` may carry `baseHash`: the profile hash the form was filled from.
  If the profile has changed since, the save is refused with
  `409 STALE_DESIGN` and nothing is written, so an outdated form cannot undo
  an accepted layout change. `baseHash` is never stored. The workstation
  always sends it; a save without it keeps the earlier behaviour.
- On `PUT`, overrides merge by key: an object replaces that override, `null`
  or an object that sets nothing clears it, and keys left out are kept. An
  override that is new or changed must name a section folder or a piece in
  the current reading order; otherwise `400`. An override resent unchanged
  is kept even if its target has since left the reading order, and can
  always be cleared.
- A stored invalid override is dropped on read without affecting the rest
  of the profile.
- The profile hash covers overrides. Changing any override changes the
  profile, so every proof made under the previous profile is reported stale.
- Each page-map node for a piece that prints records the settings it was
  typeset with as
  `layout: {fontSize, leading, sizeFrom: "book" | "section" | "element", opensRecto}`.

### Book design by conversation

A book conversation is offered the book itself: the table of contents, then
every piece in reading order, within the 60,000-character source budget and
the inference service's 80-source bound. Pieces that do not fit are listed
in `withheldNodes`, by title.

The conversation may propose the book's own settings as a layout change at
level `book`:

`layout: { set: { trimSize?, margins?, bodyFont?, fontSize?, leading?, runningHeads?, folios?, rectoOpeners?, headTitle?, movementOpening? }, summary }`

- `null` returns a setting to the house. Margins and leading the book never
  saved follow the house for a new trim or size, as in the Design panel.
- The contract's `set-layout` change has `level: "book"`, `target: "book"`,
  `nodeId: null` and `inherited: null`. Its `before` and `after` hold every
  book-level setting; `baseHash` and `afterHash` are the profile's design
  hashes (16 hex digits).
- Only the author's Apply, bound to those hashes, writes it (D-038); the
  undo is the author's bound rollback and restores the profile exactly.
  Section and piece overrides are kept.
- Unknown keys, invalid values, a proposal that changes nothing and `clear`
  are set aside with a reason. A profile changed since makes Apply `stale`.

The workstation shows the proposal in the conversation as the settings it
changes, before → after, with **Apply** and **Reject**; an applied one
offers **Roll back**.

### Selected passages

Added 2026-11-21 and additive ([D-021](../../docs/program/DECISIONS.md)).
`POST /scopes/<id>/turn` may carry a passage the author selected, beside
`message`:

`selection: { nodeId, baseHash, start, end, text, action }`

- `start` and `end` count the editor's text, in which every line ending is
  one `\n`, which is how a browser text field reports its value.
- `baseHash` is the piece's hash when it was selected.
- `action` is `ask`, `revise`, `explain`, `alternatives` or `compare`.

Before anything is recorded, Frige checks the selection against the piece as
this conversation offers it now:

- `409 PASSAGE_STALE` when `baseHash` is no longer the piece's hash. Nothing
  is recorded, and the author selects again.
- `400 INVALID_PASSAGE` when the selection is not valid:
  - the action is unknown;
  - the piece is not one this conversation offers;
  - the range is invalid, runs past the end, or exceeds 12,000 characters;
  - the text at that range differs from `text`;
  - the turn is an answer to a choice or form.

A selection that passes is mapped to the canonical bytes. It is recorded on
the user turn as `passage: { nodeId, relativePath, title, baseHash, action,
start, end, startLine, endLine, text }`: offsets into the source, its lines,
and its exact bytes. That turn is the contract's `origin.userTurnId`, so the
record of what was asked about needs no change to the contract schema.

The passage goes to the gateway as the scope-turn request field
[`selection`](../texgraph/README.md). For every action except `ask`, a
proposal may change only that passage:

- an edit's anchor is looked for only inside it;
- a whole-text change must leave every byte outside it unchanged;
- changes to other pieces, and layout changes, are set aside with a reason.

### Editorial sessions

A book, section or piece scope holds several named conversations, each an
editorial session with the lifecycle of
[D-027](../../docs/program/DECISIONS.md#d-027--conversations-and-working-sessions-share-one-lifecycle).
They are additive under publishing v1 and use the scope ids of the routes
above. A `conversationId` is `main` or `c-` and sixteen hex digits.

| Method | Suffix after the version prefix | Operation |
| --- | --- | --- |
| GET / POST | `/scopes/<id>/conversations` | List the scope's conversations (archived ones flagged) / start one with an optional `{title}` |
| GET / PATCH | `/scopes/<id>/conversations/<cid>` | Read one with its transition events / change `{title?, archived?, lifecycle?, reason?}` |
| GET | `/scopes/<id>/conversations/<cid>/turns` | That conversation's thread |
| POST | `/scopes/<id>/conversations/<cid>/turn` | A message or answer, with the body of `/scopes/<id>/turn` |
| GET / PUT | `/scopes/<id>/conversations/<cid>/summary` | Read the saved revisions / save the next revision |
| GET | `/scopes/<id>/conversations/<cid>/summary/draft` | Frige's draft; nothing is stored |
| POST | `/scopes/<id>/conversations/<cid>/continue` | Start a new conversation from this one's latest saved summary |

- **First conversation.** The scope's existing journal
  (`.texgraph/conversations/<scope>.jsonl`) is its conversation `main`,
  read in place and never moved, renamed or rewritten. `/scopes/<id>/turns`
  and `/turn` keep working against it. Legacy section ids and anchor-file
  turns merge into it as before. It starts `active`, titled "Main
  conversation", and is recorded in the index only once it is changed.
- **Storage.** Other conversations keep an append-only journal and the
  scope's small index in `.texgraph/sessions/<scope>/`. Index writes are
  atomic and serialized with the store's other writes. An index that cannot
  be read or does not validate fails closed with `503 SESSIONS_UNAVAILABLE`:
  it is never read as "no conversations", and is left untouched. Because
  every send checks the conversation's state there, this also stops new
  turns in that scope's first conversation, including through the older
  `/api/scopes/<id>/turn` route, until the index is repaired. Existing turns
  stay readable.
- **Lifecycle.** States are `active`, `paused`, `awaiting-review`, `completed`
  and `abandoned`. Allowed: `active` to any other; `paused` or
  `awaiting-review` to `active`, `completed` or `abandoned`; a closed state
  to `active` (reopen). Other transitions, including to the current state,
  are `409 INVALID_TRANSITION`. Every transition is appended with time,
  `from`, `to`, `actor` (the actor id) and an optional `reason` of at most
  500 characters. `archived` is a separate flag. A title is 1 to 120
  characters. Conversations are never deleted; a scope keeps at most 200 and
  a conversation at most 1,000 events and 100 summary revisions (`409
  SESSION_HISTORY_FULL`). One PATCH is validated whole before it is applied.
- **Sending.** A message to a `paused` or `awaiting-review` conversation
  resumes it, recorded as a transition with the reason "Resumed by sending a
  message." A message to a `completed` or `abandoned` one is refused with
  `409 SESSION_CLOSED` before anything is stored. An unknown conversation is
  `404 CONVERSATION_NOT_FOUND`.
- **Closing has no editorial effect.** Completing, abandoning, pausing or
  archiving never accepts, rejects, applies, supersedes or reverts a change
  contract. Proposals stay pending and are listed in the summary draft.
  Supersession by a newer proposal stays per scope.
- **Summary.** A saved revision has `revision` (1, 2, …), `text` (at most
  4,000 characters), `decisions`, `openQuestions`, `outstandingProposals` and
  `sources` (each at most 20 entries of at most 300 characters),
  `throughTurnId` (the last turn it covers; a turn of this conversation, or
  the latest when omitted), `author` and `updatedAt`. A save names its
  `baseRevision` (0 before the first); any other value is `409
  STALE_SUMMARY`; invalid content is `400 INVALID_SUMMARY`. Earlier
  revisions are kept.
- **Draft.** `GET …/summary/draft` returns `{conversationId, draft: true,
  generatedBy: "frige-records", baseRevision, throughTurnId, text, decisions,
  openQuestions, outstandingProposals, sources, pendingContractIds}`, built
  without a model from Frige's records: the contracts produced in the
  conversation (accepted, rejected, reverted and other decided changes as
  decisions, pending ones as outstanding proposals, with piece titles), the
  [editorial decisions](#editorial-history-and-decisions) recorded on the
  scope's pieces since the conversation began (matched by time, so another
  conversation's decision on the same piece in that window is included), the
  director's choices and forms that have no recorded answer, and the approved
  excerpts its contracts record as offered. A contract from before
  conversations belongs to `main`.
- **Continue.** The new conversation records `continuedFrom:
  {conversationId, summaryRevision}`. Without a saved summary the request is
  `409 SUMMARY_REQUIRED`.
  Continue is idempotent per summary revision. When a conversation already
  continues from that revision, it is returned with `replayed: true` and
  status `200`, and no second conversation is created. A newer revision
  starts a new conversation (`201`).
- **Context for a turn.** The model is offered only the conversation's own
  recent turns. It is also offered up to three saved summaries as the
  scope-turn request field
  [`sessionSummaries`](../texgraph/README.md#session-summaries): first the
  `continuedFrom` revision, then the most recent completed, unarchived
  sessions of the scope, within 12,000 UTF-8 bytes. The turn records them as
  `offered.sessionSummaries` and the contract as `context.sessionSummaries`
  (category `session-summary`, references only).
- **Attribution.** `createdBy`, a summary's `author` and transition actors
  are the [platform actor](../platform/README.md#platform-actor-v1)'s id, or
  `local` in local mode. With `STEX_PLATFORM_ACTOR_SECRET` set, every request
  that changes state (any POST, PUT, PATCH or DELETE, on these routes and all
  others, including the knowledge observation checkpoint) needs a
  verified actor or is refused `401 ACTOR_REQUIRED`; reads are unchanged.
- **Access.** The project password applies to every route above exactly as
  to the other scope routes.

### Explicit Apply (D-038)

A manuscript edit becomes canonical only through the signed-in author's
explicit Apply on the reviewed change. A standing grant never stands in for
it, and no Igor operation accepts or rolls back anything. Two routes take an
Apply:

- accepting with `POST /scopes/<id>/changes/decide` (`decision: "accept"`);
- rolling back with `POST /contracts/<id>/revert`.

**The body.** An Apply names exactly the changes it covers:
`expected: [{nodeId, baseHash, afterHash}, ...]`, between 1 and 64 entries.

- `nodeId` is the piece, or `null` for a layout change.
- `baseHash` is the exact base the change replaces.
- `afterHash` is the SHA-256 of the exact proposed text, or of the profile.

Together, `baseHash` and `afterHash` are the digest of the displayed diff.
Clients build `expected` from the record they rendered. For acceptance that
is the pending changes it covers (all of them, or the one `nodeId`). For
rollback it is the accepted changes being rolled back.

**What Frige checks.** Inside its write lock, and against the record it is
about to write, Frige checks that `expected` equals that set of changes
exactly. The actor is the admitted actor from the request (in hosted mode,
the verified D-028 actor), never a body field. The book is the store that
owns the record. A change of piece, base, text or set needs a fresh review.

| Outcome | Response |
| --- | --- |
| `expected` absent, or not equal to the changes Frige would write | `409 REVIEW_REQUIRED`. Nothing is written |
| `expected` present but malformed | `400 INVALID_APPROVAL` |
| The stored change no longer carries the text its hashes name (`before` must hash to `baseHash` and `source` to `afterHash`; for layout, the profile about to be written must hash to the approved one) | Text acceptance and every rollback: `409 CONTRACT_INTEGRITY`. A layout acceptance answers `200` with that change `failed` and its `error` set. Either way nothing is written, and the author needs a fresh proposal |
| No admitted actor | `401 ACTOR_REQUIRED` |
| The base moved after review (the piece no longer holds `baseHash`) | Acceptance marks the change `stale` and writes nothing. A rollback answers `409 STALE_SOURCE` |
| An unknown contract | Still `404`, checked before the approval |

The author is recorded on the change: `decidedBy: {actor, via: "author"}` on
acceptance, and `revertedBy: {actor, via: "author"}` on rollback. Rejecting
writes no manuscript text and needs no `expected`.

**Recovery.** Recovery after a stop only settles an Apply that was already
in progress, once. It restores the exact recorded base (only when the piece
holds the proposed text and the base still matches `baseHash`), or records
the outcome as `failed`. It never writes proposed text, never accepts, and a
later restart changes nothing. The author's earlier Apply cannot be replayed:
the author needs a fresh proposal. Replaying an Igor operation
id with the same body returns its recorded results; a different body under
the same id is `409 OPERATION_CONFLICT`.

### Standing grants and Igor's operations (D-034, D-038)

A standing grant lets Igor **prepare** work: read the focused source
(`read-source`) and prepare an undo (`revise-source`). It never accepts or
rolls back. Before D-038 a grant let Igor apply revisions without a click
per edit; that path is removed. Frige owns the grant
([`stex.frige.grant.v1`](grant.v1.schema.json)). Igor's proposals arrive as
[`stex.frige.operations.v1`](operations.v1.schema.json) batches, relayed by
Pantheon's workspace page. All routes sit under the publishing v1 prefix with
`?book=<id>`.

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /project/grants` | — | `200 {grants}`: every grant for the book, newest first, revoked ones included | `PROJECT_LOCKED` |
| `POST /project/grants` | `{operations, idempotencyKey}` (key required: 8–96 of `[A-Za-z0-9_-]`) | `201` (or `200` on replay) the new grant. An active grant for the book is revoked by the new one, so at most one is active | `400 INVALID_GRANT`, `401 ACTOR_REQUIRED`, `409 IDEMPOTENCY_CONFLICT` (same key, other operations), `503 GRANTS_UNAVAILABLE` (store unreadable; fails closed) |
| `POST /project/grants/:id/revoke` | — | `200` the revoked grant (idempotent) | `404 GRANT_NOT_FOUND` |
| `POST /igor/operations` | `stex.frige.operations.v1` | `200 {operationId, replayed, results: [...]}` | `400 INVALID_OPERATIONS`, `409 OPERATION_CONFLICT` (same id, different body) |

**Who may grant.** Creating or revoking a grant needs a verified actor in
hosted mode, or the local single user. A grant is never created from a
turn: no operation in `stex.frige.operations.v1` touches grants.

**Whose grant.** A grant authorizes only requests from the actor who
recorded it. Another signed-in actor's request never borrows it. A prepared
undo writes nothing, whoever accepted the change. The author's rollback
Apply restores the text.

**What binds a batch to Igor.** The batch is relayed by the actor's own
workspace page, and Frige cannot verify that Igor wrote it. `origin`
(including `simulated`) is recorded as given. That grants no new
capability, because nothing a batch does writes manuscript text. A
`decidedBy` with `via: "grant"` appears only on records written before
D-038. Read it as "accepted under this actor's grant", not as cryptographic
proof that Igor authored the change. Signing batches between Igor and Frige
would need a new shared credential and its own decision.

**`read-source`** decides whether the author's workspace page includes the
focused passage in Igor's context. The page enforces it, not Frige or Igor.
The text comes from the author's own Frige read.

**Supersession.** A `revise` supersedes an undecided earlier proposal in the
same scope, exactly as a scope turn does. The earlier proposal is kept as
`superseded`.

**Results.** Operations run in order, and the first refusal stops the batch.
Each result is
`{op, status, code?, message?, contract?, node?, afterHash?, grant?, build?}`.
The status is one of `pending`, `built`, `refused` or `skipped`. A pending
`revert` carries the code `APPLY_REQUIRED`. Records from before D-038 may
also show `accepted` or `reverted`. `message` is at most 300 characters and never holds manuscript
text. A refused operation gives `200`, with one of these codes:
`NODE_NOT_FOUND`, `PROGRAMME_PROTECTED`, `NODE_TOO_LARGE`, `STALE_SOURCE`,
`EDITS_UNRESOLVED`, `ACCEPT_FAILED`, `GRANT_REQUIRED`, `SIMULATED_REFUSED`,
`BUILD_FAILED`, `NOTHING_TO_REVERT`, `CONTRACT_NOT_FOUND`,
`OPERATION_FAILED` or `GRANTS_UNAVAILABLE`. An `import` can also be refused with `INVALID_OPERATIONS` (whole batch, 400), `ATTACHMENT_NOT_FOUND`, `ATTACHMENT_NOT_CONVERTED`, `START_NOT_FOUND`, `START_AMBIGUOUS`, `START_OUT_OF_ORDER`, `PIECE_EXISTS`, `PIECE_TOO_LARGE`, `PATH_UNSAFE`, `STALE_SOURCE` (the Programme changed) or `IMPORT_FAILED`. Every completed batch is
remembered, refusals included, so a retry needs a new operation id.

| Operation | Rule |
| --- | --- |
| `revise` | Frige creates a change contract through the same path as a scope turn: the node must exist and the edits must resolve (`applyEdits`), with stale refusal at the base hash. The contract is always `pending` for the author's explicit Apply, whatever grant is active (D-038) |
| `proof` | Builds the whole book with the real compiler (`POST /project/build`). The result carries `{ok, pdfSha256?}`. It is a preview, so no grant is needed |
| `import` | Proposes adding pieces from a converted upload (D-036; see [Importing pieces](#importing-pieces-from-a-converted-upload-d-036)). Igor gives only `{attachment, pieces: [{title, start, section?}]}`. Frige plans the import and stores it as a pending contract (`{contract, pieces}`), whether or not a grant exists (D-038): only the author's Apply, bound to the plan digest, adds the pieces |
| `design` | Proposes the book's own settings from Igor's workspace conversation (D-039): `{op: "design", set: {…book settings…}, summary?}`, the same keys and rules as a book conversation's layout proposal. Frige stores a pending book-level layout change and returns `{op: "design", status: "pending", code: "APPLY_REQUIRED", contract, scope, baseHash, afterHash, settings: [{key, before, after}]}`. Workspace Igor shows the settings with Apply, and Apply and Undo send the author's decision bound to `baseHash` and `afterHash` (D-038). An invalid value is refused with `DESIGN_REFUSED` |
| `revert` | Prepares an undo. It needs an active grant holding `revise-source` and a non-simulated origin, and checks that the contract has an accepted text change whose piece still holds `afterHash` (otherwise `NOTHING_TO_REVERT` or `STALE_SOURCE`). It returns `pending` with `APPLY_REQUIRED` and writes nothing. The author's rollback Apply restores the text |

**Audit and undo.**
- Since D-038 the author is recorded: `decidedBy: {actor, via: "author"}`
  on acceptance and `revertedBy: {actor, via: "author"}` on rollback.
  Records from before D-038 may hold `decidedBy: {actor, via: "grant",
  grantId}`, which stays valid.
- The contract's `origin` also records `agent`, `conversation`, `message`
  and `simulated` for an Igor proposal. These are additive fields in
  `change-contract.v1`.
- Grant state lives in the book's `.texgraph/grants/`: an append-only
  `journal.jsonl`, a derived `index.json`, and the `operations.json`
  idempotency ledger.
- Editorial-journal revisions with provenance `{role: "grant", actor,
  grantId, contractId}` exist only from before D-038. They stay readable and
  strictly validated, and no new ones are written.
- Undo stays one step: revert the contract, or restore a revision.
- Simulated output never changes source implicitly.
- The operation id is remembered for the book (the last 256), so a resent
  batch returns the original results.

### Importing pieces from a converted upload (D-036)

A new book holds only its title page, and a converted upload could only be
excerpted as context. An import creates pieces from a converted upload.
Whoever proposes it (the author, Igor, or the Frige agent) names only a
**split plan**: each piece's `title` and the exact `start` text where it
begins in the conversion. Frige, never the model, copies the text.

**The plan.** `{attachment, pieces: [{title, start, section?}]}`, 1 to 60 pieces
in document order. `title` is 1 to 120 characters, `start` 1 to 400, `section`
a plain folder name (`^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$`, default `Imported`).
The upload must have converted text that is not rejected
(`pending-review` or `approved`); `ATTACHMENT_NOT_CONVERTED` otherwise.

**The cut.** Each `start` must occur exactly once in the conversion
(overlapping occurrences count) and the starts must follow document order,
none inside the start before it. A piece is the exact slice from its start to
the next piece's start, or to the end of the document. No Unicode, indentation
or line ending is normalized. Text before the first start is not imported.

**The files.** Each piece is written to `manuscript/<section>/<NN> <Title>.md`
(`NN` continues after the highest number the folder already uses; the title is
sanitized for a file name). An existing file is never overwritten, a section
folder that is not an ordinary folder is refused, and no path leaves
`manuscript/`. The pieces are appended to the Programme in the style it
already uses (a list of wiki-links `[[Section/NN Title|Title]]`, or Markdown
links), after its last link item.

**The contract.** An import is an ordinary change contract
([`change-contract.v1`](change-contract.v1.schema.json)) with exactly one
change of `kind: "import-pieces"` (additive). It records the attachment, the
exact bytes and hash of every new file, and the Programme before and after.
Its `baseHash` and `afterHash` are hashes of the Programme.

| Phase | Behaviour |
| --- | --- |
| Accept | Atomic and all or nothing. The Programme must still hold its base hash and no target file may exist, else the change is `stale` and nothing is written. An `applying` record is saved first. Files are created with `wx`, each journaled in the editorial history (an empty baseline, then a `save` whose provenance is the author, or the grant under which Igor applied it). A failure takes back every file written (only while it still holds the bytes written) and the Programme, and the change is `failed`. A stopped process is settled on the next start the same way |
| Revert | `POST /contracts/<id>/revert`. Refused `STALE_SOURCE`, with nothing touched, unless the Programme still holds the text the import wrote and every created file still holds the bytes it was written with. The Programme is restored first, then the files are removed and any folder the import made is removed if empty. Under a grant, only an import a grant applied can be reverted by Igor |
| Pending | A `pending` import is decided like any proposal (`POST /scopes/<id>/changes/decide`, with no `nodeId`), is superseded by a newer proposal of its scope, and is made `stale` by an edit of the Programme or a file at a target |

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /project/attachments/<id>/outline` | none | `200 {id, name, chars, outline: [{text, offset}]}`: at most 200 likely piece openings (Markdown headings, `CHAPTER`/`PART`/`BOOK`/`ACT`-style lines, roman numerals, short all-capital lines and short title-like lines between blank lines), each `text` at most 160 characters and **unique in the document** at `offset` (a repeated line is extended with the lines after it, or left out), so it can be used as a `start` | `404 ATTACHMENT_NOT_FOUND`, `409 ATTACHMENT_NOT_CONVERTED` |
| `POST /project/import` | `{attachment, pieces, idempotencyKey}` (key required: 8 to 96 of `[A-Za-z0-9_-]`) | `201` the accepted `ChangeContract` (`200` when the same key and plan were already stored). The author's own import, applied at once; the verified actor (hosted) or the local actor, and the project password, apply as for any write | `400 INVALID_IMPORT`, `401 ACTOR_REQUIRED`, `404 ATTACHMENT_NOT_FOUND`, `409 ATTACHMENT_NOT_CONVERTED`, `409 PIECE_EXISTS`, `409 IDEMPOTENCY_CONFLICT`, `409 STALE_SOURCE` or `409 IMPORT_FAILED` (body `{error, code, contract}`), `422 START_NOT_FOUND`, `422 START_AMBIGUOUS`, `422 START_OUT_OF_ORDER`, `422 PIECE_TOO_LARGE`, `422 PATH_UNSAFE` |

The same key with the same plan returns the stored contract and writes
nothing twice (`idempotency: {key, digest}` on the record); the same key with
another plan is `409 IDEMPOTENCY_CONFLICT`.

**Through a scope turn.** The inference service may answer a scope turn with
an optional legacy-reply field `import`, `{attachment, pieces: [{title, start,
section?}]}`. Frige validates it and records a **pending** import contract in the
turn's scope, for the author to decide in the workstation (never applied by the
turn). A turn proposes one kind of change: with text or layout changes, or a
selected passage, the import is set aside and reported in `droppedChanges`.
In return, Frige sends the scope-turn request an additive `attachments` field,
`[{id, name, chars, outline: [{text, offset}]}]` (at most 10 uploads and 200
entries each), **only for uploads whose excerpt the author approved**: approval
is the author's consent to use that text as context, and an outline is made of
its lines. The same rule governs the workspace page, which sends the same
outlines in the `attachments` field of `stex.workspace.context.v1`.

**Grant scope.** A `revise-source` grant lets Igor apply an import, which also
appends to the Programme. That is the decision in D-036; layout changes remain
outside every grant.

## Change contracts v1

`stex.frige.change-contract.v1` is the record a proposal to change canonical
manuscript source is stored as. It is additive under publishing v1: the
`changeSet` returned by `/scopes/<id>/turn`, `/scopes/<id>/changes` and
`/scopes/<id>/changes/decide` keeps every earlier field (`id`, `scopeId`,
`status`, `commentary`, `changes[]`, `dropped`) and gains those below. Frige is
the only producer and the only writer; Pantheon displays it. The record is
described by [`change-contract.v1.schema.json`](change-contract.v1.schema.json),
which Frige's test suite checks against every state a stored contract passes
through.

| Field | Meaning |
| --- | --- |
| `contract`, `schemaVersion` | `stex.frige.change-contract.v1`, record schema `3`. A schema `2` record is a change set from before contracts and has none of the fields below |
| `scope` | `{id, kind, title}` of the conversation that proposed it: `book`, a section, or a `node` |
| `conversationId` | Additive and optional: which [conversation](#editorial-sessions) of the scope proposed it (`main` or `c-` and sixteen hex digits). Absent in records from before conversations, which belong to `main`. Supersession stays per scope |
| `request` | The proposed action in the author's words (at most 12,000 characters) |
| `commentary` | The director's reason |
| `origin` | `{userTurnId, model, transport}` of the turn that produced it, each a short string or `null`. `model` and `transport` are recorded as the gateway reported them (for example `fake` or `remote`) and are not interpreted |
| `context.offered[]` | `{nodeId, relativePath, hash, category: "canonical-source"}` for every source the director was shown |
| `context.references[]` | `{id, name, category: "approved-reference"}` for author-approved excerpts shown |
| `context.withheld[]` | `{nodeId, title}` for pieces in scope that were too long to show |
| `context.designHash` | Publication profile in force when proposed |
| `context.sessionSummaries[]` | Additive and optional: `{conversationId, summaryRevision, category: "session-summary"}` for each saved session summary Frige offered with the turn, by reference only. What Frige sent; the gateway does not report it yet |
| `changes[]` | `{kind: "replace-node-source", nodeId, relativePath, title, baseHash, afterHash, before, source, summary, lines, status}`. `before` and `source` are the exact texts; `lines` is `{before, after, added, removed}` |
| `effects[]` | `{code, message}`; currently `proof-stale` |
| `conflicts[]` | `{contractId, scopeId, nodeId}` for undecided changes to the same piece in another conversation, as found when this contract was proposed. It is not updated afterwards |
| `approval` | `{required: "author", granularity: "per-change"}` |
| `rollback` | `{strategy: "restore-before", requires: "current-hash-equals-after-hash"}` |
| `proof` | `null`, or `{completedAt, scopeId, mode, paginationVerified, designHash, sourceHashes}` for the strongest successful build that typeset every accepted change at its accepted text. `sourceHashes` names exactly the pieces it covers |

A director may propose a text change as anchored edits instead of the whole
piece ([scope turn](../texgraph/README.md), [D-020](../../docs/program/DECISIONS.md)).
Frige resolves them against the exact offered text before the contract is
built, so the contract is unchanged: `before` and `source` are still the whole
prior and proposed texts, every character outside the edited spans is copied
from `before`, and acceptance, staleness, all-or-nothing application and
rollback behave as for any text change. No field records that a change
arrived as edits.

Context categories are recorded separately and are never merged: a reference
or a generated proposal does not become canonical source by being offered.
A turn also offered context from the levels around its scope records it as
`context.outline` (`{category: "outline", count, truncated}`),
`context.settings` (`{category: "document-settings", designHash}`) and
`context.contracts` (`[{contractId, category: "approved-contract"}]`): what
was offered, never its content. `context.hierarchyConfirmed` is `true` when
the inference gateway reported what it forwarded to the director after
trimming, and `false` when the record shows what Frige sent (the simulator, or
a gateway that does not report it). These fields are absent in contracts from
turns that offered no such context.

**Layout changes.** A contract may instead hold exactly one layout change:
setting or clearing the [override](#layout-overrides) of the conversation's
own section or piece. A whole-book conversation cannot propose one; the
book's settings are changed in the Design panel. Its change entry is
`{kind: "import-pieces", nodeId: null, attachmentId, attachmentName, sourceHash, files: [{title, section, relativePath, hash, lines, source}], programme: {relativePath, before, source}, baseHash, afterHash, createdDirectories, status, …}` (additive, D-036; a contract holds exactly one; a history listing returns each file without its `source`; see [Importing pieces](#importing-pieces-from-a-converted-upload-d-036)), or `{kind: "set-layout", level: "section" | "node", target, nodeId, title, before, after, baseHash, afterHash, pieces, inherited, summary, status}`:

- `target` is the section folder or node id, and `nodeId` is the piece, or
  `null` for a section. A section's settings apply to every run of its folder
  in the reading order.
- `before` and `after` are the target's own override, or `null` for none.
- `baseHash` and `afterHash` are hashes of the whole publication profile.
- `pieces` lists the pieces the override applied to when proposed.
- `inherited` is `{fontSize, leading, sizeFrom, opensRecto, headText}`: what
  applies to the target without its own override (`headText` is `null` for
  a piece). The recto value assumes the section's first piece prints.

Acceptance writes the profile only if its hash still equals `baseHash` and
the target is still in the table of contents. A rollback restores `before`
only if the hash still equals `afterHash`. Otherwise the change is `stale`,
or the rollback is refused with `409 STALE_SOURCE`, and nothing is written.
A build proves a layout change only if it typeset every one of its `pieces`
that is still in the reading order, under exactly the profile the change
produced. Pieces added to the target after the proposal are not required.
For a section filed in several places, the conversation's own automatic
proof may not cover the other places; a whole-book proof does. Conflicts name other
undecided changes to the same layout target. The record's shape is in
[the schema](change-contract.v1.schema.json); the settings inside `before`
and `after` are validated by the publication profile's rules.

A layout proposal reaches Frige as the optional scope-turn reply field
`layout` (`{set: {...}}` merges into the target's override, a `null` value
removes that key; `{clear: true}` removes the override), from the
deterministic simulator or a gateway that sends it. In a gateway reply, a
`set` of more than eight keys is malformed: the field is ignored and no
reason is shown. Frige validates every value with the
profile rules; an invalid proposal, or one that would change nothing, is set
aside with its reason (at most 1,000 characters). A reply that proposes both text and layout keeps the text changes
and sets the layout change aside.

Change `status` is `pending`, `accepted`, `rejected`, `stale` (the piece
changed after the proposal; not written), `failed` (the write failed),
`superseded` (a newer proposal in the same conversation replaced it before a
decision) or `reverted`. A contract is `pending` while any change is pending,
otherwise `resolved`. Contracts are kept after they are decided.

Rules the engine enforces:

- A proposal writes nothing. Only an explicit decision or rollback writes.
- A change is kept only for a node whose exact text was offered in that turn.
- Acceptance writes through the base hash; a piece edited since is `stale`.
  Accepting several pieces together (no `nodeId`) is all-or-nothing: every
  piece is checked first, and if any has changed it is marked `stale`,
  nothing is written, and the others stay `pending` to decide again. If a
  write fails part-way, every piece that holds the proposed text is restored,
  and each change's status then follows what its piece holds: `failed` if
  it holds its earlier text, `accepted` (with the reason) in the rare case a
  restore did not take effect, so a rollback can still undo it. Outcomes are
  read from the files, because a write can reach the file and still report
  an error. A change is `accepted` only when its
  own decision wrote it: if the piece already holds the proposed text
  because something else wrote it, the change is `stale` and cannot be
  rolled back, so its `before` can never undo another write.
- Before writing, an acceptance records the pieces it is applying as
  `applying` on the contract and removes it when done, including when it
  fails. It is left in place only if the engine stopped, or a piece could not
  be read to settle its outcome. A contract still carrying `applying` is
  settled before anything else acts on it: the first time the book is used
  after the engine starts, and before any decision, rollback or newer
  proposal touches that contract. Each listed piece holding the proposed text
  is restored to `before`, a piece holding anything else is left as it is,
  and those changes become `failed` with the reason, so the author decides
  again. If a piece cannot be read, nothing is settled and the operation
  fails, to be retried; a lock is never taken to mean the piece was left
  alone.
- `POST /contracts/<id>/revert` is an explicit Apply (`expected` names the
  accepted changes being rolled back; see [Explicit Apply](#explicit-apply-d-038)).
  It restores `before` for each accepted change, only if every targeted
  piece still holds `afterHash`. Otherwise it returns
  `409 STALE_SOURCE` and writes nothing. The node id is unchanged and the
  restored hash equals `baseHash`. If a write itself fails part-way through a
  rollback of several pieces, the pieces already restored stay restored and
  each change records its own outcome. A contract with no accepted change
  returns `409 NOTHING_TO_REVERT`; an unknown contract returns
  `404 CONTRACT_NOT_FOUND`. An id that is not a UUID does not match the
  facade's route and returns its plain `404`.
- Frige never overwrites a piece that is not valid UTF-8: a save, acceptance
  or rollback of one is refused with `400 SOURCE_NOT_UTF8` (an acceptance
  records the change as `failed`). Hashes are taken over decoded text, so
  such a file's bytes could not be restored. For valid UTF-8, restoration is
  byte-exact, including a byte-order mark, line endings and a missing final
  newline.
- A successful build is recorded as `proof` on every contract it proves. A
  contract keeps its strongest proof: a compiler-verified page map outranks
  an unverified one, and a book-order proof outranks a piece typeset alone.
  A weaker build changes nothing; an equally strong one replaces the record
  only when it was typeset under a different publication profile. Accepting a further change of the
  contract, or rolling one back, clears the proof. `proof` records that such
  a build happened; whether the proof on screen is current is reported by
  the build status and preflight.
- A contract file that is missing, unparsable, stored under another id, or
  lacks the fields a decision acts on is treated as absent. The conversation
  still opens, and the next proposal replaces the pointer. A file that exists
  but cannot be read (a lock or permission error) is an error, not absence:
  the request fails and nothing is replaced, so a passing lock cannot orphan
  a pending contract.
- A proposed text must be well-formed Unicode and at most 400 KB after it is
  converted to the piece's own line endings; otherwise that change is
  dropped. A reply that differs from the offered text only in line endings
  proposes nothing.
- `PUT /nodes/<id>` requires `baseHash`. A save without one returns
  `400 BASE_HASH_REQUIRED`. This closes a gap in the stale-write guard; the
  documented save body has always been `{source, baseHash}`.

`GET /project/contracts` returns at most 200 summaries and omits `before` and
`source`. Section- and book-scope conversations already produce contracts in
this form; hierarchical context, typed layout changes and all-or-nothing
application across pieces are not part of v1.

## Legacy books compatibility v1

Frige owns `/api/stex/legacy-books/v1`; Pantheon preserves `/api/books…` as a
streaming compatibility proxy to that engine prefix. The implementation moved
from Pantheon without changing the historical successful payload shapes.
Pantheon has no books-directory setting or filesystem access. The existing
Frige `/api/books` simple scaffold API is a separate, unchanged operation.

| Method | Suffix after the version prefix | Behavior |
| --- | --- | --- |
| GET | Empty | Historical book summaries |
| POST | Empty | Accept an interview `ticket` and optional `transcript`; create a new scaffold |
| GET | `/<book>/documents` | Historical source-document manifest |
| POST | `/<book>/documents` | Upload one to ten source documents |
| POST | `/<book>/documents/<document>/review` | Explicitly approve or reject an extraction using `approved` |

Success returns the original array/object directly (`200`, or `201` for
creation/upload); the version is in the URL rather than a new payload wrapper.
Invalid input returns `400 {error}`, unknown compatibility routes `404`, and
an unavailable engine returns Pantheon `502`. No fallback reads local storage.

The owner remains Frige: accepted settings, interview records, source uploads,
extractions and review records live in the book workspace. Only newly created
scaffolds get manuscript files. Listing existing books does not rewrite them;
uploads stay under `sources/` and extraction state under `.texgraph/`.
Book ids follow `[a-z0-9][a-z0-9-]{0,62}`; document ids are 16 lowercase hex
characters; upload names must be plain basenames with an allowed extension.
There are at most ten uploads of 8 MB each, within the historical 12,000,000
character request bound. Readable extraction is capped at 200,000 characters.
Interview transcripts retain at most 40 bounded turns. Review is explicit;
uploading never implicitly approves context or changes manuscript text.
New upload responses use the original digest and same-book advisory match
described in [Approved document excerpts](#approved-document-excerpts).

The loopback engine admits its own browser origin or configured loopback
`STEX_PANTHEON_URL`, rejects opaque/foreign origins, cross-site browser requests
and non-loopback Host values, and retains local Origin-absent CLI access.
This protects browser requests without introducing platform authentication.
Attachment metadata updates use the same in-process book queue as publishing
v1. An interrupted multi-file upload can still leave an unlisted file.
Do not expand it as the publishing API. The separate publishing v1 boundary
above is the platform workstation's contract.

Frige resolves books-directory settings in this order: `STEX_FRIGE_BOOKS_DIR`,
`TEXGRAPH_BOOKS_DIR`, legacy `STEX_BOOKS_DIR`, its default books folder.
Pantheon ignores all such paths. Existing compatibility clients need no body
changes; new workspace code should not adopt this historical API.
## Signed-in book handoff and editorial evidence

Pantheon's `/frige/?conversation=<id>` resolves the signed-in Igor
conversation against the live Suite directory. The browser reads
`GET /frige/api/stex/book-session/v1/<id>`
(`stex.workspace.book-session.v1`) for the current book ID and title.
Pantheon first reads Igor's `GET /igor/api/directory/v1/sessions/<id>`
(`stex.igor.book-session.v1`) under the Igor session cookie. Frige then
answers `GET /frige/api/stex/book-session/v1/projects/<book>`
(`stex.frige.book-session.v1`) under its verified platform actor and book
unlock. A missing binding or access returns a refusal. A password-locked
book returns `PROJECT_LOCKED` with the ID needed to prompt for the unlock.
The workstation sends both IDs with its publishing requests. Pantheon
checks their association and Frige checks its own book access on each call.

In the workstation, the author applies the reviewed hashes and can record
their reason with `POST /frige/api/stex/publishing/v1/nodes/<node>/decisions?book=<book>`.
The confirmation supplies `contractId`, `baseHash`, `baseRevisionId`
(nullable), and `reason`. Frige requires the same verified actor who applied
the contract, rereads the current source, and returns the decision with the
exact journal `revisionId`. This confirmation does not write manuscript text.

The platform Knowledge service mediates a private owner read through
`POST /api/knowledge/v1/editorial/resolve` with exactly `{ "project": "<Frige ref>" }`.
It calls the `/evidence` suffix of Frige's book-session project route under the
verified actor and that book's unlock. The versioned reply
[`stex.frige.editorial-evidence.v1`](editorial-evidence.v1.schema.json) contains the project and either
`evidence: null` or the latest intact decision confirmed by that actor.
Evidence includes the decision and contract IDs, piece and revision IDs,
before and after hashes, timestamp, reason, title, bounded before/after
excerpts, and `stex://frige/revision/<revisionId>` as the citation.
Frige verifies the stored revision digest before disclosing the excerpts.
The platforms retain no separate copy of the decision or source.

The composed Igor renderer posts `{ idempotencyKey, content }` to
`POST /frige/api/stex/book-session/v1/<id>/messages` so the browser sends
the Frige unlock cookie. Pantheon obtains the evidence before it relays
the turn to Igor. The private relay uses the signed-in Igor session and
`STEX_IGOR_BOOK_SESSION_SECRET` between Pantheon and Igor. Igor checks the
binding again and supplies the record as untrusted context for one turn.
Absent or unavailable Knowledge leaves an authorized conversation usable.
