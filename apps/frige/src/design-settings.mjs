/** Frige publishing engine source that validates and resolves inherited publishing layout. */
import { createHash } from 'node:crypto';
import { TRIM_SIZES } from './lualatex.mjs';
import { escapeTeX } from './book-assembler.mjs';
import { HOUSE, HOUSE_DIGEST, HOUSE_TEXT_FAMILY, fontPreamble, houseLeading, houseMargins } from './house-style.mjs';

// ---------------------------------------------------------------------------
// House inheritance (D-037, docs/house-style/st-expedite-press.md section XV)
//
// A book's effective design is the St. Expedite Press house constitution plus
// the edition overrides the book explicitly saved. `DESIGN_DEFAULTS` is the
// house baseline at the reference trim; margins and leading are derived from
// the trim and base size actually in force (see `validateBook`), so changing
// the trim re-proportions the margins unless the book set them itself. A value
// a book has saved always wins; a value it has not saved follows the house.
// ---------------------------------------------------------------------------

/** The trim size of a house default: the reference edition's format. */
const REFERENCE_TRIM = `${Number.parseFloat(HOUSE.geometry.referenceTrim.width)} × ${Number.parseFloat(HOUSE.geometry.referenceTrim.height)} in`;

/**
 * Margins the house proportions give for a named trim size (the reference trim when unknown).
 *
 * @param {string} trimSize  A key of `TRIM_SIZES`.
 * @returns {{ top: string, bottom: string, inner: string, outer: string }}
 */
export function marginsForTrim(trimSize) {
  const [width, height] = TRIM_SIZES.get(trimSize) || TRIM_SIZES.get(REFERENCE_TRIM);
  return houseMargins(Number.parseFloat(width), Number.parseFloat(height));
}

// A book's publication profile. Fields not set by the book inherit the house.
export const DESIGN_DEFAULTS = Object.freeze({
  trimSize: REFERENCE_TRIM,
  margins: Object.freeze(marginsForTrim(REFERENCE_TRIM)),
  bodyFont: HOUSE_TEXT_FAMILY,
  fontSize: HOUSE.typography.baseSize.default,
  leading: houseLeading(Number.parseFloat(HOUSE.typography.baseSize.default)),
  runningHeads: false,
  folios: false,
  rectoOpeners: true,
  // Verso running head; empty uses the book's title from its settings ticket or folder.
  headTitle: '',
  // Compose the title page, copyright verso and colophon from the settings ticket's metadata.
  frontMatter: true,
  // Print "No algorithms were granted editorial authority." in the colophon: only when true of this edition.
  colophonDeclaration: false,
  // Where the edition is printed and bound, for the colophon and copyright page ("the United States"); empty omits it.
  printing: '',
});

const LENGTH = /^(\d+(?:\.\d+)?)\s*(in|mm|cm|pt)$/i;
const IN_POINTS = { in: 72.27, mm: 72.27 / 25.4, cm: 72.27 / 2.54, pt: 1 };
/** Converts an accepted length into points. */
export const points = (value) => { const match = LENGTH.exec(String(value).trim()); return match ? Number(match[1]) * IN_POINTS[match[2].toLowerCase()] : NaN; };
/** Validates a measurement against its allowed unit and range. */
const length = (value) => { const match = LENGTH.exec(String(value ?? '').trim()); return match ? `${Number(match[1])}${match[2].toLowerCase()}` : null; };

// Each rule returns { value } when valid, or { error }.
/** Wraps an accepted value in the local result shape. */
const ok = (value) => ({ value }); /** Reports an invalid value using this boundary's failure shape. */ const fail = (error) => ({ error });
const rules = {
  /** Resolves the selected supported paper dimensions. */
  trimSize: (value) => (TRIM_SIZES.has(value) ? ok(value) : fail(`Trim size must be one of ${[...TRIM_SIZES.keys()].join(', ')}.`)),
  /** Validates the requested body font. */
  bodyFont: (value) => (/^[A-Za-z0-9 .-]{1,120}$/.test(String(value ?? '').trim()) ? ok(String(value).trim()) : fail('The body font name may use letters, digits, spaces, dots and hyphens.')),
  /** Validates the numeric body type size. */
  fontSize: (value) => { const size = length(value); return size?.endsWith('pt') && points(size) >= 8 && points(size) <= 18 ? ok(size) : fail('Body size must be between 8pt and 18pt.'); },
  /** Validates the requested baseline spacing. */
  leading: (value) => { const lead = length(value); return lead?.endsWith('pt') && points(lead) >= 8 && points(lead) <= 30 ? ok(lead) : fail('Leading must be between 8pt and 30pt.'); },
  /** Validates the running-head option. */
  runningHeads: (value) => (typeof value === 'boolean' ? ok(value) : fail('Running heads must be on or off.')),
  /** Validates the page-numbering option. */
  folios: (value) => (typeof value === 'boolean' ? ok(value) : fail('Folios must be on or off.')),
  /** Validates the section opening option. */
  rectoOpeners: (value) => (typeof value === 'boolean' ? ok(value) : fail('Recto openers must be on or off.')),
  /** Validates whether the house front matter is composed. */
  frontMatter: (value) => (typeof value === 'boolean' ? ok(value) : fail('Front matter must be on or off.')),
  /** Validates the colophon's editorial declaration option. */
  colophonDeclaration: (value) => (typeof value === 'boolean' ? ok(value) : fail('The colophon declaration must be on or off.')),
  /** Validates the printing location, a single line printed in the colophon. */
  printing: (value) => (typeof value === 'string' && value.trim().length <= 120 && !/[\u0000-\u001f\u007f]/.test(value) ? ok(value.trim()) : fail('The printing location must be one line of at most 120 characters.')),
  /** Validates a running-head title or its inherited selection. */
  headTitle: (value) => (typeof value === 'string' && value.trim().length <= 120 ? ok(value.trim()) : fail('The running-head title must be text of at most 120 characters.')),
};
/** Validates a margin before it is included in the page layout. */
const margin = (side, value) => { const size = length(value); const pts = size ? points(size) : NaN; return pts >= 18 && pts <= 144.6 ? ok(size) : fail(`The ${side} margin must be between 0.25in and 2in.`); };

// ---------------------------------------------------------------------------
// Overrides (program Wave 3a; decision D-012)
//
// A section or a piece may override a few settings of the book profile. The
// nearest level that sets a key wins: element, then section, then book. Page
// geometry, the body font, folios and running heads stay book-wide: a printed
// book has one page size and one apparatus.
//
// Stored in the profile as `sections: { <top-level folder>: {...} }` and
// `nodes: { <node id>: {...} }`, present only when non-empty, so a profile
// without overrides keeps the hash it had before overrides existed. Every
// value passes the same rules as the book profile; no LaTeX is accepted.
// ---------------------------------------------------------------------------

/**
 * Settings a section or a piece may override.
 *
 * - `fontSize` and `leading` are set together, so an override is always
 *   self-consistent whatever the book or section sets.
 * - `opensRecto`: a section's applies to its first piece; a piece's to itself.
 * - `headText` replaces the section's title in the recto running head.
 */
const OVERRIDE_KEYS = Object.freeze({
  section: Object.freeze(['fontSize', 'leading', 'opensRecto', 'headText']),
  // `opensVerso` places a piece on the next left-hand page, for example an epigraph facing the preface.
  node: Object.freeze(['fontSize', 'leading', 'opensRecto', 'opensVerso']),
});

/**
 * How a section opened by a section note is composed (book setting `movementOpening`).
 *
 * - `standard`: the section note prints like any piece. Stored as absent, so books that never set it keep
 *   their design hash.
 * - `title-recto-epigraph-verso`: the note's heading prints alone on a recto; the rest of the note (its
 *   epigraph) prints on the facing verso, or that verso stays blank when there is none; the section's first
 *   piece then opens on the recto. A note whose remaining content is only a `*(no epigraph …)*` marker has
 *   no epigraph: the marker is an instruction, reported in the proof's warnings and not printed.
 */
export const MOVEMENT_OPENINGS = Object.freeze(['standard', 'title-recto-epigraph-verso']);

/** Book settings a book conversation may propose changing (a book-level layout change); each is validated as in the Design panel. */
export const BOOK_LAYOUT_KEYS = Object.freeze(['trimSize', 'margins', 'bodyFont', 'fontSize', 'leading', 'runningHeads', 'folios', 'rectoOpeners', 'headTitle', 'movementOpening']);

/** A section is named by its top-level folder: one path segment, no control characters, at most 255 characters as file systems allow. */
const SECTION_KEY = /^(?!\.{1,2}$)[^/\\\u0000-\u001f]{1,255}$/;
/** The form of a manuscript node id, as `ProjectStore` issues them. */
const NODE_KEY = /^[a-z][a-z0-9-]{5,80}$/;

/**
 * @typedef {object} LayoutOverride
 * @property {string} [fontSize]    With `leading`; between 8pt and 18pt.
 * @property {string} [leading]     With `fontSize`; between 8pt and 30pt, not below the size.
 * @property {boolean} [opensRecto]
 * @property {string} [headText]    Sections only; at most 120 characters.
 */

/**
 * Validates one override.
 *
 * @param {'section' | 'node'} level
 * @param {unknown} input
 * @returns {{ override: LayoutOverride | null, errors: string[] }}  `override` is
 *   `null` when the input sets nothing, or when any value is invalid.
 */
function validateOverride(level, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { override: null, errors: ['An override must be an object of settings.'] };
  const errors = []; const override = {};
  for (const key of Object.keys(input)) if (!OVERRIDE_KEYS[level].includes(key)) errors.push(`${key} cannot be set for a ${level === 'node' ? 'piece' : 'section'}.`);
  // An empty field counts as not set, so filling in only one of the pair says so plainly.
  /** Copies a field after validating a supplied override. */
  const given = (key) => Object.hasOwn(input, key) && input[key] !== '' && input[key] !== null && input[key] !== undefined;
  if (given('fontSize') !== given('leading')) errors.push('Body size and leading are set together.');
  else if (given('fontSize')) {
    for (const key of ['fontSize', 'leading']) { const result = rules[key](input[key]); if (result.error) errors.push(result.error); else override[key] = result.value; }
    if (override.fontSize && override.leading && points(override.leading) < points(override.fontSize)) errors.push('Leading cannot be smaller than the body size.');
  }
  if ('opensRecto' in input) { if (typeof input.opensRecto === 'boolean') override.opensRecto = input.opensRecto; else errors.push('Opening on a recto must be on or off.'); }
  if ('opensVerso' in input && OVERRIDE_KEYS[level].includes('opensVerso')) { if (typeof input.opensVerso === 'boolean') override.opensVerso = input.opensVerso; else errors.push('Opening on a verso must be on or off.'); }
  if (override.opensRecto === true && override.opensVerso === true) errors.push('A piece cannot open on both a recto and a verso.');
  if ('headText' in input && OVERRIDE_KEYS[level].includes('headText')) {
    const text = typeof input.headText === 'string' ? input.headText.trim() : null;
    // A line break would end the TeX argument it is set in and stop the build.
    if (text && text.length <= 120 && !/[\u0000-\u001f\u007f]/.test(text)) override.headText = text;
    else errors.push('The running-head text must be 1 to 120 characters on one line.');
  }
  return { override: errors.length || !Object.keys(override).length ? null : override, errors };
}

/**
 * Validates a map of overrides, keyed by section folder or node id, in a
 * stable key order so the profile hash does not depend on insertion order.
 *
 * @param {'section' | 'node'} level
 * @param {unknown} input
 * @param {{ lenient: boolean }} options  Lenient drops an invalid entry instead of reporting it.
 * @returns {{ overrides: Record<string, LayoutOverride>, errors: string[] }}
 */
function validateOverrides(level, input, { lenient }) {
  const overrides = {}; const errors = [];
  if (input === undefined || input === null) return { overrides, errors };
  if (typeof input !== 'object' || Array.isArray(input)) return { overrides, errors: lenient ? [] : [`${level === 'node' ? 'Piece' : 'Section'} overrides must be an object.`] };
  const pattern = level === 'node' ? NODE_KEY : SECTION_KEY;
  for (const key of Object.keys(input).sort()) {
    if (!pattern.test(key)) { if (!lenient) errors.push(`“${key}” does not name a ${level === 'node' ? 'piece' : 'section'}.`); continue; }
    const { override, errors: found } = validateOverride(level, input[key]);
    if (override) overrides[key] = override;
    else if (!lenient) errors.push(...found.map((message) => `${level === 'node' ? 'Piece' : 'Section'} “${key}”: ${message}`));
  }
  return { overrides, errors };
}

/**
 * Validates the book-level settings only.
 *
 * @param {object} input
 * @returns {{ design: object | null, errors: string[] }}
 */
function validateBook(input) {
  const errors = []; const design = { margins: {} };
  /** Validates and collects a field from the submitted book settings. */
  const take = (result, assign) => (result.error ? errors.push(result.error) : assign(result.value));
  for (const [key, rule] of Object.entries(rules)) {
    // Leading inherits 1.3 x the base size actually in force; the size is validated before it (rule order).
    const fallback = key === 'leading' && design.fontSize ? houseLeading(points(design.fontSize)) : DESIGN_DEFAULTS[key];
    take(rule(input[key] ?? fallback), (value) => { design[key] = value; });
  }
  // Margins inherit the house proportions of the trim actually in force.
  const proportional = marginsForTrim(design.trimSize);
  for (const side of ['top', 'bottom', 'inner', 'outer']) take(margin(side, input.margins?.[side] ?? proportional[side]), (value) => { design.margins[side] = value; });
  if (!errors.length && points(design.leading) < points(design.fontSize)) errors.push('Leading cannot be smaller than the body size.');
  // Stored only when not standard, so a book that never sets it keeps its design hash.
  const opening = input.movementOpening ?? 'standard';
  if (!MOVEMENT_OPENINGS.includes(opening)) errors.push(`Movement opening must be one of ${MOVEMENT_OPENINGS.join(', ')}.`);
  else if (opening !== 'standard') design.movementOpening = opening;
  return { design: errors.length ? null : design, errors };
}

/**
 * Adds non-empty override maps to a validated book profile.
 *
 * @param {object} design
 * @param {Record<string, LayoutOverride>} sections
 * @param {Record<string, LayoutOverride>} nodes
 * @returns {object}
 */
function withOverrides(design, sections, nodes) {
  return { ...design, ...(Object.keys(sections).length ? { sections } : {}), ...(Object.keys(nodes).length ? { nodes } : {}) };
}

/**
 * Strict: what an author saves must be wholly valid, overrides included.
 *
 * @param {object} [input]
 * @returns {{ design: object | null, errors: string[] }}
 */
export function validateDesign(input = {}) {
  const book = validateBook(input);
  const sections = validateOverrides('section', input.sections, { lenient: false });
  const nodes = validateOverrides('node', input.nodes, { lenient: false });
  const errors = [...book.errors, ...sections.errors, ...nodes.errors];
  return { design: errors.length ? null : withOverrides(book.design, sections.overrides, nodes.overrides), errors };
}

/**
 * Lenient: a stored profile with an invalid book value falls back to the
 * book defaults, and an invalid override is dropped on its own, so one bad
 * override never resets the rest of the profile.
 *
 * @param {object | null | undefined} input
 * @returns {object}
 */
export function normalizeDesign(input) {
  const source = input || {};
  const book = validateBook(source).design || validateBook({}).design;
  return withOverrides(book, validateOverrides('section', source.sections, { lenient: true }).overrides, validateOverrides('node', source.nodes, { lenient: true }).overrides);
}

/**
 * The settings in force for one piece, and where its type size comes from.
 *
 * @param {object} design  A profile; normalized here.
 * @param {{ sectionKey?: string | null, nodeId?: string | null }} [target]
 * @returns {{
 *   fontSize: string, leading: string, sizeFrom: 'book' | 'section' | 'element',
 *   nodeOpensRecto: boolean | undefined, sectionOpensRecto: boolean | undefined,
 *   headText: string | null,
 * }}  `opensRecto` is returned per level because whether a section's setting
 *   applies depends on whether the piece opens that section, which the caller knows.
 */
export function resolveLayout(design, { sectionKey = null, nodeId = null } = {}) {
  const profile = normalizeDesign(design);
  // Own keys only: a folder named `constructor` must not find an inherited property.
  /** Checks whether the narrower layout supplies its own override. */
  const own = (map, key) => (key && map && Object.hasOwn(map, key) ? map[key] : undefined);
  const section = own(profile.sections, sectionKey);
  const node = own(profile.nodes, nodeId);
  const [sized, sizeFrom] = node?.fontSize ? [node, 'element'] : section?.fontSize ? [section, 'section'] : [profile, 'book'];
  return {
    fontSize: sized.fontSize, leading: sized.leading, sizeFrom,
    nodeOpensRecto: node?.opensRecto, nodeOpensVerso: node?.opensVerso === true, sectionOpensRecto: section?.opensRecto,
    headText: section?.headText ?? null,
  };
}
/** Hashes the canonical publishing design configuration. */
export const designHash = (design) => createHash('sha256').update(JSON.stringify({ house: HOUSE_DIGEST, design: normalizeDesign(design) }), 'utf8').digest('hex').slice(0, 16);

/**
 * The edition overrides to store for a validated effective design: only the
 * values that differ from what the house gives for this trim and size, plus
 * any value the book had already stored (so a saved value is never silently
 * returned to the house, and a later house change cannot move it).
 *
 * @param {object} design  A validated effective design (`validateDesign(...).design`).
 * @param {object | null} stored  The book's raw stored profile, or `null` when none was saved.
 * @returns {object}  A profile that, normalized, equals `design`.
 */
export function designOverrides(design, stored) {
  const had = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const house = { ...DESIGN_DEFAULTS, margins: marginsForTrim(design.trimSize), leading: houseLeading(points(design.fontSize)) };
  const overrides = {};
  for (const key of Object.keys(rules)) if (Object.hasOwn(had, key) || design[key] !== house[key]) overrides[key] = design[key];
  const margins = {};
  for (const side of ['top', 'bottom', 'inner', 'outer']) if ((had.margins && Object.hasOwn(had.margins, side)) || design.margins[side] !== house.margins[side]) margins[side] = design.margins[side];
  if (Object.keys(margins).length) overrides.margins = margins;
  if (design.movementOpening) overrides.movementOpening = design.movementOpening;
  if (design.sections) overrides.sections = design.sections;
  if (design.nodes) overrides.nodes = design.nodes;
  return overrides;
}

// The book document skeleton for a profile; the body replaces %TEXGRAPH-BODY%.
// House faces load by path from the vendored fonts; an edition third family that
// is missing from the system falls back to Latin Modern and says so in the log.
// Sizes of headings, notes and folios are relative to the base size S (house
// scale); paragraph indent is 1em; prose is justified with controlled
// hyphenation and widow and orphan control; verse lines are ragged and
// unhyphenated (see COMPOSITION_MACROS in book-assembler.mjs).
/**
 * Builds the LuaLaTeX document for a book's effective design.
 *
 * @param {object} design  A profile; normalized here (house defaults fill what the book did not set).
 * @param {{ title?: string }} [options]  `title` is the verso running head when the profile sets none.
 * @returns {string}  A document containing `%TEXGRAPH-BODY%` where the assembled text goes.
 */
export function designDocument(design, { title = '' } = {}) {
  const profile = normalizeDesign(design);
  const [width, height] = TRIM_SIZES.get(profile.trimSize);
  const { top, bottom, inner, outer } = profile.margins;
  const size = points(profile.fontSize); const lead = points(profile.leading);
  const classSize = size < 10.5 ? '10pt' : size < 11.5 ? '11pt' : '12pt';
  const { scale } = HOUSE.typography;
  /** A size and leading at a house scale of the base, in points to one decimal. */
  const scaled = (role) => `{${Number((scale[role].default * size).toFixed(1))}pt}{${Number((scale[role].default * lead).toFixed(1))}pt}`;
  /** Resolves the stored head-title choice for this configuration. */
  const head = (content) => (profile.runningHeads ? `\\hfil{\\tgdisplay\\footnotesize ${content}}\\hfil` : '\\hfil');
  const foot = profile.folios ? '\\hfil{\\footnotesize\\thepage}\\hfil' : '\\hfil';
  title = profile.headTitle || title;
  return String.raw`\documentclass[${classSize},twoside]{article}
\usepackage[paperwidth=${width},paperheight=${height},top=${top},bottom=${bottom},inner=${inner},outer=${outer}]{geometry}
\raggedbottom
\usepackage{fontspec}
\usepackage{microtype}
${fontPreamble(profile.bodyFont)}
\makeatletter
\renewcommand\normalsize{\@setfontsize\normalsize{${profile.fontSize}}{${profile.leading}}}
\renewcommand\footnotesize{\@setfontsize\footnotesize${scaled('footnotes')}}
% A size at a multiple of the type size in force, so section and piece sizes carry their headings with them.
\newcommand\tgscale[1]{\fontsize{\strip@pt\dimexpr#1\dimexpr\f@size pt\relax\relax}{\strip@pt\dimexpr#1\dimexpr\f@baselineskip\relax\relax}\selectfont}
\renewcommand\section{\@startsection{section}{1}{\z@}{2\baselineskip plus .3\baselineskip minus .1\baselineskip}{\baselineskip}{\raggedright\tgdisplay\tgscale{${scale.poemTitle.default}}}}
\renewcommand\subsection{\@startsection{subsection}{2}{\z@}{1.5\baselineskip plus .2\baselineskip minus .1\baselineskip}{.5\baselineskip}{\raggedright\tgdisplay\tgscale{${scale.movementHeading.default}}}}
\def\ps@texgraph{\let\@mkboth\@gobbletwo\def\@evenhead{${head(escapeTeX(title))}}\def\@oddhead{${head('\\rightmark')}}\def\@evenfoot{${foot}}\def\@oddfoot{${foot}}}
% Openings of poems and pieces carry no running head, only the folio.
\def\ps@tgopen{\ps@texgraph\def\@evenhead{\hfil}\def\@oddhead{\hfil}}
\makeatother
\pagestyle{texgraph}
\clubpenalty=10000 \widowpenalty=10000 \displaywidowpenalty=10000 \brokenpenalty=10000
\doublehyphendemerits=30000 \finalhyphendemerits=30000 \lefthyphenmin=3 \righthyphenmin=3
\tolerance=800 \emergencystretch=2em
\begin{document}
\normalsize
\setlength\parindent{${HOUSE.typography.paragraphIndent}}
%TEXGRAPH-BODY%
\end{document}
`;
}
