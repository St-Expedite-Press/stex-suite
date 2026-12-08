/** Pantheon server source that renders Pantheon shell and workspace documents. */
// Editorial pages behind the splash: one shell (masthead, tabs) around each
// page's content. Project data is loaded in the browser from each studio's
// stex.projects.summary.v1 endpoint (protocol/projects); Pantheon stores none.

/** Escapes interpolated text before it reaches a generated HTML page. */
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

/** Renders the knowledge page and its configured or disabled state. */
export function graphPage() {
  return shell({ active: 'graph', title: 'User Graph', scripts: ['/knowledge.js', '/passages.js'], body: `<section class="knowledge-workspace"><h1 class="page-title">User Graph and sources</h1><p id="knowledge-notice" role="status">Loading knowledge…</p><div id="knowledge-content"></div><div id="passages-content"></div></section>` });
}

export const tabs = Object.freeze([
  { id: 'home', label: 'Home', route: '/home/' },
  { id: 'projects', label: 'Projects', route: '/projects/' },
  { id: 'studios', label: 'Studios', route: '/studios/' },
  { id: 'igor', label: 'Igor', route: '/igor/' },
  { id: 'graph', label: 'Graph', route: '/graph/' },
  { id: 'activity', label: 'Activity', route: '/activity/' },
]);

// Display identities; the registry (protocol/applications) stays ASCII and owns state.
export const studios = Object.freeze([
  { id: 'frige', name: 'Frige', descriptor: 'Publishing and typography', emblem: 'frige-emblem', width: 194 },
  { id: 'seaxneat', name: 'Seaxneat', descriptor: 'Software development', emblem: 'seaxneat-emblem', width: 138 },
  { id: 'eostre', name: 'Ēostre', descriptor: 'Visual work and print production', emblem: 'eostre-emblem', width: 199 },
  { id: 'woden', name: 'Woden', descriptor: 'Narrative and story systems', emblem: 'woden-emblem', width: 171 },
]);

const media = '/media/masthead/pantheon-masthead';
// Phones (< 900px) get a 4:1 window of the art; wider screens get the 6.7:1 stripe.
const masthead = `<header class="masthead">
  <div class="masthead-art" aria-hidden="true">
    <picture>
      <source media="(max-width: 899px)" srcset="${media}-still-960w.webp">
      <img class="masthead-still" alt="" width="1920" height="288" fetchpriority="high" decoding="async" src="${media}-still-1920w.webp" srcset="${media}-still-1280w.webp 1280w, ${media}-still-1920w.webp 1920w" sizes="100vw">
    </picture>
    <video class="masthead-motion" muted loop playsinline preload="none" disablepictureinpicture disableremoteplayback tabindex="-1">
      <!-- Codec strings are the encoded profile and level (ffprobe), not guesses. -->
      <source media="(max-width: 899px)" src="${media}-loop-960w.webm" type='video/webm; codecs="av01.0.01M.10"'>
      <source media="(max-width: 899px)" src="${media}-loop-960w.mp4" type='video/mp4; codecs="avc1.64001E"'>
      <source media="(max-width: 1279px)" src="${media}-loop-1280w.webm" type='video/webm; codecs="av01.0.01M.10"'>
      <source media="(max-width: 1279px)" src="${media}-loop-1280w.mp4" type='video/mp4; codecs="avc1.64001E"'>
      <source src="${media}-loop-1920w.webm" type='video/webm; codecs="av01.0.04M.10"'>
      <source src="${media}-loop-1920w.mp4" type='video/mp4; codecs="avc1.64001F"'>
    </video>
  </div>
  <a class="masthead-brand" href="/home/">
    <span class="stex-emblem" aria-hidden="true"></span>
    <span class="stex-wordmark masthead-wordmark"><span class="stex-wordmark__org"><abbr title="St. Expedite Press">STEX</abbr></span> <span class="stex-wordmark__name">Pantheon</span></span>
  </a>
</header>`;

/**
 * The shared model-configuration screen ("The Company", Wave 4a). It is a
 * utility destination, not a primary tab: it sits beside the approved tab list
 * and never joins or reorders it. Igor's renderer serves the screen; Pantheon
 * only links to it and composes the page (see directorPage).
 * @type {Readonly<{ id: 'company', label: string, route: string, description: string }>}
 */
export const companyLink = Object.freeze({ id: 'company', label: 'Company', route: '/igor/team', description: 'model configuration' });

/**
 * The global navigation bar: the primary tabs, then the labelled Company
 * utility link, then the masthead motion toggle (hidden until motion.js needs it).
 * At most one entry carries aria-current, so a page never claims two locations.
 * @param {string} active A tab id, or `companyLink.id` on the Company screen.
 * @param {boolean} [instrumental] Instrumental pages also get a phone menu button (hidden until
 *   shell-menu.js enhances it; without script the list stays visible). It names the current destination
 *   and carries no aria-current, so a page still claims one location.
 * @returns {string} Trusted HTML; every value interpolated here is a constant.
 */
function navigation(active, instrumental = false) {
  const items = tabs.map((tab) => `<li><a href="${tab.route}"${tab.id === active ? ' aria-current="page"' : ''}>${tab.label}</a></li>`).join('');
  // The hidden suffix gives screen readers the purpose; the accessible name still starts with the visible label.
  const company = `<a class="utility-link" href="${companyLink.route}"${active === companyLink.id ? ' aria-current="page"' : ''}>${companyLink.label}<span class="stex-visually-hidden"> — ${companyLink.description}</span></a>`;
  const current = active === companyLink.id ? companyLink.label : tabs.find((tab) => tab.id === active)?.label ?? '';
  const menu = instrumental ? `<button class="tabs-menu" type="button" hidden aria-expanded="false" aria-controls="pantheon-menu"><span class="stex-visually-hidden">Pantheon menu: </span><span class="tabs-menu__current">${current}</span></button>` : '';
  return `<nav class="tabs" aria-label="Pantheon">${menu}<ul${instrumental ? ' id="pantheon-menu"' : ''}>${items}</ul>${company}<button class="motion-toggle" type="button" hidden>Pause motion</button></nav>`;
}

/** Wraps a Pantheon page in the common navigation and document structure. */
export function shell({ active, title, body, scripts = [], styles = [], app = 'pantheon', instrumental = false, contentClass = 'page', skipTarget = 'main', contentTag = 'main', canvas = !instrumental }) {
  const pageScripts = ['/shell.js', ...(instrumental ? ['/shell-menu.js'] : []), ...scripts].map((src) => `<script type="module" src="${src}"></script>`).join('');
  return `<!doctype html>
<html lang="en" data-stex-app="${escape(app)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} · STEX Pantheon</title>
  <meta name="theme-color" content="#0B1518">
  <link rel="icon" href="/design-system/brand/pantheon-favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/design-system/src/stex.css">
  <link rel="stylesheet" href="/shell.css">
  ${styles.map((href) => `<link rel="stylesheet" href="${escape(href)}">`).join('')}
  ${pageScripts}
</head>
<body class="shell${instrumental ? ' platform-instrumental' : ''}${canvas ? ' stex-canvas' : ''}">
  <a class="skip-link" href="#${escape(skipTarget)}">Skip to content</a>
  ${instrumental ? '<header class="masthead platform-compact"><a class="masthead-brand" href="/home/"><span class="stex-emblem" aria-hidden="true"></span><span>Pantheon</span></a></header>' : masthead}
  ${navigation(active, instrumental)}
  <${contentTag} class="${escape(contentClass)}" id="main">
${body}
  </${contentTag}>
</body>
</html>`;
}

/** Renders the platform-owned Seaxneat entry with its build assets. */
export function developmentPage() {
  return shell({ active: 'studios', title: 'Website workspace', app: 'seaxneat',
    scripts: ['/workspace-assets/seaxneat.js'], styles: ['/workspace-assets/seaxneat.css'],
    body: '<div id="development-workspace"></div><noscript><p>The website workspace needs JavaScript to operate the Seaxneat engine.</p></noscript>',
  });
}

/** Composes the Frige library or workstation in the platform shell. */
export function publishingPage(fragment, workstation = false) {
  return shell({ active: 'studios', title: workstation ? 'Publishing workspace' : 'Book projects', app: 'frige',
    instrumental: workstation, contentClass: workstation ? 'platform-workspace frige-workstation' : 'page frige-lobby', skipTarget: workstation ? 'conversation' : 'main',
    scripts: workstation ? ['/frige/workspace.js', '/frige/app.js'] : ['/frige/lobby.js'],
    styles: [workstation ? '/frige/style.css' : '/frige/lobby.css'], body: fragment,
  });
}

/**
 * The composed Igor page. Pantheon renders only the shell and a loading status;
 * igor-interface.js then loads Igor's own renderer over stex.igor.interface.v1,
 * and that renderer chooses what to show from the URL (conversations, or the
 * Company screen at /igor/team). If Igor is unavailable the status is replaced
 * by an honest unavailable message; Pantheon never imitates either screen.
 * @param {{ view?: 'conversations' | 'company' }} [options] Which shell location
 *   to mark current: the Igor tab, or the Company utility link.
 * @returns {string} The page HTML.
 */
export function directorPage({ view = 'conversations' } = {}) {
  const company = view === 'company';
  return shell({ active: company ? companyLink.id : 'igor', title: company ? 'Company' : 'Igor', instrumental: true, contentTag: 'div', contentClass: 'platform-workspace',
    scripts: ['/igor-interface.js'], body: `<div id="root" data-stex-composed="true"><p class="page" role="status">${company ? 'Opening the company…' : 'Opening Igor…'}</p></div>`,
  });
}

/** Builds the studio image markup from approved derivatives. */
const emblemImage = (studio) => `<img class="studio-emblem" alt="" width="${studio.width}" height="64" loading="lazy" src="/media/studios/${studio.emblem}-${studio.width}w.webp" srcset="/media/studios/${studio.emblem}-${studio.width}w.webp 1x, /media/studios/${studio.emblem}-${studio.width * 2}w.webp 2x">`;

// Studio entries carry their real registry state. Project counts are filled in
// by projects.js from the studios' summaries.
/** Renders the studio entries from the application registry. */
function studioList(applications, { counts = false } = {}) {
  const entries = studios.map((studio) => {
    const application = applications.find((entry) => entry.id === studio.id);
    const deferred = application?.state !== 'active';
    return `<li data-stex-app="${studio.id}"><a class="studio-card" href="/${studio.id}/">
      ${emblemImage(studio)}
      <span class="studio-name">${escape(studio.name)}</span>
      <span class="studio-descriptor">${escape(studio.descriptor)}</span>
      <span class="studio-state">${deferred ? 'Planned' : 'Open'}${counts && !deferred ? ` · <span data-project-count="${studio.id}">counting projects</span>` : ''}</span>
    </a></li>`;
  }).join('\n');
  return `<ul class="studio-cards">${entries}</ul>`;
}

const noscript = '<noscript><p class="stex-meta">Project lists need JavaScript; the studios above still open.</p></noscript>';

/**
 * Renders the opt-in picker with separate live states for projects and conversations.
 * @param {{ frigeActive: boolean }} options Whether this host mounts Frige.
 * @returns {string} The shared-shell document.
 */
export function pickerPage({ frigeActive }) {
  return shell({ active: 'home', title: 'Projects and conversations', scripts: ['/picker.js'], styles: ['/picker.css'], body: `
    <header class="picker-heading">
      <h1 class="page-title">Projects and conversations</h1>
      <div class="picker-actions">
        <a class="stex-button stex-button--primary" href="/igor/new">New conversation</a>
        <a class="stex-button stex-button--secondary" href="/command-center/">Command center</a>
      </div>
    </header>
    <noscript><p class="stex-meta">Enable JavaScript to list your projects and recent conversations.</p></noscript>
    <div class="picker-lists" data-picker data-frige-active="${frigeActive}">
      <section aria-labelledby="picker-projects-title" data-picker-projects>
        <h2 class="section-title" id="picker-projects-title" tabindex="-1">Projects</h2>
        <p class="stex-meta" role="status" data-picker-status></p>
        <ul class="project-list" data-picker-rows hidden></ul>
        <button class="stex-button stex-button--secondary" type="button" data-picker-retry hidden>Retry projects</button>
      </section>
      <section aria-labelledby="picker-conversations-title" data-picker-conversations>
        <h2 class="section-title" id="picker-conversations-title" tabindex="-1">Recent conversations</h2>
        <p class="stex-meta" role="status" data-picker-status></p>
        <ul class="project-list" data-picker-rows hidden></ul>
        <button class="stex-button stex-button--secondary" type="button" data-picker-retry hidden>Retry conversations</button>
      </section>
    </div>` });
}

/**
 * Renders the command center with its project and Igor entry points.
 * @param {object[]} applications Registered applications.
 * @param {{ separate?: boolean }} [options] Use a separate route when the picker owns Home.
 * @returns {string} The shared-shell document.
 */
export function homePage(applications, { separate = false } = {}) {
  return shell({ active: separate ? '' : 'home', title: separate ? 'Command center' : 'Home', scripts: ['/projects.js', '/igor.js'], body: `
    <h1 class="stex-visually-hidden">${separate ? 'Command center' : 'Pantheon home'}</h1>
    <div class="home-lead">
      <section class="continue" aria-labelledby="continue-title" data-projects="continue">
        <p class="eyebrow" id="continue-title">Continue working</p>
        <p class="stex-meta" data-projects-status>Loading projects…</p>
        ${noscript}
      </section>
      <section class="igor" aria-labelledby="igor-title">
        <div class="igor-head"><span class="igor-emblem" aria-hidden="true"></span><h2 class="igor-name" id="igor-title">Igor</h2><a class="section-link" href="/igor/">All conversations <span aria-hidden="true">→</span></a></div>
        <form class="igor-form" novalidate>
          <input class="igor-input" id="igor-input" name="message" type="text" maxlength="6000" autocomplete="off" placeholder="Ask Igor…" aria-labelledby="igor-title" required disabled>
          <button class="stex-button stex-button--primary igor-send" type="submit" aria-label="Send to Igor" disabled><span aria-hidden="true">→</span></button>
        </form>
        <ol class="igor-log" aria-live="polite"></ol>
      </section>
    </div>
    <section aria-labelledby="studios-title">
      <h2 class="section-title" id="studios-title">Studios</h2>
      ${studioList(applications)}
    </section>
    <section aria-labelledby="recent-title">
      <div class="section-head"><h2 class="section-title" id="recent-title">Recent projects</h2><a class="section-link" href="/projects/">View all <span aria-hidden="true">→</span></a></div>
      <div data-projects="recent" data-limit="5"><p class="stex-meta" data-projects-status>Loading projects…</p>${noscript}</div>
    </section>` });
}

/**
 * Renders the opt-in composable workspace shell. The grid itself is built in the browser by
 * /workspace/main.js from the validated stex.workspace.v1 record; this page only supplies the
 * landmarks and an honest loading status.
 * @returns {string} The page HTML.
 */
export function workspacePage() {
  return shell({ active: '', title: 'Workspace', scripts: ['/workspace/main.js'], styles: ['/workspace/workspace.css'], canvas: false, body: `
    <h1 class="page-title">Workspace</h1>
    <div id="workspace-root" class="ws"><p class="stex-meta" role="status">Loading workspace…</p><noscript><p class="stex-meta">The workspace needs JavaScript.</p></noscript></div>` });
}

/** Renders the project listing shell. */
export function projectsPage() {
  return shell({ active: 'projects', title: 'Projects', scripts: ['/projects.js'], body: `
    <h1 class="page-title">Projects</h1>
    <div data-projects="all"><p class="stex-meta" data-projects-status>Loading projects…</p>${noscript}</div>` });
}

/** Renders the active and deferred studio entries. */
export function studiosPage(applications) {
  return shell({ active: 'studios', title: 'Studios', scripts: ['/projects.js'], body: `
    <h1 class="page-title">Studios</h1>
    ${studioList(applications, { counts: true })}` });
}

/** Renders an honest deferred shell page. */
export function unbuiltPage(id) {
  const copy = {
    graph: ['Graph', 'Not available yet. A browsing view for the User Graph arrives with its own milestone.'],
    activity: ['Activity', 'Not available yet. This page stays empty until the studios publish real events.'],
  }[id];
  return shell({ active: id, title: copy[0], body: `
    <h1 class="page-title">${copy[0]}</h1>
    <p class="page-lede">${copy[1]}</p>
    <p><a class="section-link" href="/home/">Back to home</a></p>` });
}

/** Renders the stated availability of a deferred studio. */
export function deferredStudioPage(application, description) {
  const studio = studios.find((entry) => entry.id === application.id);
  return shell({ active: 'studios', title: studio?.name || application.name, app: application.id, body: `
    <div class="studio-entrance">
      ${studio ? emblemImage(studio) : ''}
      <div>
        <h1 class="page-title">${escape(studio?.name || application.name)}</h1>
        <p class="page-lede">${escape(description)}</p>
        <p class="stex-meta studio-planned">Planned. Not available yet.</p>
        <p><a class="section-link" href="/studios/">All studios</a></p>
      </div>
    </div>` });
}
