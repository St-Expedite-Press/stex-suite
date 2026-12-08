# St. Expedite Press — Canonical House Style & Composition Standard

**Version 1.1. Format-independent specification.** This is the owner's
canonical text, adopted on 2026-12-01 as Frige's house defaults
([D-037](../program/DECISIONS.md)). The machine-readable configuration in
§XVI is implemented as `apps/frige/house/st-expedite-press.v1.json`.
Where the two differ, this text governs, and the configuration is corrected.

## I. Governing aesthetic

The governing aesthetic of St. Expedite Press is **Modernist Private Press
Classicism**: an independent literary press descended from the private press
tradition, incorporating historical typography, modernist literary
architecture and Franco-Louisianais institutional identity.

Publications shall appear historically conscious without becoming
antiquarian reproductions. Their distinction shall arise from proportion,
typography, restraint, material specificity and editorial intelligence.

The governing principles are:

- Classical typography, modernist composition, contemporary production.
- Proportion rather than fixed dimensions.
- Architectural white space rather than mechanical uniformity.
- Authorial authority rather than automated normalization.
- Institutional coherence without aesthetic homogeneity.
- Historical character without simulated antiquity.

The house style shall constitute a compositional grammar rather than a fixed
template.

## II. Typographic constitution

The press shall maintain two permanent institutional type families, with
provision for one additional type family selected at the edition level.

- **Source Serif 4**: the primary text face, for prose, verse, apparatus and
  editorial material.
- **IM Fell English SC**: the institutional display face, for titles,
  literary divisions and ceremonial typography.
- **Third typeface**: the variable edition typeface, selected according to
  the historical, literary or visual constitution of the individual
  publication.

| Application | Default assignment |
| --- | --- |
| Body prose | Source Serif 4 |
| Verse | Source Serif 4 |
| Display titles | IM Fell English SC |
| Literary headings | IM Fell English SC |
| Editorial headings | Source Serif 4 Semibold/Bold |
| Epigraphs | Source Serif 4 Italic |
| Dedications | Source Serif 4 Italic |
| Imprint | IM Fell English SC |
| Bibliographic apparatus | Source Serif 4 |
| Specialized typography | Optional third family |

The third typeface may assume a display, textual, documentary or ornamental
function. It may replace the default face within a particular semantic role,
provided the substitution is consistent throughout the edition. It may be
selected for historical correspondence, multilingual composition, facsimile
material, mathematical notation, experimental literature or a distinctive
edition identity.

No publication shall ordinarily employ more than three principal type
families. Weights, italics and authentic small-cap variants within a family
do not constitute additional families.

Artificial small capitals, synthetic italics, artificial condensation and
arbitrary font substitution are prohibited. Sans-serif faces may be
introduced through the third-family provision where justified by the
edition.

## III. Format-independent page geometry

The house style shall not prescribe a universal trim size. Every edition
shall establish its geometry through proportional relationships between the
page, text block, margins, typography and white space. The 5.5 × 8.5-inch
format of *Les Fièvres et les Humeurs* shall serve as the reference
configuration, not as a mandatory format.

| Variable | Meaning |
| --- | --- |
| W | Trim width |
| H | Trim height |
| M_i | Inner margin |
| M_o | Outer margin |
| M_t | Upper margin |
| M_b | Lower margin |
| T_w | Text-block width |
| T_h | Text-block height |
| S | Base type size |
| L | Baseline interval |

The default proportional geometry shall be M_i = 0.164W, M_o = 0.136W,
M_t = 0.100H and M_b = 0.129H. Consequently T_w = W − M_i − M_o and
T_h = H − M_t − M_b. These ratios establish the initial geometry. They may
be adjusted for binding method, page count, line length, literary form and
optical balance.

At the reference trim of 5.5 × 8.5 in, the text block is 3.85 × 6.55 in,
the inner margin 0.90 in, the outer 0.75 in, the upper 0.85 in and the
lower 1.10 in.

The inner margin shall accommodate the binding. The lower margin shall
ordinarily exceed the upper margin. Facing pages shall employ mirrored
geometry. The text block shall remain optically coherent across different
formats. Extreme aspect ratios shall trigger recomposition rather than
mechanical stretching.

## IV. Typographic scale and rhythm

Typography shall be determined by reading conditions and textual measure,
not by indiscriminate scaling with page dimensions. The base type size S
shall be selected for each edition. All subordinate and superordinate
typographic roles shall derive from it.

| Semantic role | Relative scale |
| --- | --- |
| Principal book title | 2.2–3.0 × S |
| Major division | 1.5–2.0 × S |
| Editorial heading | 1.4–1.8 × S |
| Poem title | 1.15–1.45 × S |
| Movement heading | 1.0–1.25 × S |
| Body prose | 1.0 × S |
| Verse | 1.0–1.1 × S |
| Epigraph | 0.9–1.0 × S |
| Dedication | 0.9–1.0 × S |
| Copyright | 0.75–0.85 × S |
| Footnotes | 0.75–0.85 × S |
| Folios | 0.75–0.85 × S |

The baseline interval shall ordinarily be L = 1.25S to 1.35S. Paragraph
indentation shall ordinarily equal one em. Vertical spacing shall derive
from fractions or multiples of the baseline interval. Continuous prose
should ordinarily maintain a measure of approximately 55–75 characters per
line. Verse shall be governed instead by authorial lineation.

A larger book does not necessarily require larger type. A smaller book does
not necessarily justify smaller type. Readability takes precedence over
geometric similarity.

## V. Title-page architecture

The title page shall function as an institutional frontispiece rather than a
commercial advertisement. It shall ordinarily employ a single vertical axis
and four compositional registers.

| Register | Relative vertical position |
| --- | --- |
| Institutional presentation | Upper 10–20% |
| Title and subtitle | Upper-middle 25–50% |
| Authorial attribution | Middle 50–65% |
| Device and imprint | Lower 75–95% |

These positions are compositional zones, not absolute coordinates. The
institutional presentation line shall remain subordinate to the title.
Subtitles shall be typographically distinct. Author names shall appear
without unnecessary honorifics or qualifications. Conjunctions, articles
and connective elements may be reduced in scale to establish internal
hierarchy.

The press device shall occupy the lower register, followed by the
institutional name and geographical designation. *Nouvelle-Orléans* shall be
preferred on ceremonial pages; *New Orleans, Louisiana* shall be used in
legal and bibliographic apparatus.

## VI. Front matter

The press shall distinguish ceremonial, legal and literary front matter.

| Element | Composition |
| --- | --- |
| Half-title | Optional; title alone |
| Title page | Recto, centered |
| Copyright | Verso, left-aligned |
| Dedication | Recto, centered, italic |
| General epigraph | Independent page |
| Preface | Editorial prose typography |
| Apologia | Literary display typography |
| Section epigraph | Facing the section opening |
| Contents | Where structurally necessary |

Blank versos shall be permitted where they establish meaningful separation
between literary elements. Dedications shall ordinarily occupy the optical
center of the page and shall not carry a heading identifying them as
dedications. Epigraphs shall ordinarily be italicized, with attribution
separated from the quotation and aligned toward its right-hand boundary.
The placement of isolated literary elements shall derive from the optical
center and proportional page zones rather than fixed distances from the
upper edge.

## VII. Hierarchy of literary elements

Editorial architecture shall remain distinct from literary architecture:
the editorial register (*Preface*), the literary register (*A P O L O G I
A*), the titular register (*Variations on a Natural Woman*, with its
subtitle) and the movement register (*I: Andante con Moto*).

Editorial headings such as *Preface*, *Introduction* and *Notes* may employ
heavier weights of the primary text family. Literary headings shall
ordinarily employ IM Fell English SC or the edition-specific third family.
Subordinate movements shall employ Roman numerals where appropriate.
Musical architecture, tempo markings, keys and movement designations shall
be preserved as substantive literary information. Heading levels shall be
defined semantically before their visual realization. A heading's
appearance shall follow its literary function rather than its position in
an arbitrary numerical hierarchy.

## VIII. Composition of verse

Verse shall receive priority over mechanical page uniformity. Authorial
lineation, indentation, stanza division, refrains, repetitions and
variations shall be preserved. Verse shall not ordinarily be justified.

Individual poems should begin on new pages; major sequences should begin on
rectos. Exceptions may be made where the sequence depends upon continuity or
juxtaposition. Long lines shall receive hanging continuations where
necessary rather than arbitrary relineation. Where a substantial portion of
a work cannot be accommodated by the selected measure, the edition geometry
shall be reconsidered. Running heads shall be suppressed on ceremonial
pages and major poem openings. A short poem may inhabit an otherwise empty
page. It shall not be enlarged merely to occupy available space.

The hierarchy of accommodation shall be:

1. Preserve authorial lineation.
2. Adjust text-block geometry.
3. Adjust typographic measure.
4. Reconsider trim format.
5. Introduce controlled hanging continuations.

The literary object shall determine the page where necessary, rather than
the page determining the literary object.

## IX. Composition of prose

Prose shall ordinarily be justified, with controlled hyphenation and careful
attention to typographic color. The first paragraph following a heading
should ordinarily be unindented. Succeeding paragraphs should be indented.
Additional paragraph spacing shall be reserved for meaningful rhetorical
divisions. Widows, orphans, conspicuous rivers, excessive consecutive
hyphenation and visibly uneven word spacing shall be corrected during
proofing. The compositor shall prefer adjustments to composition over
alterations to the author's language.

## X. Editorial orthography

The press shall employ a conservative literary orthography without imposing
artificial uniformity upon its authors.

| Element | House convention |
| --- | --- |
| Quotation marks | Curly double; single when nested |
| Em dash | Closed, without surrounding spaces |
| Ellipsis | Single typographic character |
| Historical dates | 26 April 1823 |
| Roman numerals | Movements and major divisions |
| Foreign phrases | Italic where appropriate |
| Diacritics | Preserved |
| Ampersand | Permitted in literary usage |
| Book titles | Italic |
| Poem titles in prose | Quotation marks |

American spelling shall constitute the institutional default. British,
historical and regional spelling shall be preserved where authorially
significant. The press shall distinguish between an error and an
irregularity. An irregularity may constitute style; an error does not.

## XI. Institutional device and ornament

The existing avian device accompanied by two stars shall constitute the
principal printer's mark of St. Expedite Press. Its internal proportions,
orientation and composition shall remain fixed. Its rendered size shall be
relative to the text block or the surrounding typographic scale rather than
to an absolute physical measurement. On title pages, a recommended starting
width is 12–18% of the text-block width. Colophons may employ a smaller or
comparable rendering according to composition. The device shall ordinarily
appear in monochrome. Secondary ornaments, historical devices and
edition-specific illustrations may be introduced where structurally or
symbolically justified. Ornament shall never be introduced simply to occupy
empty space.

## XII. Institutional color and material

Printer's Black `#24221F`, Natural Ivory `#F1ECDF` and Paper White
`#FFFFFF`. Literary interiors shall ordinarily be monochrome. Natural white
and warm ivory shall constitute the preferred paper registers. The digital
color values are representative, not calibrated ink or paper
specifications. Physical black text should ordinarily be produced using
black ink rather than composite process color. Covers, broadsides,
periodicals, illustrated editions and special publications may operate
under independent chromatic systems. Paper, binding, surface texture and
printing method shall be edition-level properties.

## XIII. Copyright and bibliographic apparatus

Copyright pages shall be sober, compact and free of promotional language.
Their standard sequence shall comprise:

- copyright ownership;
- rights statement;
- edition statement;
- country of manufacture;
- institutional address;
- website;
- ISBN.

Translations shall identify their translators. Historical reprints shall
identify their source editions. Material editorial interventions shall be
disclosed. ISBNs shall be verified against the registered edition and their
check digits before production. Bibliographic apparatus shall derive its
typography from the base scale while retaining sufficient physical
legibility.

## XIV. The colophon

The colophon shall constitute a distinctive feature of every substantial St.
Expedite Press publication. It shall document the material and technical
constitution of the edition rather than merely repeat the copyright page.
For example:

> This book was set in Source Serif 4, with headings and ornaments in IM
> Fell English SC. Additional typography, where employed, is identified
> according to its family and function. It was typeset in LuaLaTeX from a
> unified source, without reflow or template substitution. The page is 5.5
> by 8.5 inches. Printed and bound in the United States. This edition was
> designed and prepared for St. Expedite Press. No algorithms were granted
> editorial authority.

The colophon shall be generated from verified edition metadata. Typeface
names, dimensions, production methods, printing locations and editorial
declarations must accurately reflect the individual publication. The
declaration "No algorithms were granted editorial authority." shall remain a
standing institutional statement wherever it accurately describes the
production process.

## XV. Digital production and abstraction

LuaLaTeX shall remain the preferred composition engine. Each edition shall
derive from a unified, version-controlled source containing textual
content, structural divisions, metadata and typographic directives. The
house style shall be implemented within Frige and TexGraph as a system of
inherited semantic properties, rather than a collection of static page
templates. The layers are:

1. **Institutional constitution:** fonts, device, imprint, orthography and
   editorial principles.
2. **Edition configuration:** trim, geometry, third font, paper, binding
   and scale.
3. **Structural roles:** titles, sections, poems and apparatus.
4. **Authorial properties:** language, lineation, rhythm and irregularity.
5. **Composition engine:** LuaLaTeX, pagination and validation.
6. **Edition output:** a human-reviewed, print-ready publication.

Institutional properties shall be inherited automatically. Edition
properties shall be configurable. Structural properties shall determine the
semantic function of elements. Authorial properties shall be protected
against silent alteration.

## XVI. Machine-readable house specification

The canonical configuration is implemented as
`apps/frige/house/st-expedite-press.v1.json`
(`stex.frige.house-style.v1`). It is deliberately independent of any
particular trim size.

## XVII. Authority and exception handling

| Classification | Meaning |
| --- | --- |
| Invariant | Institutional identity and authorial protection |
| Default | Inherited unless explicitly overridden |
| Variable | Determined independently for each edition |
| Exception | Deliberate departure requiring editorial justification |

The institutional device, protected authorial content and accurate
production declarations shall be treated as invariants. Typography
assignments, margin proportions, paragraph treatment and compositional
conventions shall constitute defaults. Trim dimensions, supplemental
typography, paper, binding, base type size and cover design shall
constitute edition variables. Exceptions shall be documented rather than
prohibited outright. The press must retain the capacity to publish
experimental literature, archival facsimiles, illustrated works and
formally unconventional texts.

## XVIII. Aesthetic prohibitions

The press shall ordinarily avoid oversized author names, promotional
typography, gratuitous ornament, excessive font variation, simulated
parchment, indiscriminate centering, faux-letterpress distressing and
generic decorative borders. Historical character shall arise from actual
typographic traditions and material decisions rather than simulated age.
Institutional coherence shall not require every publication to resemble
every other publication.

## XIX. Production validation: the edition acceptance checklist

1. Trim and binding geometry verified.
2. Text measure and baseline rhythm verified.
3. No more than three principal type families.
4. Authorial lineation and indentation preserved.
5. Heading hierarchy consistently applied.
6. Front matter and recto/verso relationships verified.
7. Widows, orphans and overflow reviewed.
8. Institutional device correctly rendered.
9. ISBN and bibliographic metadata verified.
10. Colophon accurately reflects production.
11. Fonts embedded and print output validated.
12. Final human editorial approval recorded.

## XX. Institutional character

The house style shall ultimately be recognizable through relationships
rather than repetition:

- the relationship of typography to literature;
- of text to white space;
- of the individual edition to the institutional catalogue;
- of computational production to human editorial authority.

*Les Fièvres et les Humeurs* shall serve as the inaugural reference
edition, but no subsequent publication shall be required to reproduce its
particular dimensions or composition.

**Implementation note.** The proportional margins, relative typographic
scales, title-page zones and device-size ranges are proposed abstractions
rather than measurements recovered from photographs. The architectural
decision is to make the house style an inheritable constitution with
edition-level overrides, including one optional third type family, rather
than a fixed book template.

## Implementation status

Status of the house style in Frige as of 2026-12-01 (D-037). The machine
file is `apps/frige/house/st-expedite-press.v1.json`, validated by
`protocol/frige/house-style.v1.schema.json`; the specification above governs
where they differ.

| Section | State |
| --- | --- |
| II Typographic constitution | Implemented. Source Serif 4 (text) and IM Fell English SC (display) are vendored under the SIL OFL and loaded by path; an edition third family replaces the body face through `bodyFont`. Artificial small capitals, italics and weights are never requested. Roles other than prose, verse, headings, running heads, notes, title page and colophon (epigraph, dedication, apparatus as separate elements) have no manuscript construct to apply to yet. |
| III Geometry | Implemented. Margins are computed from the trim by the house ratios and mirrored; 5.5 × 8.5 in is the default and other trims stay available. Extreme aspect ratios are not detected or recomposed. |
| IV Scale and rhythm | Implemented for the roles Frige can express: poem title 1.3 S, movement heading 1.1 S, notes 0.8 S, title 2.6 S, leading 1.3 S, indent 1 em. Measure (55 to 75 characters) is not checked. |
| V Title page | Implemented as a single centred axis at the four zones' starting positions from the ticket's metadata. The device is not drawn (see XI). |
| VI Front matter | Title page (recto) and copyright (verso) implemented. Not implemented: half-title, dedication, general and section epigraphs, contents, roman-numeral front-matter folios (front pages are unnumbered and the folio continues from the physical page). |
| VII and VIII Literary hierarchy and verse | Implemented: headings by semantic level in the display face, verse ragged and unhyphenated, lineation and indentation preserved, hanging continuations, each piece on a new page, no running head on openings. Major sequences open on a recto only through the existing recto-opener setting. |
| IX Prose | Implemented as document defaults: justified, controlled hyphenation, widow and orphan control, 1 em indent, first paragraph after a heading unindented. Proofing for rivers and uneven spacing is a human step. |
| X Orthography | Not applied to authorial text, by design (D-037). The conventions are recorded in the house file to guide proposals. |
| XI Device and ornament | Not implemented. No avian device with two stars exists in the repository's asset library, and artwork is not invented or redrawn (protected artwork rule). The house file records `device.status: not-vendored`; the title page's lower register holds the imprint alone until the owner supplies the device as an asset. |
| XII Color and material | Recorded in the house file as representative values only. Interiors are monochrome black. |
| XIII Copyright page | Implemented from metadata: copyright, rights, edition, printing country, imprint with legal place, ISBN (check digit verified; an invalid ISBN is withheld). The press address and website are `null` in the house file until the owner supplies them. |
| XIV Colophon | Implemented on whole-book proofs from the actual typeface, trim, engine and the profile's printing location; the standing declaration prints only when `colophonDeclaration` is true. "Without reflow or template substitution" is not claimed because Frige cannot verify it. |
| XV and XVII Inheritance and exceptions | Implemented. Effective design is the house plus a book's saved overrides; the house digest is part of the profile hash. Exceptions are the overrides a book saves; recording an editorial justification for one is not built. |
| XIX Acceptance checklist | Geometry, type families, lineation, fonts embedded (when `pdffonts` is available) and colophon accuracy have checks in the proof and tests. Human editorial approval is not recorded by software. |
| Design panel | Apply and restore actions, front-matter, printing and declaration controls exist. The ticket's title page metadata has no editor yet; it is read from `texgraph/settings.json`. |
