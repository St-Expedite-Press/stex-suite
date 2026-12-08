/**
 * Frige publishing engine source that loads the St. Expedite Press house
 * constitution (D-037) and derives from it the values every book inherits.
 *
 * Ownership: Frige ships the one instance, `apps/frige/house/st-expedite-press.v1.json`,
 * validated by `protocol/frige/house-style.v1.schema.json`. A book's design
 * profile holds only edition overrides; nothing here is ever copied into a book.
 *
 * Failure behaviour: the file is read once at import. A missing or unparsable
 * house file stops the process loudly rather than letting a book build with an
 * invented style. Font paths are validated before they reach TeX, so a
 * checkout location with TeX-active characters fails closed instead of
 * producing a corrupt preamble.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOUSE_DIRECTORY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'house');
const HOUSE_TEXT = readFileSync(path.join(HOUSE_DIRECTORY, 'st-expedite-press.v1.json'), 'utf8');

/** The parsed, frozen house constitution. */
export const HOUSE = Object.freeze(JSON.parse(HOUSE_TEXT));

/** Digest of the house file's parsed content; a house change marks every proof stale. */
export const HOUSE_DIGEST = createHash('sha256').update(JSON.stringify(HOUSE), 'utf8').digest('hex').slice(0, 16);

/** The house text and display family names (the two permanent institutional faces). */
export const HOUSE_TEXT_FAMILY = HOUSE.typography.families.text.name;
export const HOUSE_DISPLAY_FAMILY = HOUSE.typography.families.display.name;

/** Absolute directory of the vendored fonts, with forward slashes as TeX expects. */
export const HOUSE_FONT_DIRECTORY = path.join(HOUSE_DIRECTORY, HOUSE.typography.families.text.directory).replaceAll('\\', '/');

// Characters that would end, comment or expand inside a TeX key-value argument.
const SAFE_PATH = /^[\p{L}\p{N}_ ./:()+-]+$/u;

/**
 * The fonts directory in the form fontspec's `Path` accepts.
 *
 * @returns {string}  Absolute, forward-slashed and ending in `/`.
 * @throws {Error}  When the location holds a character TeX would interpret.
 */
export function fontPath() {
  if (!SAFE_PATH.test(HOUSE_FONT_DIRECTORY)) throw new Error('The Frige house fonts are installed in a path with characters LuaLaTeX cannot take literally; move the installation.');
  return `${HOUSE_FONT_DIRECTORY}/`;
}

/** Formats inches without float noise (0.902, 1.0965). */
const inches = (value) => `${Number(value.toFixed(4))}in`;

/**
 * Margins proportional to a trim, mirrored for facing pages (specification III):
 * inner 0.164W, outer 0.136W, upper 0.100H, lower 0.129H.
 *
 * @param {number} width   Trim width in inches.
 * @param {number} height  Trim height in inches.
 * @returns {{ top: string, bottom: string, inner: string, outer: string }}
 */
export function houseMargins(width, height) {
  const { ratios } = HOUSE.geometry;
  return { top: inches(ratios.top * height), bottom: inches(ratios.bottom * height), inner: inches(ratios.inner * width), outer: inches(ratios.outer * width) };
}

/**
 * The baseline interval for a base size: L = ratio x S, rounded to 0.1pt.
 *
 * @param {number} sizePoints  Base size S in points.
 * @returns {string}  A length in points, such as `14.3pt`.
 */
export function houseLeading(sizePoints) {
  return `${Number((HOUSE.typography.leading.ratio * sizePoints).toFixed(1))}pt`;
}

/** The fontspec file options for the house text face. */
function textFiles() {
  const { files } = HOUSE.typography.families.text;
  return `Path={${fontPath()}},BoldFont=${files.bold},ItalicFont=${files.italic},BoldItalicFont=${files.boldItalic}`;
}

/**
 * The TeX that selects fonts for a book. House faces load by path, never from
 * the system, and TeX is never asked to synthesize a style: a missing italic
 * is a visible font warning, not a slanted roman.
 *
 * `\tgdisplay` is the display face (IM Fell English SC, which has genuine small
 * capitals); `\tgsemibold` the editorial-heading weight; `\tgbodyfontname`
 * records the family actually in use for the colophon.
 *
 * @param {string} bodyFont  The book's body family: the house text face, or an edition third family.
 * @returns {string}  TeX for the preamble.
 */
export function fontPreamble(bodyFont) {
  const text = HOUSE.typography.families.text;
  const display = HOUSE.typography.families.display;
  const lines = [];
  if (bodyFont === text.name) {
    lines.push(`\\setmainfont{${text.files.regular}}[${textFiles()}]`);
    lines.push(`\\newfontfamily\\tgsemibold{${text.files.semibold}}[Path={${fontPath()}}]`);
    lines.push(`\\def\\tgbodyfontname{${text.name}}`);
  } else {
    // An edition third family: installed on the system or replaced by Latin Modern with a trace.
    lines.push(`\\IfFontExistsTF{${bodyFont}}{\\setmainfont{${bodyFont}}\\def\\tgbodyfontname{${bodyFont}}}{\\setmainfont{Latin Modern Roman}\\def\\tgbodyfontname{Latin Modern Roman}\\typeout{TEXGRAPH-FONT-FALLBACK: ${bodyFont}}}`);
    lines.push('\\newcommand\\tgsemibold{\\bfseries}');
  }
  lines.push(`\\newfontfamily\\tgdisplay{${display.files.regular}}[Path={${fontPath()}}]`);
  return lines.join('\n');
}

/**
 * Validates an ISBN-10 or ISBN-13 check digit (specification XIII).
 *
 * @param {unknown} value  Hyphens and spaces are ignored.
 * @returns {string | null}  The digits-only ISBN, or `null` when it is invalid.
 */
export function verifiedIsbn(value) {
  const digits = String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{13}$/.test(digits)) {
    const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? digits : null;
  }
  if (/^\d{9}[\dX]$/.test(digits)) {
    const sum = [...digits].reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0);
    return sum % 11 === 0 ? digits : null;
  }
  return null;
}
