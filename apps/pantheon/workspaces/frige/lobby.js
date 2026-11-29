/** Pantheon publishing workspace source that loads the publishing library and opens user-selected projects. */
import { appBase, appUrl } from './base-path.js';
const projects = document.querySelector('#projects');
const createForm = document.querySelector('#create-project');
const createState = document.querySelector('#create-state');
const newBook = document.querySelector('#new-book');

/** "3 days ago" for a recent edit, otherwise the date; the exact time is the tooltip. */
function edited(iso) {
  const time = Date.parse(iso); if (!Number.isFinite(time)) return null;
  const days = Math.floor((Date.now() - time) / 86_400_000);
  const when = days < 1 ? 'today' : days < 2 ? 'yesterday' : days < 30 ? `${days} days ago` : new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return { text: `Edited ${when}`, title: new Date(time).toLocaleString() };
}

/** Renders one publishing project link: the title first, then who wrote it and when it was last edited. */
function card(project, summary) {
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.className = 'project';
  link.href = `./?book=${encodeURIComponent(project.id)}`;
  link.innerHTML = '<span class="mark" aria-hidden="true"></span><span class="project-copy"><strong></strong><small></small></span><span class="go">Open<span aria-hidden="true"> →</span></span>';
  link.querySelector('strong').textContent = project.title;
  const meta = [project.author ? `By ${project.author}` : null];
  const last = edited(summary?.updatedAt);
  if (last) { meta.push(last.text); link.querySelector('small').title = last.title; }
  if (summary?.status?.label === 'Password protected') meta.push('Password protected');
  link.querySelector('small').textContent = meta.filter(Boolean).join(' · ');
  link.setAttribute('aria-label', `Open ${project.title}`);
  item.append(link);
  return item;
}

/** Loads the library entries and displays an honest error on failure. */
async function load() {
  const response = await fetch(appUrl('/api/books'), { headers: { accept: 'application/json' } });
  const list = await response.json();
  if (!response.ok) throw new Error(list.error || 'The local project list could not be loaded.');
  // Last-edited times come from the studio's read-only project summary (file dates only); without it the rows simply omit them.
  const summaries = new Map();
  try {
    const summary = await fetch(`${appBase()}/api/stex/projects`, { headers: { accept: 'application/json' } });
    if (summary.ok) for (const entry of (await summary.json()).projects || []) summaries.set(entry.id, entry);
  } catch { /* the list still works */ }
  const newest = (project) => Date.parse(summaries.get(project.id)?.updatedAt) || 0;
  const ordered = [...list].sort((left, right) => newest(right) - newest(left) || left.title.localeCompare(right.title));
  const rows = Object.assign(document.createElement('ul'), { className: 'project-list' }); rows.append(...ordered.map((project) => card(project, summaries.get(project.id))));
  projects.replaceChildren(list.length ? rows : Object.assign(document.createElement('p'), { className: 'empty', textContent: 'No books yet. Start one below.' }));
  newBook.open = !list.length;
}

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = createForm.querySelector('button');
  button.disabled = true; createState.textContent = 'Creating your book…';
  try {
    const data = new FormData(createForm);
    const response = await fetch(appUrl('/api/books'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: data.get('title'), author: data.get('author') }) });
    const project = await response.json();
    if (!response.ok) throw new Error(project.error || 'The book could not be created.');
    location.assign(`./?book=${encodeURIComponent(project.id)}`);
  } catch (error) {
    createState.textContent = error.message;
    button.disabled = false;
  }
});

try {
  await load();
} catch (error) {
  projects.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty error', textContent: error.message }));
}
