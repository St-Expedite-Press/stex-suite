/** Pantheon publishing workspace source that coordinates responsive view modes and the contents drawer. */
// Workstation layout below desktop width. Presentation state only: it shows
// and hides panes and never reads or changes a book, so a draft, a selected
// passage or an open proposal is exactly where it was when a pane returns.
//   >= 1024px  three columns; this module does nothing.
//   640-1023px manuscript/conversation and proof side by side; Contents opens
//              the manuscript navigator as a drawer.
//   < 640px    one panel at a time, chosen in a tab bar: Contents, Manuscript,
//              Conversation or Proof. Manuscript and Conversation are the two
//              modes app.js already keeps for the middle panel; the tabs ask
//              it for a mode ("frige:set-mode") and follow it ("frige:mode").
const shell = document.querySelector('.studio-shell');
const navigatorPane = document.querySelector('#navigator');
const scrim = document.querySelector('.drawer-scrim');
const bar = document.querySelector('.workspace-views');
const buttons = [...bar.querySelectorAll('[data-view]')];
const contents = buttons.find((button) => button.dataset.view === 'contents');
const middle = document.querySelector('#conversation');
const proofPane = document.querySelector('#preview');
const panes = { contents: navigatorPane, source: middle, thread: middle, proof: proofPane };
// The panes the open drawer covers; inert keeps Tab and screen readers in the drawer.
const covered = [...document.querySelectorAll('.skip-link, .masthead, .tabs, .publishing-toolbar, .workspace-views, .conversation, .preview')];
const phone = matchMedia('(max-width: 639.98px)');
const tablet = matchMedia('(min-width: 640px) and (max-width: 1023.98px)');
// The middle panel's mode, as app.js last reported it.
let mode = 'thread';
// True once app.js has reported a mode, which it does when a scope opens.
let ready = false;

/** The tab that names what the phone shows now. */
const currentTab = () => (shell.dataset.view === 'editor' ? mode : shell.dataset.view);

/** Marks the current phone tab; the tabs are one roving tab stop, and each panel names a tab. */
function paintTabs() {
  const current = currentTab();
  for (const button of buttons) {
    const selected = button.dataset.view === current;
    button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1;
  }
  for (const pane of new Set(Object.values(panes))) {
    const tab = pane === panes[current] ? current : buttons.find((button) => panes[button.dataset.view] === pane).dataset.view;
    pane.setAttribute('role', 'tabpanel'); pane.removeAttribute('aria-label');
    pane.setAttribute('aria-labelledby', buttons.find((button) => button.dataset.view === tab).id);
  }
}

/** Shows one phone tab. Manuscript and Conversation are modes of one panel, so the panel itself is never rebuilt. */
function showTab(tab) {
  if (tab === 'source' || tab === 'thread') {
    shell.dataset.view = 'editor';
    // Until a scope is open app.js ignores the request (there is nothing to switch), so the tab follows locally;
    // opening a section or piece then chooses its own mode and reports it.
    if (mode !== tab) { if (!ready) mode = tab; document.dispatchEvent(new CustomEvent('frige:set-mode', { detail: tab })); }
  } else shell.dataset.view = tab;
  paintTabs();
}

/** Opens or closes the responsive contents drawer. */
function setDrawer(open, { restoreFocus = false } = {}) {
  shell.dataset.drawer = open ? 'open' : 'closed';
  contents.setAttribute('aria-expanded', String(open));
  scrim.hidden = !open;
  for (const pane of covered) pane.inert = open;
  if (open) navigatorPane.querySelector('button, [tabindex="0"]')?.focus();
  else if (restoreFocus) contents.focus();
}

/** Removes the tab semantics, restoring the landmarks the panes have at wider widths. */
function clearTabs() {
  bar.removeAttribute('role'); bar.setAttribute('aria-label', 'Workspace views');
  for (const button of buttons) { button.removeAttribute('role'); button.removeAttribute('aria-selected'); button.removeAttribute('tabindex'); }
  for (const pane of new Set(Object.values(panes))) { pane.removeAttribute('role'); pane.removeAttribute('aria-labelledby'); }
  navigatorPane.setAttribute('aria-label', 'Manuscript graph');
  middle.setAttribute('aria-label', 'Conversation and Markdown editor'); proofPane.setAttribute('aria-label', 'LuaLaTeX full-book preview');
}

// The same bar is a tab list on phones and a drawer toggle on tablets.
/** Applies the layout mode corresponding to the current viewport. */
function applyMode() {
  setDrawer(false);
  clearTabs();
  if (phone.matches) {
    contents.removeAttribute('aria-expanded');
    bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', 'Workspace panels');
    for (const button of buttons) button.setAttribute('role', 'tab');
    shell.dataset.view = shell.dataset.view || 'editor';
    paintTabs();
  } else if (!tablet.matches) contents.removeAttribute('aria-expanded');
}

for (const button of buttons) {
  button.addEventListener('click', () => {
    if (phone.matches) showTab(button.dataset.view);
    else if (tablet.matches && button === contents) setDrawer(shell.dataset.drawer !== 'open');
  });
}
// Arrow keys, Home and End move between the phone tabs; the focused tab is shown at once.
bar.addEventListener('keydown', (event) => {
  if (!phone.matches || event.altKey || event.ctrlKey || event.metaKey) return;
  const at = buttons.indexOf(document.activeElement);
  const next = { ArrowRight: (at + 1) % buttons.length, ArrowLeft: (at - 1 + buttons.length) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key];
  if (at < 0 || next === undefined) return;
  event.preventDefault(); showTab(buttons[next].dataset.view); buttons[next].focus();
});
// app.js reports the middle panel's mode (a piece opens as Manuscript, a section or the book as Conversation).
document.addEventListener('frige:mode', (event) => { ready = true; mode = event.detail; if (phone.matches) paintTabs(); });
scrim.addEventListener('click', () => setDrawer(false, { restoreFocus: true }));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && shell.dataset.drawer === 'open') setDrawer(false, { restoreFocus: true });
  if (event.key === 'Tab' && shell.dataset.drawer === 'open') {
    const controls = [...navigatorPane.querySelectorAll('button, a[href], input, select, textarea, [tabindex="0"]')].filter((node) => !node.disabled && node.getClientRects().length);
    const first = controls[0]; const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
});
// Choosing a piece, section, or the whole book moves on to it: the drawer
// closes, and a phone shows the middle panel.
document.querySelector('#book-tree').addEventListener('click', (event) => {
  if (!event.target.closest('button') || event.target.closest('.tree-toggle')) return;
  if (tablet.matches) setDrawer(false);
  if (phone.matches) showTab(mode);
});
// "Show pages in proof" is a request to see the proof.
document.querySelector('#node-pages').addEventListener('click', () => { if (phone.matches) showTab('proof'); });
// On a phone the skip link's target may be in a hidden view; show the middle panel first.
document.querySelector('.skip-link')?.addEventListener('click', () => { if (phone.matches) showTab(mode); });
phone.addEventListener('change', applyMode);
tablet.addEventListener('change', applyMode);
applyMode();
