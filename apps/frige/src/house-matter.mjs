/**
 * Frige publishing engine source that composes the house front matter and
 * colophon (D-037; specification sections V, VI, XIII and XIV) as LuaLaTeX.
 *
 * Ownership: Frige. Inputs are the effective design and the settings ticket's
 * `identity` metadata. Nothing is invented: a line prints only when the
 * edition's metadata supplies it, an invalid ISBN is withheld and reported,
 * the press device is never drawn (no device asset is vendored), and the
 * colophon's declaration prints only when the design says it is true.
 *
 * Boundary: every metadata string reaches TeX through `escapeTeX`, so a title
 * cannot inject commands. Front matter occupies exactly two pages (title
 * recto, copyright verso) so the book's first piece keeps its recto parity.
 */
import { TRIM_SIZES } from './lualatex.mjs';
import { escapeTeX } from './book-assembler.mjs';
import { points } from './design-settings.mjs';
import { HOUSE, verifiedIsbn } from './house-style.mjs';

/** A trimmed single-line metadata string of at most `limit` characters, or `''`. */
const text = (value, limit = 240) => (typeof value === 'string' && !/[\u0000-\u001f\u007f]/.test(value) && value.trim().length <= limit ? value.trim() : '');

/**
 * Reads the printable edition metadata from a settings ticket.
 *
 * @param {object | null | undefined} ticket  `texgraph/settings.json`.
 * @returns {{ title: string, subtitle: string, author: string, translator: string, presentation: string, year: string, copyright: string, rights: string, edition: string, isbn: string | null, isbnRejected: boolean }}
 *   `isbn` is digits only and verified; `isbnRejected` is true when one was given but failed its check digit.
 */
export function editionMetadata(ticket) {
  const identity = ticket?.identity && typeof ticket.identity === 'object' ? ticket.identity : {};
  const given = text(identity.isbn, 40);
  const isbn = given ? verifiedIsbn(given) : null;
  return {
    title: text(identity.title, 200), subtitle: text(identity.subtitle, 200), author: text(identity.author, 200),
    translator: text(identity.translator, 200), presentation: text(identity.presentation, 120), year: text(identity.year, 12),
    copyright: text(identity.copyright), rights: text(identity.rights, 400), edition: text(identity.edition, 120),
    isbn, isbnRejected: Boolean(given) && !isbn,
  };
}

/** Whether the house front matter applies: the design allows it and the ticket names a title and an author. */
export const hasFrontMatter = (design, metadata) => Boolean(design.frontMatter && metadata.title && metadata.author);

/** A block positioned at a fraction of the page height, on the single central axis. */
const at = (page, fraction, content) => `\\tgat{${Number((fraction * page.height - page.top).toFixed(1))}pt}{${content}}`;

/**
 * The title page and its copyright verso (two pages).
 *
 * The four registers of specification V sit on one centred axis at the zones'
 * starting fractions of the page height; positions are measured from the top
 * of the text block so margins and trim need no special case.
 *
 * @param {object} design  The effective design.
 * @param {ReturnType<typeof editionMetadata>} metadata
 * @returns {string}  TeX, ending after the verso so the next piece opens on page 3.
 */
export function frontMatterTeX(design, metadata) {
  const [, heightText] = TRIM_SIZES.get(design.trimSize);
  const page = { height: points(heightText), top: points(design.margins.top) };
  const { zones } = HOUSE.titlePage; const { institution } = HOUSE;
  const e = escapeTeX;
  const title = [
    at(page, zones.institutionalPresentation.from + 0.02, metadata.presentation ? `{\\tgdisplay\\tgscale{0.9}${e(metadata.presentation)}\\par}` : ''),
    at(page, zones.titleAndSubtitle.from + 0.02, `{\\tgdisplay\\tgscale{${HOUSE.typography.scale.principalTitle.default}}${e(metadata.title)}\\par}${metadata.subtitle ? `\\vskip .8\\baselineskip{\\itshape\\tgscale{1.15}${e(metadata.subtitle)}\\par}` : ''}`),
    at(page, zones.authorialAttribution.from + 0.05, `{\\tgscale{1.2}${e(metadata.author)}\\par}${metadata.translator ? `\\vskip .5\\baselineskip{\\itshape\\tgscale{0.95}Translated by ${e(metadata.translator)}\\par}` : ''}`),
    // No press device is vendored (assets/README.md), so the lower register holds the imprint alone.
    at(page, zones.deviceAndImprint.from + 0.1, `{\\tgdisplay\\tgscale{1.1}${e(institution.name)}\\par}\\vskip .3\\baselineskip{\\itshape\\tgscale{0.95}${e(institution.place.ceremonial)}\\par}${metadata.year ? `\\vskip .3\\baselineskip{\\tgscale{0.85}${e(metadata.year)}\\par}` : ''}`),
  ].filter((block) => !/\{\}$/.test(block)).join('\n');
  const lines = [
    metadata.copyright, metadata.rights, metadata.edition,
    design.printing && `Printed in ${design.printing}.`,
    `${institution.name}, ${institution.place.legalAndBibliographic}`,
    institution.address, institution.website,
    metadata.isbn && `ISBN ${metadata.isbn}`,
  ].filter(Boolean).map((line) => e(line)).join('\\par\n');
  return String.raw`% house front matter: title page (recto) and copyright (verso)
\clearpage
\thispagestyle{empty}
\begingroup
\newcommand\tgat[2]{\nointerlineskip\vbox to 0pt{\vskip\dimexpr#1-\topskip\relax\vbox{\hsize=\textwidth\centering\parindent=0pt\hyphenpenalty=10000\exhyphenpenalty=10000 #2\par}\vss}}
${title}
\endgroup
\clearpage
\thispagestyle{empty}
\begingroup
\vspace*{\fill}
{\raggedright\parindent=0pt\parskip=.4\baselineskip\tgscale{${HOUSE.typography.scale.copyright.default}}
${lines}\par}
\endgroup
\clearpage
`;
}

/**
 * The colophon, generated from the edition's actual production (specification XIV).
 *
 * The typeface sentence reads `\tgbodyfontname`, set by the preamble to the
 * family that really loaded, so a fallback is reported as such. The page
 * carries a `blank` page-map marker so the compiler's pagination does not
 * attribute it to the last piece.
 *
 * @param {object} design  The effective design.
 * @returns {string}  TeX for one closing page.
 */
export function colophonTeX(design) {
  const [width, height] = TRIM_SIZES.get(design.trimSize).map((value) => Number.parseFloat(value));
  const { institution, colophon, typography } = HOUSE;
  const sentences = [
    `This book was set in \\tgbodyfontname{}, with headings in ${escapeTeX(typography.families.display.name)}.`,
    `It was typeset in ${escapeTeX(HOUSE.production.engine)} from a unified source.`,
    `The page is ${width} by ${height} inches.`,
    design.printing && `Printed and bound in ${escapeTeX(design.printing)}.`,
    `This edition was designed and prepared for ${escapeTeX(colophon.preparedFor || institution.name)}.`,
    design.colophonDeclaration && escapeTeX(colophon.declaration.text),
  ].filter(Boolean).join(' ');
  return String.raw`% house colophon
\clearpage
\thispagestyle{empty}
\null\vfill
\tgblank
{\centering\parindent=0pt\tgscale{0.9}${sentences}\par}
\vfill\null
\clearpage
`;
}
