/**
 * Widget `projects.navigator`: lists the actor's projects and selects the workspace project.
 *
 * Purpose: reuse projects.js's loader (platform list, studio-summary fallback) and send the
 * selection as workspace operations. Ownership: Pantheon presentation; projects stay owned by
 * their studios and are read through their summary endpoints.
 * Failure behaviour: loading, empty, unavailable and error states are shown honestly; a
 * refused selection is reported by the page notice (ctx.submit).
 */
import { el, preserveFocus, showState } from './dom.js';
import { loadAll, names, kinds } from '../projects.js';
import { operations, projectReference } from './model.js';

/**
 * Mounts the navigator.
 * @param {HTMLElement} root  The widget body.
 * @param {object} ctx  Widget context (see main.js).
 * @returns {{ update(next: object): void, destroy(): void }}
 */
export function mountProjects(root, ctx) {
  let current = ctx;
  let data = null;
  let destroyed = false;
  const list = el('div', { class: 'ws-projects' });
  root.replaceChildren(list);
  showState(list, 'Loading projects…', 'loading');

  /** Renders the list for the current workspace project. */
  function render() {
    if (destroyed || !data) return;
    preserveFocus(list, draw);
  }

  /** Builds the list. */
  function draw() {
    if (!data.projects.length) { showState(list, 'No projects yet.', 'empty'); return; }
    const active = current.workspace.project;
    const items = data.projects.map((project) => {
      const reference = projectReference(project);
      const selected = reference !== null && reference === active;
      const select = el('button', { class: 'ws-button', type: 'button', 'data-focus-key': `select:${reference}`, 'aria-pressed': selected ? 'true' : 'false', disabled: reference ? null : '' },
        el('span', { class: 'ws-project-title' }, project.title), el('span', { class: 'ws-meta' }, ` ${names[project.studio] || project.studio} · ${kinds[project.kind] || project.kind}`));
      select.addEventListener('click', () => { if (reference) current.submit(operations.project(reference)); });
      const entries = [select];
      if (project.studio === 'frige' && reference) {
        const open = el('button', { class: 'ws-button ws-button--quiet', type: 'button', 'data-focus-key': `open:${reference}` }, 'Open editorial studio', el('span', { class: 'stex-visually-hidden' }, ` for ${project.title}`));
        open.addEventListener('click', () => current.submit(operations.projectInEditorial(reference)));
        entries.push(open);
      }
      return el('li', { class: 'ws-project', 'data-selected': selected ? 'true' : 'false' }, ...entries);
    });
    const note = data.unavailable.length ? el('p', { class: 'ws-meta' }, `${data.unavailable.map((id) => names[id] || id).join(' and ')} not responding; its projects are missing here.`) : null;
    list.replaceChildren(el('ul', { class: 'ws-list' }, ...items), ...(note ? [note] : []));
  }

  loadAll().then((loaded) => { data = loaded; render(); }).catch(() => { if (!destroyed) showState(list, 'Projects could not be loaded.', 'unavailable'); });

  return {
    update(next) { current = next; render(); },
    destroy() { destroyed = true; },
  };
}
