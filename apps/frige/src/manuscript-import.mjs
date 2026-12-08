/**
 * Manuscript import { createHash as createHashForImport } from 'node:crypto';
import rules (D-036): pure functions that turn a converted upload
 * and a split plan into new manuscript pieces. No input or output happens here.
 *
 * Owner: Frige (`apps/frige`). `ProjectStore` performs every read and write; this
 * module only decides what the pieces, their files and the Programme text are,
 * so the rules can be tested without a book on disk.
 *
 * Security and integrity boundary: the plan names where each piece starts as
 * exact text; Frige, never the caller, copies the bytes. A span is the exact
 * slice of the conversion from one start to the next (or the end), with no
 * normalization of Unicode, indentation or line endings. Every refusal carries
 * a stable `code`, and a refused plan writes nothing.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';

/** The `kind` of a change that creates pieces from a converted attachment. */
export const IMPORT_CHANGE = 'import-pieces';

/** Most pieces one import may create. */
export const MAX_IMPORT_PIECES = 60;
/** Longest title, and longest start text, in UTF-16 code units (match `operations.v1`). */
export const MAX_TITLE = 120;
export const MAX_START = 400;
/** Longest piece, in UTF-16 code units; matches the editor's save limit. */
export const MAX_PIECE = 400_000;
/** Most outline entries returned for one attachment, and their longest text. */
export const MAX_OUTLINE = 200;
export const MAX_OUTLINE_TEXT = 160;
/** Candidate lines examined per outline, so a very long document stays cheap. */
const MAX_CANDIDATES = 600;

const SECTION = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
/** The folder a piece goes to when its plan names no section. */
export const DEFAULT_SECTION = 'Imported';

/**
 * Builds a refusal the HTTP layer classifies by `code`.
 *
 * @param {string} code  Stable code (for example `START_NOT_FOUND`).
 * @param {string} message  Safe to show to the author.
 * @returns {Error & { code: string }}
 */
export const importError = (code, message) => Object.assign(new Error(message), { code });

// ---------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------

const WORD_NUMBERS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|final';
const DIVISION = new RegExp(`^\\s*(?:chapter|part|book|act|scene|canto|section|volume)\\s+(?:\\d{1,4}|[ivxlcdm]{1,8}|${WORD_NUMBERS})\\b[^\\n]{0,100}$`, 'i');
const FRONT = /^\s*(?:prologue|epilogue|preface|foreword|introduction|afterword|appendix|dedication|acknowledg(?:e)?ments|contents|interlude)\b[.:]?\s*$/i;
const HEADING = /^\s{0,3}#{1,6}\s+\S/;
const ROMAN = /^\s*[IVXLCDM]{1,8}\.?\s*$/;

/**
 * Whether a line, with its neighbours' blankness, looks like a piece opening.
 *
 * @param {string} line  The line without its line break.
 * @param {boolean} blankBefore  The previous line is empty or absent.
 * @param {boolean} blankAfter  The next line is empty or absent.
 * @returns {boolean}
 */
function looksLikeOpening(line, blankBefore, blankAfter) {
  if (HEADING.test(line) || DIVISION.test(line) || FRONT.test(line)) return true;
  if (!blankBefore) return false;
  if (ROMAN.test(line)) return true;
  const body = line.trim();
  if (body.length < 3 || body.length > 60) return false;
  // Short all-capital line (at least three capitals, no lowercase).
  if (!/[a-z]/.test(body) && (body.match(/[A-Z]/g) || []).length >= 3) return true;
  // Short title-like line standing alone between blank lines.
  return blankAfter && /^[A-Z0-9“"‘']/.test(body) && !/[.,;:]$/.test(body) && body.split(/\s+/).length <= 8 && /[A-Za-z]/.test(body);
}

/**
 * Cuts text to at most `max` UTF-16 units without leaving half a surrogate pair.
 *
 * @param {string} value
 * @param {number} max
 * @returns {string}
 */
function clipUnits(value, max) {
  let out = value.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  if (out.length === max && last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out;
}

/**
 * Likely piece openings of a converted document, in order. Each entry's `text`
 * occurs exactly once in `document` at `offset`, so it can be used as a plan's
 * `start`: a line that repeats (a table of contents entry, or "Chapter 1" inside
 * "Chapter 10") is extended with the lines that follow it until it is unique,
 * and dropped if no extension within the limit is unique.
 *
 * @param {string} document  The exact conversion text.
 * @returns {Array<{ text: string, offset: number }>}  At most {@link MAX_OUTLINE} entries of at most {@link MAX_OUTLINE_TEXT} units.
 */
export function outlineOf(document) {
  /** @type {Array<{ line: string, offset: number, eol: number, blankBefore: boolean, blankAfter: boolean }>} */
  const lines = [];
  const matcher = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  for (let match = matcher.exec(document); match && match.index <= document.length; match = matcher.exec(document)) {
    const [whole, line] = match;
    if (match.index === document.length && !whole) break;
    lines.push({ line, offset: match.index, eol: match.index + whole.length, blankBefore: true, blankAfter: true });
    if (!whole) break;
  }
  lines.forEach((entry, index) => {
    entry.blankBefore = index === 0 || !lines[index - 1].line.trim();
    entry.blankAfter = index === lines.length - 1 || !lines[index + 1].line.trim();
  });
  const outline = [];
  let examined = 0;
  for (const [index, entry] of lines.entries()) {
    if (!entry.line.trim() || !looksLikeOpening(entry.line, entry.blankBefore, entry.blankAfter)) continue;
    if (++examined > MAX_CANDIDATES) break;
    const trimmed = entry.line.trimEnd();
    let end = entry.offset + trimmed.length;
    let text = clipUnits(document.slice(entry.offset, end), MAX_OUTLINE_TEXT);
    // Extend with the following lines until the text occurs once, as far as the limit allows.
    let next = index;
    while (text && (document.indexOf(text) !== entry.offset || document.indexOf(text, entry.offset + 1) !== -1) && text.length < MAX_OUTLINE_TEXT && next + 1 < lines.length) {
      next += 1;
      end = lines[next].offset + lines[next].line.length;
      text = clipUnits(document.slice(entry.offset, end), MAX_OUTLINE_TEXT);
    }
    if (!text.trim() || document.indexOf(text) !== entry.offset || document.indexOf(text, entry.offset + 1) !== -1) continue;
    outline.push({ text, offset: entry.offset });
    if (outline.length >= MAX_OUTLINE) break;
  }
  return outline;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

/**
 * One piece of an import plan, as the caller proposes it (untrusted).
 *
 * @typedef {object} PlanPiece
 * @property {string} title    Shown in the Programme; becomes part of the file name.
 * @property {string} start    Exact text occurring once in the conversion where the piece begins.
 * @property {string} [section]  Manuscript folder; default {@link DEFAULT_SECTION}.
 */

/**
 * Checks a plan's shape and returns it normalized, or refuses it.
 *
 * @param {unknown} pieces
 * @returns {Array<{ title: string, start: string, section: string }>}
 * @throws `INVALID_IMPORT` with the first problem.
 */
export function validatePieces(pieces) {
  const invalid = (message) => importError('INVALID_IMPORT', message);
  if (!Array.isArray(pieces) || pieces.length < 1 || pieces.length > MAX_IMPORT_PIECES) throw invalid(`Give 1 to ${MAX_IMPORT_PIECES} pieces.`);
  return pieces.map((piece, index) => {
    const which = `Piece ${index + 1}`;
    if (!piece || typeof piece !== 'object' || Array.isArray(piece)) throw invalid(`${which} must be an object.`);
    const extra = Object.keys(piece).find((key) => !['title', 'start', 'section'].includes(key));
    if (extra !== undefined) throw invalid(`${which} has no field ${extra.slice(0, 40)}.`);
    const { title, start, section } = piece;
    if (typeof title !== 'string' || !title.isWellFormed() || !title.trim() || title.length > MAX_TITLE || /[\u0000-\u001f\u007f]/.test(title)) throw invalid(`${which} needs a title of 1 to ${MAX_TITLE} characters.`);
    if (typeof start !== 'string' || !start.length || start.length > MAX_START || !start.isWellFormed()) throw invalid(`${which} needs a start of 1 to ${MAX_START} characters.`);
    if (section !== undefined && (typeof section !== 'string' || !SECTION.test(section) || section.trim() !== section)) throw invalid(`${which}: section is not a valid folder name.`);
    return { title: title.trim(), start, section: section ?? DEFAULT_SECTION };
  });
}

/**
 * Locates every piece in the conversion and cuts its span.
 *
 * Each `start` must occur exactly once (overlapping occurrences count), starts
 * must follow document order, and no start may lie inside the start before it.
 * Text before the first start is not imported.
 *
 * @param {string} document  The exact conversion text.
 * @param {unknown} pieces  Untrusted plan.
 * @returns {Array<{ title: string, section: string, offset: number, source: string }>}  `source` is the exact slice.
 * @throws `INVALID_IMPORT`, `START_NOT_FOUND`, `START_AMBIGUOUS`, `START_OUT_OF_ORDER`, `PIECE_TOO_LARGE`.
 */
export function planPieces(document, pieces) {
  const plan = validatePieces(pieces);
  const located = [];
  for (const [index, piece] of plan.entries()) {
    const which = `Piece ${index + 1} (“${piece.title.slice(0, 40)}”)`;
    const at = document.indexOf(piece.start);
    if (at === -1) throw importError('START_NOT_FOUND', `${which}: its start text is not in the document.`);
    if (document.indexOf(piece.start, at + 1) !== -1) throw importError('START_AMBIGUOUS', `${which}: its start text occurs more than once; quote more of it so it is unique.`);
    const previous = located[index - 1];
    if (previous && at < previous.offset + previous.start.length) throw importError('START_OUT_OF_ORDER', `${which}: it does not start after the piece before it. Give pieces in document order.`);
    located.push({ ...piece, offset: at });
  }
  return located.map((piece, index) => {
    const end = index + 1 < located.length ? located[index + 1].offset : document.length;
    const source = document.slice(piece.offset, end);
    if (source.length > MAX_PIECE) throw importError('PIECE_TOO_LARGE', `Piece ${index + 1} (“${piece.title.slice(0, 40)}”) is longer than ${MAX_PIECE} characters.`);
    return { title: piece.title, section: piece.section, offset: piece.offset, source };
  });
}

// ---------------------------------------------------------------------------
// Files and Programme
// ---------------------------------------------------------------------------

/**
 * A title made safe for a file name: path separators, wiki-link and Windows
 * reserved characters removed, whitespace collapsed, bounded.
 *
 * @param {string} title
 * @returns {string}  Never empty.
 */
export function fileTitle(title) {
  const cleaned = title.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim();
  return cleaned || 'Untitled';
}

/** A title made safe inside a `[[target|alias]]` or `[alias](target)` link. @param {string} title @returns {string} */
const linkText = (title) => title.replace(/[|[\]()<>]/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';

/**
 * Chooses a file for each piece below `manuscript/`: `<section>/<NN> <Title>.md`,
 * numbered after the highest number the folder already uses. An existing file
 * is never a target (compared without regard to case).
 *
 * @param {Array<{ title: string, section: string }>} pieces
 * @param {string[]} existing  Existing manuscript paths, posix, relative to `manuscript/`.
 * @returns {string[]}  One relative path per piece.
 * @throws `PIECE_EXISTS` when a chosen file is already there.
 */
export function chooseFiles(pieces, existing) {
  const taken = new Set(existing.map((entry) => entry.toLowerCase()));
  const highest = new Map();
  for (const entry of existing) {
    const folder = path.posix.dirname(entry);
    const number = /^(\d+)\b/.exec(path.posix.basename(entry))?.[1];
    if (number) highest.set(folder.toLowerCase(), Math.max(highest.get(folder.toLowerCase()) ?? 0, Number(number)));
  }
  return pieces.map((piece) => {
    const key = piece.section.toLowerCase();
    const number = (highest.get(key) ?? 0) + 1;
    highest.set(key, number);
    const relative = `${piece.section}/${String(number).padStart(Math.max(2, String(number).length), '0')} ${fileTitle(piece.title)}.md`;
    if (taken.has(relative.toLowerCase())) throw importError('PIECE_EXISTS', `“${relative}” already exists, so nothing was imported.`);
    taken.add(relative.toLowerCase());
    return relative;
  });
}

/**
 * Appends the new pieces to the Programme in the style it already uses
 * (Obsidian wiki-links by default, Markdown links when its list uses them),
 * after its last link item, keeping its line endings.
 *
 * @param {string} programme  Current Programme text.
 * @param {Array<{ title: string, relativePath: string }>} entries
 * @returns {string}
 */
export function appendToProgramme(programme, entries) {
  const eol = programme.includes('\r\n') ? '\r\n' : '\n';
  const lines = programme.split(/\r\n|\n/);
  const item = (line) => /^\s*[-*+]\s+(?:\[\[|\[[^\]]*\]\()/.test(line);
  let last = -1;
  lines.forEach((line, index) => { if (item(line)) last = index; });
  const markdown = last >= 0 && /^\s*[-*+]\s+\[[^\]]*\]\(/.test(lines[last]);
  const bullet = last >= 0 ? /^(\s*[-*+]\s+)/.exec(lines[last])[1] : '- ';
  const added = entries.map(({ title, relativePath }) => {
    const target = relativePath.replace(/\.md$/i, '');
    return markdown ? `${bullet}[${linkText(title)}](<${relativePath}>)` : `${bullet}[[${target}|${linkText(title)}]]`;
  });
  if (last >= 0) lines.splice(last + 1, 0, ...added);
  else {
    // No list yet: add one at the end, after a blank line.
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push('', ...added, '');
  }
  return lines.join(eol);
}

/**
 * Logical line count of a piece, as the changes UI reports it.
 *
 * @param {string} source
 * @returns {number}
 */
export const lineCount = (source) => (source === '' ? 0 : source.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length);

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const ATTACHMENT_ID = /^[a-f0-9]{16}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,96}$/;

/**
 * Whether a value is an attachment id.
 *
 * @param {unknown} value
 * @returns {value is string}
 */
export const isAttachmentId = (value) => typeof value === 'string' && ATTACHMENT_ID.test(value);

/**
 * Checks the body of `POST /project/import` (the author's own import).
 *
 * @param {unknown} payload  `{ attachment, pieces, idempotencyKey }`.
 * @returns {{ attachment: string, pieces: Array<{ title: string, start: string, section: string }>, idempotency: { key: string, digest: string } }}
 *   `digest` identifies the plan, so the same key with another plan is a conflict.
 * @throws `INVALID_IMPORT` naming the first problem.
 */
export function parseImportRequest(payload) {
  const invalid = (message) => importError('INVALID_IMPORT', message);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalid('An import is a JSON object.');
  const extra = Object.keys(payload).find((key) => !['attachment', 'pieces', 'idempotencyKey'].includes(key));
  if (extra !== undefined) throw invalid(`An import has no field ${extra.slice(0, 40)}.`);
  if (!isAttachmentId(payload.attachment)) throw invalid('attachment must be an upload id (16 hex digits).');
  if (typeof payload.idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(payload.idempotencyKey)) throw invalid('idempotencyKey must be 8 to 96 letters, digits, - or _.');
  const pieces = validatePieces(payload.pieces);
  const digest = createHash('sha256').update(JSON.stringify([payload.attachment, pieces.map(({ title, start, section }) => [title, start, section])])).digest('hex');
  return { attachment: payload.attachment, pieces, idempotency: { key: payload.idempotencyKey, digest } };
}

/**
 * Reads the optional `import` field of a scope-turn reply from the inference
 * service: a split plan for a converted upload. Only its shape is checked here;
 * the engine validates every value (`planPieces`) before anything is stored.
 *
 * @param {unknown} value
 * @returns {{ attachment: string, pieces: Array<{ title: string, start: string, section?: string }> } | null}  `null` when absent or malformed.
 */
export function importFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !isAttachmentId(value.attachment)) return null;
  if (!Array.isArray(value.pieces) || value.pieces.length < 1 || value.pieces.length > MAX_IMPORT_PIECES) return null;
  const pieces = [];
  for (const piece of value.pieces) {
    if (!piece || typeof piece !== 'object' || typeof piece.title !== 'string' || typeof piece.start !== 'string') return null;
    pieces.push({ title: piece.title, start: piece.start, ...(typeof piece.section === 'string' ? { section: piece.section } : {}) });
  }
  return { attachment: value.attachment, pieces };
}

/**
 * The digest an author's Apply binds an import to (D-038, H2.5): every new piece's path and text
 * hash in order, and the Programme's path, base and result. The Programme's hashes alone would
 * leave the pieces themselves unbound.
 *
 * @param {{ files: Array<{ relativePath: string, hash: string }>, programme: { relativePath: string }, baseHash: string, afterHash: string }} change
 * @returns {string}  64 lowercase hex digits.
 */
export function importDigest(change) {
  const canonical = JSON.stringify(['stex.frige.import.v1', change.programme.relativePath, change.baseHash, change.afterHash, change.files.map((file) => [file.relativePath, file.hash])]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
