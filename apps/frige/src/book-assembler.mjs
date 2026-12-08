/** Frige publishing engine source that assembles manuscript units for LuaLaTeX and reads compiler pagination. */
import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { designDocument, designHash, resolveLayout } from './design-settings.mjs';
import { colophonTeX, editionMetadata, frontMatterTeX, hasFrontMatter } from './house-matter.mjs';
import { compilerFindings } from './preflight.mjs';
import { sourceHash, writeAtomic } from './project-store.mjs';
import { CONTROL_CHARACTERS, parseManuscript } from './document/parser.mjs';

// Typographic spaces are authorial spacing; Latin Modern has no glyphs for them, so they become explicit space.
const TEX_ESCAPES = { '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', $: '\\$', '#': '\\#', _: '\\_', '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', ' ': '\\hspace{.5em}', ' ': '\\hspace{1em}', ' ': '\\thinspace{}' };
// One pass, so the braces of an emitted \textbackslash{} are never escaped again.
/** Escapes text characters that carry TeX syntax. */
export const escapeTeX = (value) => String(value).replace(CONTROL_CHARACTERS, '').replace(/[\\&%$#_{}~^   ]/g, (character) => TEX_ESCAPES[character]);

const INLINE = /\*\*(?=\S)(.+?)\*\*|\*(?=[^\s*])([^*]+?)\*|(?<![\p{L}\p{N}_])_(?=\S)([^_]+?)_(?![\p{L}\p{N}_])/gu;
/** Converts supported inline manuscript emphasis to TeX. */
export function inlineTeX(text) {
  let result = ''; let last = 0;
  for (const match of text.matchAll(INLINE)) {
    result += escapeTeX(text.slice(last, match.index));
    result += match[1] !== undefined ? `\\textbf{${inlineTeX(match[1])}}` : `\\emph{${inlineTeX(match[2] ?? match[3])}}`;
    last = match.index + match[0].length;
  }
  // An unmatched * or _ is authorial text, not markup; it is kept literally.
  return result + escapeTeX(text.slice(last));
}

// All notes at one anchor form a single footnote, one paragraph per reviewer.
/** Normalizes reviewed footnote content for the typesetting pass. */
function footnoteText(notes) {
  return notes.map((note) => `\\textit{${inlineTeX(note.title)}.} ${note.entries.map((entry) => `${entry.label ? `\\textbf{${inlineTeX(entry.label)}.} ` : ''}${inlineTeX(entry.text)}`).join('\\par ')}`).join('\\par ');
}

// Each note is a footnote on the end of the text just before it; notes ahead of
// any text attach to the first heading or line that follows.
/** Associates a manuscript unit's notes with their source anchors. */
function anchoredNotes(blocks) {
  const footnotes = new Map(); let pending = []; let anchor = null;
  for (const block of blocks) {
    if (block.type === 'note') { if (block.entries.length) (anchor ? footnotes.get(anchor) : pending).push(block); continue; }
    if (block.type === 'heading' || block.type === 'stanza') { anchor = block; footnotes.set(block, pending); pending = []; }
  }
  return footnotes;
}
// How many footnote numbers a node uses: one per anchor that carries notes.
/** Counts note markers to support compiler pagination. */
export const footnoteCount = (blocks) => [...anchoredNotes(blocks).values()].filter((notes) => notes.length).length;

/** Renders manuscript text and anchored notes as TeX. */
function manuscriptBody(blocks, kind) {
  const footnotes = anchoredNotes(blocks);
  /** Inserts any footnote marks placed at the supplied source position. */
  const marks = (block) => (footnotes.get(block)?.length ? `\\footnote{${footnoteText(footnotes.get(block))}}` : '');
  const chunks = blocks.filter((block) => block.type !== 'note').map((block) => {
    // A heading argument cannot hold paragraphs, so it carries only the mark and the text follows it.
    if (block.type === 'heading') {
      const notes = footnotes.get(block) || [];
      return `\\${block.level < 2 ? 'section*' : 'subsection*'}{${inlineTeX(block.text)}${notes.length ? '\\footnotemark' : ''}}${notes.length ? `\\footnotetext{${footnoteText(notes)}}` : ''}`;
    }
    if (block.type === 'break') return '\\par\\bigskip';
    const last = block.lines.length - 1;
    return `\\tgstanza\n${block.lines.map((line, index) => `\\tgline{${line.indent / 2}em}{${inlineTeX(line.text)}${index === last ? marks(block) : ''}}`).join('\n')}`;
  });
  // Openers carry no running head or folio.
  if (kind === 'section-note' || kind === 'cycle-note' || kind === 'front-matter') return `\\thispagestyle{empty}\n${chunks.join('\n')}`;
  // A poem or piece opening carries its folio but no running head (house verse rule).
  return `\\thispagestyle{tgopen}\n${chunks.join('\n')}`;
}

// Page evidence comes from the compiler: each node writes start/end markers that
// TeX expands at shipout with the physical page (\ReadonlyShipoutCounter) and folio.
const COMPOSITION_MACROS = String.raw`\makeatletter
\newwrite\tg@map\immediate\openout\tg@map=\jobname.tgmap
\newcommand\tgmark[2]{\write\tg@map{#1 #2 \the\ReadonlyShipoutCounter\space\thepage}}
\newcommand\tgrecto{\clearpage\ifodd\value{page}\else\null\write\tg@map{blank \the\ReadonlyShipoutCounter}\thispagestyle{empty}\newpage\fi}
\newcommand\tgverso{\clearpage\ifodd\value{page}\null\write\tg@map{blank \the\ReadonlyShipoutCounter}\thispagestyle{empty}\newpage\fi}
\newcommand\tgblankpage{\null\write\tg@map{blank \the\ReadonlyShipoutCounter}\thispagestyle{empty}}
\newcommand\tgstanza{\par\addvspace{\baselineskip}}
% Verse is never justified or hyphenated: lines are ragged, and a line too long for the measure takes a hanging continuation instead of arbitrary relineation.
\newcommand\tgline[2]{{\raggedright\hyphenpenalty=10000\exhyphenpenalty=10000\noindent\hangindent=\dimexpr#1+2em\relax\hangafter=1\hspace*{#1}#2\par}}
\newcommand\tgblank{\write\tg@map{blank \the\ReadonlyShipoutCounter}}
\AtEndDocument{\clearpage\immediate\write\tg@map{total \the\ReadonlyShipoutCounter}}
\makeatother`;

// Book pagination for a scope typeset alone: where its first printed piece falls in
// a book-order proof. Exact only if everything before it is unchanged since then.
// Proofs made before design profiles existed used the default profile.
/** Determines whether the unit starts a separate layout segment. */
function isolatedStart(reference, preceding, firstNodeId, currentDesign) {
  const entry = reference?.nodes?.find((node) => node.nodeId === firstNodeId && node.firstPage);
  if (!entry) return { startPage: 1, basis: 'unknown' };
  const sameOrder = JSON.stringify((reference.includedNodeIds || []).slice(0, preceding.length)) === JSON.stringify(preceding.map((node) => node.id));
  const sameDesign = (reference.designHash ?? designHash({})) === currentDesign;
  const unchanged = sameOrder && sameDesign && preceding.every((node) => reference.sourceHashes?.[node.id] === node.hash);
  return { startPage: entry.firstBookPage ?? entry.firstPage, basis: unchanged ? 'book-proof' : 'provisional' };
}

// The verso running head: the profile's title, else the settings ticket's, else the folder name.
/** Resolves a running head through the publishing title settings. */
/** A section note's lone `*(no epigraph …)*` line: an instruction to leave the facing verso blank (movement openings). */
const NO_EPIGRAPH = /^\*\(\s*no epigraph\b[^)]*\)\*$/i;

export async function resolveHeadTitle(store, graph, design) {
  const ticket = await store.settingsTicket();
  return design.headTitle || ticket?.identity?.title || graph.book?.title || '';
}

/** Assembles selected source units and layout into a compiler document. */
export async function assembleBook(store, { scopeId = 'book', mode = 'prefix', reference = null } = {}) {
  const graph = await store.graph({ refresh: true });
  const allNodes = graph.readingOrder.map((id) => graph.nodes.find((node) => node.id === id)).filter(Boolean);
  if (!allNodes.length) throw new Error('The table of contents (Programme.md in this example) has no resolvable manuscript links to assemble.');
  const scope = await store.scope(scopeId);
  const cutoff = allNodes.findIndex((node) => node.id === scope.buildThroughNodeId);
  if (cutoff < 0) throw new Error('The selected scope does not resolve to a reading-order node.');
  // A prefix proof is a valid book document from its beginning through the cutoff, so
  // its pagination is evaluated exactly as in the complete book. An isolated proof
  // typesets only the scope's pieces with the same preamble, continuing the book's
  // page and footnote numbering from what precedes it.
  const isolated = mode === 'isolated' && scope.kind !== 'book';
  const first = isolated ? allNodes.findIndex((node) => node.id === scope.nodeIds[0]) : 0;
  if (first < 0) throw new Error('The selected scope does not resolve to a reading-order node.');
  const nodes = allNodes.slice(first, cutoff + 1); const preceding = allNodes.slice(0, first);
  const settings = await store.design(); const designId = designHash(settings);
  const sections = []; const units = []; let numbering = { startPage: 1, basis: 'book-order', footnotes: 0 };
  const parsed = new Map();
  // The proof's source hashes are taken from the text that is actually typeset,
  // not from the graph read a moment earlier: a save landing between the two
  // would otherwise record a hash for text this proof never contained.
  const typesetHashes = new Map();
  for (const node of nodes) {
    const source = await readFile(store.sourcePath(node.relativePath), 'utf8');
    typesetHashes.set(node.id, sourceHash(source));
    parsed.set(node.id, parseManuscript(source).blocks);
  }
  if (isolated) {
    let footnotes = 0;
    for (const node of preceding) footnotes += footnoteCount(parseManuscript(await readFile(store.sourcePath(node.relativePath), 'utf8')).blocks);
    const firstPrinted = nodes.find((node) => parsed.get(node.id).some((block) => block.type === 'heading' || block.type === 'stanza'));
    numbering = { ...isolatedStart(reference, preceding, firstPrinted?.id, designId), footnotes };
    sections.push(`\\setcounter{page}{${numbering.startPage}}\\setcounter{footnote}{${numbering.footnotes}}`);
  }
  // House front matter (title page, copyright verso) opens a book-order proof; an isolated proof continues a book and has none.
  const metadata = editionMetadata(await store.settingsTicket());
  const houseMatter = !isolated && hasFrontMatter(settings, metadata);
  const frontMatterWarnings = metadata.isbnRejected ? ['The ISBN in the settings ticket fails its check digit, so it was not printed.'] : [];
  if (houseMatter) sections.push(frontMatterTeX(settings, metadata));
  /** Resolves the owning section for a manuscript unit. */
  const sectionOf = (nodeId) => graph.book?.sections?.find((section) => section.nodeIds.includes(nodeId));
  let markedSection = null;
  // Set after a movement opening (title recto, epigraph verso): the section's next printed piece opens on the recto.
  let rectoAfterOpening = false;
  const compositionWarnings = [];
  for (const node of nodes) {
    const blocks = parsed.get(node.id);
    const unit = { nodeId: node.id, kind: node.kind, sourcePath: `manuscript/${node.relativePath}`, printable: blocks.some((block) => block.type === 'heading' || block.type === 'stanza') };
    units.push(unit);
    // A node without print content occupies no page, so it gets no markers.
    if (!unit.printable) { sections.push(`% texgraph-node:${node.id} (no print content)`); continue; }
    const section = sectionOf(node.id);
    const layout = resolveLayout(settings, { sectionKey: section?.folder || null, nodeId: node.id });
    // Each unit starts a new page. Whether it opens on a recto is decided by the
    // nearest setting: the piece's own, else its section's if it opens the
    // section, else the book rule for openers. TeX then decides from the folio.
    // The first piece of a section that prints opens it: an anchor with nothing to
    // print (a note-only piece) has already been skipped above. A folder split into
    // separate runs in the reading order is a separate section each time.
    const opensSection = Boolean(section) && section !== markedSection;
    // A movement opening composes a section-opening section note as title recto + epigraph verso (book setting).
    const movement = settings.movementOpening === 'title-recto-epigraph-verso' && opensSection && node.kind === 'section-note'
      && blocks[0]?.type === 'heading';
    const opensVerso = !movement && layout.nodeOpensVerso === true;
    const opensRecto = movement || (!opensVerso && (layout.nodeOpensRecto ?? (rectoAfterOpening ? true : undefined) ?? (opensSection ? layout.sectionOpensRecto : undefined)
      ?? (settings.rectoOpeners && (node.kind === 'front-matter' || node.kind === 'section-note' || node.kind === 'cycle-note'))));
    rectoAfterOpening = false;
    // The page map records the settings each piece was typeset with.
    unit.layout = { fontSize: layout.fontSize, leading: layout.leading, sizeFrom: layout.sizeFrom, opensRecto, ...(opensVerso ? { opensVerso: true } : {}), ...(movement ? { composition: 'title-recto-epigraph-verso' } : {}) };
    // The recto running head names the section a page belongs to: the section's
    // override text if set, else the section opener's own heading (so head and
    // opener agree), else the section title.
    const opener = node.kind === 'section-note' ? blocks.find((block) => block.type === 'heading')?.text : null;
    const headText = layout.headText ? escapeTeX(layout.headText) : opener ? inlineTeX(opener) : section ? escapeTeX(section.title) : '';
    const mark = section && section !== markedSection ? `\\markright{${headText}}` : '';
    if (section) markedSection = section;
    // A size set by a section or the piece applies inside a group around that
    // piece only. Values come from the validated profile, never from text.
    /** Typesets blocks in this piece's size: the book's, or its own group. */
    const sized = (body) => (layout.sizeFrom === 'book' ? body : `{\\fontsize{${layout.fontSize}}{${layout.leading}}\\selectfont\n${body}\n\\par}`);
    if (movement) {
      // Title on the recto with the editorial notes that follow it (they print as its footnotes); the rest of
      // the note, its epigraph, on the facing verso, or a blank verso without one. Nothing is dropped: a rest
      // with nothing to print (a break, notes) stays with the title; only the `*(no epigraph …)*` instruction is
      // left out, and it is always reported.
      let split = 1;
      while (blocks[split]?.type === 'note') split += 1;
      const rest = blocks.slice(split);
      const marker = rest.length === 1 && rest[0].type === 'stanza' && rest[0].lines.length === 1 && NO_EPIGRAPH.test(rest[0].lines[0].text.trim());
      if (marker) compositionWarnings.push(`${node.relativePath}: its “(no epigraph …)” line is a composition instruction, so it was not printed; the facing verso is blank.`);
      const printable = !marker && rest.some((block) => block.type === 'heading' || block.type === 'stanza');
      const title = printable || marker ? blocks.slice(0, split) : blocks;
      const verso = printable ? sized(manuscriptBody(rest, node.kind)) : '\\tgblankpage';
      unit.layout.epigraph = printable ? 'verso' : 'blank';
      sections.push(`% texgraph-node:${node.id} (movement opening)\n\\tgrecto\n\\tgmark{start}{${node.id}}${mark}\n${sized(manuscriptBody(title, node.kind))}\n\\clearpage\n${verso}\n\\tgmark{end}{${node.id}}\n\\clearpage`);
      rectoAfterOpening = true;
      continue;
    }
    const typeset = sized(manuscriptBody(blocks, node.kind));
    sections.push(`% texgraph-node:${node.id}\n${opensRecto ? '\\tgrecto\n' : opensVerso ? '\\tgverso\n' : ''}\\tgmark{start}{${node.id}}${mark}\n${typeset}\n\\tgmark{end}{${node.id}}\n\\clearpage`);
  }
  // The colophon closes a whole-book proof only: a partial proof is not the edition it would describe.
  if (houseMatter && scope.kind === 'book') sections.push(colophonTeX(settings));
  const headTitle = await resolveHeadTitle(store, graph, settings);
  const document = designDocument(settings, { title: headTitle }).replace('%TEXGRAPH-BODY%', () => `${COMPOSITION_MACROS}\n${sections.join('\n')}`);
  const sourceHashes = Object.fromEntries(nodes.map((node) => [node.id, typesetHashes.get(node.id)]));
  return { document, units, graph, settings, headTitle, designHash: designId, scope, mode: isolated ? 'isolated' : 'prefix', numbering, includedNodeIds: nodes.map((node) => node.id), sourceHashes, houseMatter: { composed: houseMatter, colophon: houseMatter && scope.kind === 'book', warnings: frontMatterWarnings }, composition: { warnings: compositionWarnings } };
}

// Builds the page map only from compiler output. Anything inconsistent is
// reported and leaves the map unverified rather than guessed.
/** Reconstructs verified page mappings from compiler records. */
export function paginationFromCompiler({ marks, log, units, pageOffset = 0 }) {
  const warnings = []; const seen = new Map(); let shippedPages = null; const blanks = new Set();
  for (const line of String(marks || '').split(/\r?\n/)) {
    const total = /^total (\d+)$/.exec(line.trim());
    if (total) { shippedPages = Number(total[1]); continue; }
    const blank = /^blank (\d+)$/.exec(line.trim());
    if (blank) { blanks.add(Number(blank[1])); continue; }
    const match = /^(start|end) (\S+) (\d+) (\S+)$/.exec(line.trim()); if (!match) continue;
    const entry = seen.get(match[2]) || {};
    if (entry[match[1]]) warnings.push(`Duplicate ${match[1]} marker for ${match[2]}.`);
    entry[match[1]] = { page: Number(match[3]), folio: match[4] }; seen.set(match[2], entry);
  }
  const logged = /Output written on .*?\((\d+) pages?/.exec(String(log || '').replace(/\r?\n/g, ''));
  const loggedPages = logged ? Number(logged[1]) : null;
  if (shippedPages === null) warnings.push('The compiler did not report its shipped page total.');
  if (loggedPages === null) warnings.push('The compiler log does not report an output page count.');
  if (shippedPages !== null && loggedPages !== null && shippedPages !== loggedPages) warnings.push(`Shipped pages (${shippedPages}) and PDF pages (${loggedPages}) disagree.`);
  const physicalPageCount = loggedPages ?? shippedPages ?? 0;
  const nodes = []; let previousLast = 0;
  for (const unit of units) {
    if (unit.printable === false) { nodes.push({ ...unit, firstPage: null, lastPage: null }); continue; }
    const entry = seen.get(unit.nodeId);
    if (!entry?.start || !entry?.end) { warnings.push(`No compiler page markers for ${unit.sourcePath}.`); nodes.push({ ...unit, firstPage: null, lastPage: null }); continue; }
    const mapped = { ...unit, firstPage: entry.start.page, lastPage: entry.end.page, firstBookPage: entry.start.page + pageOffset, lastBookPage: entry.end.page + pageOffset, firstFolio: entry.start.folio, lastFolio: entry.end.folio };
    if (mapped.lastPage < mapped.firstPage || mapped.lastPage > physicalPageCount || mapped.firstPage < 1) warnings.push(`Impossible page range for ${unit.sourcePath}.`);
    if (mapped.firstPage <= previousLast) warnings.push(`${unit.sourcePath} shares a page with the preceding unit.`);
    previousLast = Math.max(previousLast, mapped.lastPage);
    nodes.push(mapped);
  }
  // A piece's end marker sits after its text, but a footnote can continue onto later
  // pages before the next piece starts. Pieces are separated by page breaks, so every
  // page up to the next piece belongs to this one, except recto padding (marked blank).
  const printed = nodes.filter((node) => node.firstPage);
  printed.forEach((node, index) => {
    let boundary = (printed[index + 1]?.firstPage ?? physicalPageCount + 1) - 1;
    while (boundary > node.lastPage && blanks.has(boundary)) boundary -= 1;
    if (boundary > node.lastPage) {
      node.lastPage = boundary; node.lastBookPage = boundary + pageOffset;
      if (/^\d+$/.test(node.lastFolio)) node.lastFolio = String(Number(node.firstFolio) + boundary - node.firstPage);
    }
  });
  const pages = Array.from({ length: physicalPageCount }, (_, index) => {
    const page = index + 1;
    const nodeIds = nodes.filter((node) => node.firstPage <= page && page <= node.lastPage).map((node) => node.nodeId);
    const bookPage = page + pageOffset;
    return { physicalPage: page, bookPage, side: bookPage % 2 ? 'recto' : 'verso', nodeIds, blank: !nodeIds.length };
  });
  // Spreads follow book pages: a verso opens a spread and the recto after it joins;
  // so a book opens on a lone recto and a proof starting on a verso opens with one.
  const spreads = [];
  for (const page of pages) {
    const open = spreads.at(-1);
    if (page.side === 'recto' && open?.pages.length === 1 && pages[open.pages[0] - 1].side === 'verso') open.pages.push(page.physicalPage);
    else spreads.push({ spread: Math.floor(page.bookPage / 2), pages: [page.physicalPage] });
  }
  return { pagination: { source: 'lualatex-shipout-markers', verified: !warnings.length && physicalPageCount > 0, physicalPageCount, warnings }, nodes, pages, spreads };
}

/** Invokes the compiler in the disposable or configured build directory. */
function runLuaLaTex(directory) {
  return new Promise((resolve) => {
    let output = '';
    let launchError = null;
    let timedOut = false;
    const child = spawn('lualatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', '-output-directory', directory, 'document.tex'], { cwd: directory, windowsHide: true });
    child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', (error) => { launchError = error; });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
    }, 30_000);
    child.once('close', async (code) => {
      clearTimeout(timer);
      // The compiler may still hold the build directory when kill() returns on Windows.
      if (timedOut) return resolve({ ok: false, error: 'LuaLaTeX exceeded the 30-second build limit.', log: output });
      if (launchError) return resolve({ ok: false, error: 'LuaLaTeX is unavailable. Install TeX Live or MiKTeX and ensure lualatex is on PATH.', log: `${output}\n${launchError.message}` });
      if (code !== 0) return resolve({ ok: false, error: 'LuaLaTeX could not build this book.', log: output });
      try {
        const pdf = await readFile(path.join(directory, 'document.pdf'));
        resolve({ ok: true, log: output, pdfSha256: createHash('sha256').update(pdf).digest('hex') });
      } catch {
        resolve({ ok: false, error: 'LuaLaTeX exited without producing a PDF.', log: output });
      }
    });
  });
}

/** Compiles an assembled book and records compiler-derived proof metadata. */
export async function buildBook(store, { scopeId = 'book', mode = 'prefix' } = {}) {
  const reference = mode === 'isolated' ? await store.referenceMap() : null;
  // The reference may be the current page map, which this proof is about to replace; keep it.
  if (reference) await store.saveReferenceMap(reference);
  const assembled = await assembleBook(store, { scopeId, mode, reference });
  const directory = path.join(store.buildDirectory(), `run-${Date.now()}-${randomUUID()}`);
  await mkdir(directory, { recursive: true }); await writeFile(path.join(directory, 'document.tex'), assembled.document, 'utf8');
  const result = await runLuaLaTex(directory);
  const cleanup = () => rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  if (!result.ok) {
    await cleanup().catch(() => { result.log += '\nFrige could not remove the temporary compiler output.'; });
    return result;
  }
  try {
    const marks = await readFile(path.join(directory, 'document.tgmap'), 'utf8').catch(() => '');
    const compiled = paginationFromCompiler({ marks, log: result.log, units: assembled.units, pageOffset: assembled.numbering.startPage - 1 });
    const compiler = compilerFindings({ log: result.log, document: assembled.document, units: assembled.units });
    const manifest = { schemaVersion: 3, mode: assembled.mode, numbering: assembled.numbering, design: assembled.settings, designHash: assembled.designHash, headTitle: assembled.headTitle, compiler, builtAt: new Date().toISOString(), tableOfContentsPath: assembled.graph.tableOfContentsPath || assembled.graph.programmePath, programmePath: assembled.graph.programmePath, targetScope: assembled.scope, includedNodeIds: assembled.includedNodeIds, sourceHashes: assembled.sourceHashes, pdfSha256: result.pdfSha256, ...(assembled.composition.warnings.length ? { compositionWarnings: assembled.composition.warnings } : {}), ...compiled };
    await writeAtomic(path.join(directory, 'page-map.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await store.activateBuild(directory, manifest);
    // A verified book-order proof is the reference for later isolated page numbering.
    if (manifest.mode === 'prefix' && manifest.pagination.verified) await store.saveReferenceMap(manifest);
    return { ok: true, log: result.log, pageMap: manifest, targetScope: assembled.scope, includedNodeIds: assembled.includedNodeIds, sourceHashes: assembled.sourceHashes };
  } finally { await cleanup(); }
}
