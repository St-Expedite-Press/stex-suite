/**
 * Frige workstation: "Add to manuscript" for a converted upload (D-036).
 *
 * Purpose: turn the outline Frige computes for a converted upload into a split plan the
 * author edits (which lines start a piece, each piece's title, one optional section), and
 * render an import contract's new pieces inside the changes UI.
 * Ownership: Frige owns the outline, the bytes of every piece and the Programme. This
 * module only builds the request body and inert DOM; it copies no text, and the browser
 * never sends piece text, only the exact `start` text Frige gave it.
 * Failure behaviour: helpers throw `Error` with a message fit to show; DOM is built from
 * text nodes and `textContent` only, so nothing from a document is parsed as HTML.
 */

/** Most pieces one import may create (matches `stex.frige.operations.v1`). */
export const MAX_PIECES = 60;
/** Longest title Frige accepts. */
export const MAX_TITLE = 120;
/** The folder pieces go to when the author names no section (Frige's default). */
export const DEFAULT_SECTION = 'Imported';
const SECTION = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;

/**
 * A title proposed for a piece from the line that opens it: the first non-empty line
 * without Markdown heading marks, collapsed to single spaces and bounded.
 *
 * @param {string} text  An outline entry's text (it may span several lines).
 * @returns {string}  Never empty.
 */
export function pieceTitle(text) {
  const line = String(text).split(/\r\n|\n|\r/).map((entry) => entry.trim()).find(Boolean) || '';
  const cleaned = line.replace(/^#{1,6}\s*/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE).trim();
  return cleaned || 'Untitled';
}

/**
 * The editable rows of the import dialog, one per outline entry, in document order.
 *
 * @param {Array<{ text: string, offset: number }>} outline  From `GET /project/attachments/:id/outline`.
 * @returns {Array<{ start: string, offset: number, title: string, selected: boolean }>}
 */
export function outlineRows(outline) {
  if (!Array.isArray(outline)) return [];
  return outline
    .filter((entry) => entry && typeof entry.text === 'string' && entry.text && Number.isInteger(entry.offset))
    .map((entry) => ({ start: entry.text, offset: entry.offset, title: pieceTitle(entry.text), selected: true }))
    .sort((left, right) => left.offset - right.offset);
}

/**
 * Builds the body of `POST /project/import` from the rows the author left selected.
 *
 * @param {Array<{ start: string, offset: number, title: string, selected: boolean }>} rows
 * @param {{ attachment: string, section?: string, key: string }} options
 * @returns {{ attachment: string, pieces: Array<{ title: string, start: string, section?: string }>, idempotencyKey: string }}
 * @throws {Error} when nothing is selected, a title is empty or too long, or the section is not a plain folder name.
 */
export function importBody(rows, { attachment, section = '', key }) {
  const chosen = rows.filter((row) => row.selected);
  if (!chosen.length) throw new Error('Choose at least one line where a piece starts.');
  if (chosen.length > MAX_PIECES) throw new Error(`An import adds at most ${MAX_PIECES} pieces at a time. Deselect some lines.`);
  const folder = String(section).trim();
  if (folder && !SECTION.test(folder)) throw new Error('A section is a plain folder name: letters, digits, spaces, - and _.');
  const pieces = chosen.map((row, index) => {
    const title = String(row.title).trim();
    if (!title) throw new Error(`Piece ${index + 1} needs a title.`);
    if (title.length > MAX_TITLE) throw new Error(`Piece ${index + 1}’s title is longer than ${MAX_TITLE} characters.`);
    return { title, start: row.start, ...(folder ? { section: folder } : {}) };
  });
  return { attachment, pieces, idempotencyKey: key };
}

/** A fresh idempotency key: sending the same import again returns the stored result. @returns {string} */
export const newImportKey = () => `import-${globalThis.crypto.randomUUID()}`;

/** What the author reads for each refusal Frige can give an import. */
const MESSAGES = {
  START_NOT_FOUND: 'One of the chosen lines is no longer in the document text.',
  START_AMBIGUOUS: 'One of the chosen lines appears more than once in the document, so Frige cannot tell where it starts.',
  START_OUT_OF_ORDER: 'The chosen lines are not in document order.',
  ATTACHMENT_NOT_CONVERTED: 'This upload has no converted text yet. Convert it first.',
  PIECE_EXISTS: 'A piece with that file name already exists, so nothing was added.',
  PIECE_TOO_LARGE: 'One piece would be longer than Frige allows. Choose more lines to split it.',
  STALE_SOURCE: 'The table of contents changed meanwhile, so nothing was added. Try again.',
  IDEMPOTENCY_CONFLICT: 'This import was already sent with different pieces. Try again.',
};

/**
 * The words shown for a failed import.
 *
 * @param {{ code?: string | null, message?: string }} error
 * @returns {string}
 */
export const importErrorText = (error) => (error?.code && MESSAGES[error.code]) || error?.message || 'The import failed.';

/**
 * The new pieces of an import contract (full or summarized), for display.
 *
 * @param {{ changes?: Array<{ kind?: string, files?: Array<{ title: string, relativePath: string, lines?: number | { after?: number } }> }> }} contract
 * @returns {Array<{ title: string, path: string, lines: number }>}  Empty when the contract holds no import.
 */
export function importPieces(contract) {
  const change = contract?.changes?.find((entry) => entry?.kind === 'import-pieces');
  if (!change || !Array.isArray(change.files)) return [];
  return change.files.map((file) => ({ title: String(file.title), path: String(file.relativePath), lines: Number.isInteger(file.lines) ? file.lines : 0 }));
}

/** Formats a count with its noun. */
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * A list of an import's new pieces, each with its title, where it will be filed and its
 * line count. Built from text nodes only.
 *
 * @param {Document} doc
 * @param {Array<{ title: string, path: string, lines: number }>} pieces
 * @returns {HTMLElement}
 */
export function pieceList(doc, pieces) {
  const list = doc.createElement('ul');
  list.className = 'import-pieces';
  for (const piece of pieces) {
    const item = doc.createElement('li');
    const strong = doc.createElement('strong'); strong.textContent = piece.title;
    const small = doc.createElement('small'); small.textContent = ` manuscript/${piece.path} · ${plural(piece.lines, 'line')}`;
    item.append(strong, small);
    list.append(item);
  }
  return list;
}

/**
 * Fills the import dialog's list with one labelled row per outline entry: a checkbox
 * that says where a piece starts (with the line shown), and an editable title. Rows
 * keep their state in `rows`, which the caller reads when the form is submitted.
 *
 * @param {Document} doc
 * @param {HTMLElement} box  The container to fill (its previous contents are replaced).
 * @param {Array<{ start: string, offset: number, title: string, selected: boolean }>} rows  Mutated as the author edits.
 * @param {(count: number) => void} [onChange]  Called with the number of selected rows after every change.
 */
export function renderRows(doc, box, rows, onChange = () => {}) {
  const count = () => rows.filter((row) => row.selected).length;
  const items = rows.map((row, index) => {
    const item = doc.createElement('li'); item.className = 'import-row';
    const check = doc.createElement('input'); check.type = 'checkbox'; check.checked = row.selected; check.id = `import-start-${index}`;
    const line = doc.createElement('label'); line.htmlFor = check.id; line.className = 'import-line';
    // Shown on one line; the exact text Frige will look for is kept in `row.start`.
    line.textContent = row.start.replace(/\s*(?:\r\n|\n|\r)\s*/g, ' ⏎ ').slice(0, 120);
    const title = doc.createElement('input'); title.type = 'text'; title.value = row.title; title.maxLength = MAX_TITLE; title.className = 'import-title';
    title.setAttribute('aria-label', `Title of the piece that starts with ${line.textContent.slice(0, 40)}`);
    title.disabled = !row.selected;
    check.addEventListener('change', () => { row.selected = check.checked; title.disabled = !check.checked; onChange(count()); });
    title.addEventListener('input', () => { row.title = title.value; });
    item.append(check, line, title);
    return item;
  });
  box.replaceChildren(...items);
  onChange(count());
}
