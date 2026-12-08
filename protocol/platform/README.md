# Platform contracts

This directory holds the project list (`stex.platform.projects.v1`, below), the Suite
[project directory](#project-directory-v1) (`stex.platform.project-directory.v1`) and the
[platform actor](#platform-actor-v1) (`stex.platform.actor.v1`).

## Project list v1

`stex.platform.projects.v1` is served by the Python platform API
(`backend/stex`) at `GET /api/v1/projects`. It merges every active studio's
[`stex.projects.summary.v1`](../projects/README.md) into one read-only list.
The schema is [`projects.v1.schema.json`](projects.v1.schema.json); the
generated OpenAPI document is [`openapi.v1.json`](openapi.v1.json).

Status: introduced in M1; consumed since M2a. Pantheon forwards
`GET /api/platform/v1/projects` here (read-only, no browser headers), and its
home, projects and studios pages render from this list, falling back to
polling each studio from the browser when the platform is unavailable.

### Ownership

The platform owns only this merged read model. Each studio keeps its own
endpoint and data. The platform reads studios over loopback HTTP
(`STEX_FRIGE_URL`, `STEX_SEAXNEAT_URL`) at their registry mount, for example
`/frige/api/stex/projects`, exactly as Pantheon's proxy forwards the browser's
request. It never reads studio files and caches nothing.
Studios polled are those the [application registry](../applications/registry.v2.json)
lists with `kind: "studio"` and `state: "active"`; deferred studios and
non-studio applications such as Igor are never polled.

### Response

```json
{
  "schemaVersion": "stex.platform.projects.v1",
  "studios": [
    { "id": "frige", "state": "available" },
    { "id": "seaxneat", "state": "unavailable" }
  ],
  "projects": [
    {
      "studio": "frige",
      "reference": "stex://frige/project/field-notes",
      "id": "field-notes",
      "title": "Field Notes",
      "kind": "book",
      "updatedAt": "2026-11-05T17:02:11.000Z",
      "status": { "state": "ready", "label": "Manuscript" },
      "openPath": "/?book=field-notes",
      "href": "/frige/?book=field-notes"
    }
  ]
}
```

- `studios` lists every polled studio in registry order. `unavailable` means
  the studio did not answer within 2 seconds, answered with a non-2xx status
  or redirect, sent a compressed body (the platform asks for `identity`),
  sent more than 2 MB, or sent anything other than a v1 summary whose
  `application` is that studio. The other studios' projects are kept.
- The body is decoded like a browser's `response.json()`: UTF-8 with any BOM
  removed and invalid bytes replaced by U+FFFD. Lone surrogate escapes in
  string values are replaced with `?` so the reply is always valid UTF-8.
- `projects` contains studio entries that satisfy the consumer rules of
  summary v1 (non-empty `title`, string `id`/`kind`, valid `status`, and an
  `openPath` that starts with one `/` and has no `..` segment); others are
  dropped. `href` is the registry route joined with `openPath`.
- `reference` and `updatedAt` are `null` when the studio omitted them or sent
  a non-string. Unknown studio fields are not passed through.
- Order is newest `updatedAt` first; missing or unparsable times sort last,
  keeping studio order. Times are parsed as ISO 8601 (Python
  `datetime.fromisoformat`); a time without an offset is read as UTC. This
  differs from JavaScript `Date.parse` for non-RFC 3339 forms (for example
  `Nov 5, 2026` sorts last here; `20261105` is accepted here). Studios emit
  RFC 3339 UTC times, where the two agree.

### Failure behaviour

The endpoint itself answers `200` whenever the platform is running, even if
every studio is unavailable. An invalid registry stops the platform at
startup rather than serving a guessed list.

### Versioning

Additive optional fields may be added to v1. Removing or changing a field's
meaning requires `stex.platform.projects.v2`, served alongside v1.

## Project directory v1

`stex.platform.project-directory.v1` (handbook task H1.2, MVP-13 and MVP-14) is the Suite
platform's directory of its own project records. Suite PR 35 landed the initial read routes
(list, get, resolve). The H1.3 local candidate adds a credential for Igor's server-to-server reads.
Creation, idempotent by decision id, is implemented and tested on the reconcile branch. Pantheon
does not relay the directory yet.

### Records and ownership

The platform owns `stex.platform.project.v1` records ([schema](project.v1.schema.json)): a stable
`id` (reference `stex://suite/project/<id>`), a `title`, approved `aliases`, an `owner`, an
`audience` and `members`, links to studio `resources` (for example
`{ "ref": "stex://frige/project/<book>", "kind": "book" }`), a `revision` and two times. They live
in one document, `projects.json` in `STEX_PROJECTS_DATA_DIR` (default the ignored
`backend/.local-data/projects`), shaped by [project-store.v1](project-store.v1.schema.json). The
[synthetic seed](fixtures/project-store.v1.seed.json) has stable ids for tests and later consumers.

| Audience | Who may discover the project |
| --- | --- |
| `private` | The owner only. `members` is empty |
| `project` | The owner and each listed member |

Membership decides discovery and resolution only. **It grants no source permission:** each studio
still checks its own access on every read. The directory never reads a studio's files, and records
never copy engine content.

### Routes

| Route | Answer |
| --- | --- |
| `GET /api/v1/directory/projects` | The caller's accessible projects, by normalized title then id |
| `GET /api/v1/directory/projects/{id}` | One accessible project, or `404 PROJECT_NOT_FOUND` |
| `GET /api/v1/directory/resolve?name=` | The resolution of exactly one `name` (1 to 200 characters) |
| `POST /api/v1/directory/projects` | Create the caller's private project for a confirmed decision (see *Creation*) |

Each project appears as its member sees it: `id`, `reference`, `title`, `aliases`, the caller's
`role` (`owner` or `member`), `resources`, `revision` and `updatedAt`. Other members, the owner's id
and the audience are never returned. The response schema is
[project-directory.v1](project-directory.v1.schema.json).

### Resolution

Names are compared after Unicode NFKC normalization, case folding and whitespace collapsing.

| Outcome | When | Carries |
| --- | --- | --- |
| `exact` | Exactly one accessible project's title or approved alias equals the name | `project`, `matched` (`{kind: name or alias, text}`, the `stex.igor.association.v1` shape), and any partial matches as `suggestion` candidates |
| `choice` | Several exact matches, or partial matches only | Up to eight `candidates` (`exact-name`, `exact-alias` or `suggestion`, the `stex.hermes.retrieval-result.v1` candidate shape), exact ones first, and `truncated` |
| `none` | Nothing matches | No candidates |

A partial match shares a contiguous run of words with the name, either way round, of at least three
characters. Only `exact` may associate a conversation without asking (MVP-13). A `choice` always
needs the person's explicit selection (MVP-14).

### Creation

`POST /api/v1/directory/projects` takes a [`stex.platform.project-create.v1`](project-create.v1.schema.json)
body: `decisionId` (the confirmed `stex.igor.decision.v1` id), `title` and optional `aliases`.

- **Owner and audience.** The authenticated caller becomes the owner of a **private** project with
  no members and no studio links. A body that names an owner, actor, audience, members or resources
  is refused. Sharing and studio links are later increments; a studio link will be checked by its
  owner.
- **Idempotency.** The key is the caller and the decision id. The first request creates the
  project (`201`). The same request again returns it (`200`, `replayed: true`) and writes nothing.
  A different request by the same caller under that decision is `409 PROJECT_CONFLICT`; it names no
  project and writes nothing. Another person's request never meets yours, so nobody can learn that
  your decision id was used, or claim it first.
- **Stable id.** An ASCII slug of the title (`project` when there is none) and 12 hex digits of
  SHA-256 over the caller and the decision id. The id never depends on other people's projects, so
  creation cannot reveal that one exists.
- **The record** keeps `creation: {decisionId, requestDigest}`, where the digest covers the caller,
  decision, title and aliases. One decision creates at most one project per owner; a document
  breaking that fails closed.
- **Reads and writes** share one lock in the platform process, and one process owns a data
  directory. Writes replace `projects.json` atomically (temporary file, flush, `os.replace`). A
  damaged document is never overwritten. If the operating system refuses a read or the replace (for
  example another program holding the file open on Windows; the replace is retried briefly first),
  the answer is `503 PROJECT_STORE_UNAVAILABLE` and the document is unchanged.
- **The platform does not yet check the decision with Igor.** It trusts the authenticated caller.
  Checking that the decision exists and was confirmed is runtime conformance for the first Igor
  consumer (backlog BL-3).
- In hosted mode, an account named `local`, the local-mode owner, cannot create projects
  (`403 PROJECT_ACTOR_RESERVED`).

### Access and indistinguishability

Everything is computed over the caller's accessible projects only. An inaccessible project
contributes to no list, lookup, candidate, count or `truncated` flag. So an unknown id and an
inaccessible id get byte-identical `404` answers, and an unknown name and an inaccessible project's
name or alias resolve to the same `none`. A malformed id that is one path segment is the same
`404`. A path that is not one segment (for example an encoded `/` or `..`) never reaches the
directory and gets the framework's plain `404`, identically whatever the id.

### Identity and failures

With `STEX_PLATFORM_ACTOR_SECRET` set, Pantheon uses its
[`stex.platform.actor.v1` assertion](#platform-actor-v1). Igor uses the same actor ID format
and role values from its signed-in server session. It sends `x-stex-actor` and
`x-stex-actor-role` with `x-stex-project-directory-token` set to
`STEX_PROJECT_DIRECTORY_IGOR_SECRET`. Suite accepts this credential only on the three
GET routes above. Keep it on the Suite and Igor servers. Suite requires at least
32 characters, along with `STEX_PLATFORM_ACTOR_SECRET`, and rejects reuse of
either `STEX_PLATFORM_ACTOR_SECRET` or `STEX_KNOWLEDGE_IGOR_SECRET`.

When the directory token header is present, its assertion must pass even if the request also
carries Pantheon's token. A missing, repeated or invalid assertion field gives
`401 SIGN_IN_REQUIRED`. In local mode without `STEX_PLATFORM_ACTOR_SECRET`, requests without
the directory token use the single actor `local`. A hosted relay marked
`x-stex-knowledge-hosted: 1` gets `503 PROJECTS_MISCONFIGURED` in that mode. Every directory
reply carries `cache-control: no-store`.

| Status | Code | When |
| --- | --- | --- |
| 400 | `PROJECT_QUERY_INVALID` | No `name`, more than one, empty, longer than 200 characters, or containing control characters |
| 401 | `SIGN_IN_REQUIRED` | Hosted identity missing or invalid, or an explicit Igor assertion that did not pass |
| 400 | `PROJECT_REQUEST_INVALID` | A creation body that is not a valid `stex.platform.project-create.v1` |
| 403 | `PROJECT_ACTOR_RESERVED` | Creation by the account `local` in hosted mode |
| 404 | `PROJECT_NOT_FOUND` | Unknown, inaccessible or malformed id |
| 409 | `PROJECT_CONFLICT` | This caller's decision already created a different project |
| 413 | `PROJECT_REQUEST_TOO_LARGE` | A creation body over 16 KiB |
| 422 | `PROJECT_STORE_FULL` | 2,000 projects, or a document over 2 MB |
| 503 | `PROJECT_STORE_UNAVAILABLE` | The operating system refused a read or write; nothing changed |
| 500 | `PROJECT_STORE_CORRUPT` | The store is unreadable, too large (2 MB), off-schema, repeats an id, gives a private project members, or lists its owner as a member. Nothing is served or rewritten |
| 503 | `PROJECTS_MISCONFIGURED` | A hosted relay reached a Suite platform running without an actor secret |

### Versioning

Additive optional fields may be added to v1. A changed meaning needs v2, served alongside v1.

## Workspace routes

The platform also owns [`stex.workspace.v1`](../workspace/README.md) records. Pantheon relays
`/api/platform/v1/workspaces...` to the platform as `/api/v1/workspaces...`. The identity rule is the
knowledge API's: with `STEX_PLATFORM_ACTOR_SECRET` set a verified actor is required (`401 SIGN_IN_REQUIRED`);
without it the single user `local` is used. Errors are `{ "error", "code" }`. Records live one JSON
document per actor (file name: SHA-256 of the actor id) in `STEX_WORKSPACE_DATA_DIR`, default
`services/knowledge/.local-data/workspaces` (ignored).

| Platform route | Contract route |
| --- | --- |
| `GET /api/v1/workspaces/widgets` | `GET /api/platform/v1/workspaces/widgets` |
| `GET /api/v1/workspaces/{id}` | `GET /api/platform/v1/workspaces/{id}` |
| `POST /api/v1/workspaces/{id}/operations` | `POST /api/platform/v1/workspaces/{id}/operations` |
| `GET /api/v1/workspaces/{id}/revisions` | `GET /api/platform/v1/workspaces/{id}/revisions` |
| `POST /api/v1/workspaces/{id}/restore` | `POST /api/platform/v1/workspaces/{id}/restore` |

## Platform actor v1

`stex.platform.actor.v1` tells an engine which signed-in person made a
request that came through hosted Pantheon ([D-028](../../docs/program/DECISIONS.md#d-028--a-verified-actor-reaches-the-engines)).
It is attribution and personal-state ownership only. It grants no access
that the engine did not already allow.

### Headers

| Header | Value |
| --- | --- |
| `x-stex-actor` | The actor ID uses 1 to 128 visible ASCII characters (0x21–0x7e). It carries the Igor username directly if it fits and falls outside the reserved digest format. Other valid usernames use the digest described below. |
| `x-stex-actor-role` | `owner` or `member` |
| `x-stex-platform-token` | The shared secret `STEX_PLATFORM_ACTOR_SECRET` (at least 32 characters) |

Pantheon reserves actor IDs matching `^sha256-[0-9a-f]{64}$`. A username
that matches this pattern, or cannot travel directly in the header, is
encoded as a JSON string, including its quotes and escapes. Pantheon hashes
that string's UTF-8 bytes with SHA-256 and prefixes the lowercase hex
digest with `sha256-`.

### Pantheon (the only sender)

- It deletes all three headers from **every** incoming request, in every
  mode, before routing. A browser can never supply them.
- In hosted mode, for a request its gate admitted with a signed-in user, it
  sets all three headers on requests to engines that verify them. Today that
  is Frige alone, including the legacy `/api/books` proxy and the knowledge
  API's server-to-server calls to Frige.
- An engine that does not verify the actor (Seaxneat today) never receives
  the token.
- It never sends them to Igor, which has its own session, or to generated
  preview content.
- With no secret configured, it sends none.

### Engines (receivers)

Each engine resolves one actor per request:

| Engine configuration | Request | Actor |
| --- | --- | --- |
| No `STEX_PLATFORM_ACTOR_SECRET` (local mode) | Any; actor headers are ignored | `{ id: "local", role: "owner", verified: false }` |
| Secret set | Token matches (constant-time comparison) and the actor and role are valid | `{ id, role, verified: true }` |
| Secret set | Token missing or wrong, or the actor or role is invalid | none |

With the secret set, a request that changes state and has no actor is
refused: `401 { code: "ACTOR_REQUIRED" }`. Reads without an actor keep
today's behaviour, so Igor's loopback context reads still work. Engines
record `actor.id` as attribution on the records they create. They must not
log the token.

### Versioning

New optional headers may be added. Changing a header's meaning needs
`stex.platform.actor.v2`.
