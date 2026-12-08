/**
 * Regression coverage for the picker-owned list state and safe navigation.
 * Uses synthetic owner replies and a minimal DOM fixture. Routing tests live
 * beside the existing shell and hosted tests.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationRows, projectRows, startPicker } from '../public/picker.js';

const directory = (projects) => ({ schemaVersion: 'stex.platform.project-directory.v1', projects });
const resource = (ref, kind = 'book') => ({ ref, kind });
const project = (resources) => ({
  id: 'fixture', reference: 'stex://suite/project/fixture', title: '<Fixture>', resources,
});
const conversation = (id, title = 'Fixture conversation', archived = false) => ({ id, title, archived });

test('only known valid Frige books receive links and multiple books require a choice', () => {
  const book = resource('stex://frige/project/first-book');
  const bad = [
    resource('stex://frige/project/first-book\n'),
    resource('stex://frige/project/../private'),
    resource('stex://frige/project/first%2fbook'),
    resource('stex://frige/project/first-book?other=key'),
    resource('stex://frige/project/first-book', 'website'),
    resource('https://example.test/book'),
    resource('stex://seaxneat/project/website'),
  ];
  assert.deepEqual(projectRows(directory([project(bad)]), true), [
    { title: '<Fixture>', note: 'No linked Frige book.' },
  ]);
  assert.deepEqual(projectRows(directory([project([book, ...bad, book])]), true), [
    { title: '<Fixture>', projectId: 'fixture', books: ['first-book'], href: '/frige/?book=first-book' },
  ]);
  assert.deepEqual(projectRows(directory([project([book])]), false), [
    { title: '<Fixture>', note: 'Frige is unavailable on this host.' },
  ]);
  assert.deepEqual(projectRows(directory([project([book, resource('stex://frige/project/second-book')])]), true), [
    { title: '<Fixture>', projectId: 'fixture', books: ['first-book', 'second-book'] },
  ]);
  assert.throws(() => projectRows(directory([{ ...project([book]), reference: 'stex://suite/project/other' }]), true),
    /Invalid project/);
});

test('recent conversations retain Igor ordering, omit archived entries and bound links to stable IDs', () => {
  const conversations = [
    conversation('archived0000', 'Archived', true),
    ...Array.from({ length: 10 }, (_, i) => conversation('conversation'.slice(1) + i, 'Title ' + i)),
  ];
  const rows = conversationRows({ conversations });
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[0], { title: 'Title 0', href: '/igor/c/onversation0' });
  assert.equal(rows.at(-1).title, 'Title 7');
  assert.throws(() => conversationRows({ conversations: [conversation('../external/')] }), /Invalid conversation/);
  assert.throws(() => conversationRows({ conversations: [null] }), /Invalid conversation list/);
});

/** Makes local DOM nodes and selection/focus state for the list controller. */
function fixture() {
  const document = {
    activeElement: null,
    createElement(tag) {
      return {
        tag, children: [], ownerDocument: document, attributes: new Map(),
        append(...children) { this.children.push(...children); },
        replaceChildren(...children) { this.children = children; },
        focus() { document.activeElement = this; },
        setAttribute(name, value) { this.attributes.set(name, value); },
        removeAttribute(name) { this.attributes.delete(name); },
        addEventListener(name, handler) { if (name === 'click') this.click = handler; },
      };
    },
  };
  /** Creates the heading, status, list, and retry controls for one panel. */
  function panel() {
    const parts = {
      h2: document.createElement('h2'),
      '[data-picker-status]': document.createElement('p'),
      '[data-picker-rows]': document.createElement('ul'),
      '[data-picker-retry]': document.createElement('button'),
    };
    const [heading, status, rows, retry] = Object.values(parts);
    rows.hidden = true;
    retry.hidden = true;
    return { ownerDocument: document, querySelector: (selector) => parts[selector], heading, status, rows, retry };
  }
  const panels = { '[data-picker-projects]': panel(), '[data-picker-conversations]': panel() };
  return { ...panels,
    root: { dataset: { frigeActive: 'true' }, querySelector: (selector) => panels[selector] }, document,
  };
}

test('loading, empty, error and retry stay independent and successful retry restores focus', async () => {
  const view = fixture();
  const projects = view['[data-picker-projects]'];
  const recent = view['[data-picker-conversations]'];
  const requests = [];
  const settled = startPicker(view.root, (endpoint) => {
    const deferred = Promise.withResolvers();
    requests.push({ endpoint, ...deferred });
    return deferred.promise;
  });
  assert.deepEqual(requests.map((request) => request.endpoint), [
    '/igor/api/directory/v1/projects', '/igor/api/conversations',
  ]);
  assert.equal(projects.status.textContent, 'Loading projects?');
  assert.equal(recent.status.textContent, 'Loading recent conversations?');
  requests[0].reject(new Error('Directory unavailable'));
  await requests[0].promise.catch(() => {});
  assert.equal(projects.status.textContent, 'Projects could not be loaded.');
  assert.equal(projects.retry.hidden, false);
  assert.equal(recent.status.textContent, 'Loading recent conversations?');

  requests[1].resolve({ conversations: [] });
  await settled;
  assert.equal(recent.status.textContent, 'No recent conversations.');
  assert.equal(recent.retry.hidden, true);

  projects.retry.focus();
  const retried = projects.retry.click();
  await projects.retry.click();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].endpoint, requests[0].endpoint);
  assert.equal(projects.status.textContent, 'Loading projects?');
  assert.equal(recent.status.textContent, 'No recent conversations.');
  requests[2].resolve(directory([project([resource('stex://frige/project/first-book')])]));
  await retried;
  const [open] = projects.rows.children[0].children[0].children;
  assert.equal(open.href, '/frige/?book=first-book');
  assert.equal(open.textContent, '<Fixture>');
  assert.equal(projects.retry.hidden, true);
  assert.equal(view.document.activeElement, projects.heading);
});

test('retrying a malformed conversation reply leaves a loaded project state intact', async () => {
  const view = fixture();
  const projects = view['[data-picker-projects]'];
  const recent = view['[data-picker-conversations]'];
  let conversationLoads = 0;
  await startPicker(view.root, async (endpoint) => {
    if (endpoint.endsWith('/projects')) return directory([]);
    conversationLoads += 1;
    return conversationLoads === 1
      ? { conversations: 'not a list' }
      : { conversations: [conversation('workingbook1')] };
  });
  assert.equal(projects.status.textContent, 'No accessible projects.');
  assert.equal(recent.status.textContent, 'Recent conversations could not be loaded.');
  await recent.retry.click();
  const [open] = recent.rows.children[0].children;
  assert.equal(open.href, '/igor/c/workingbook1');
  assert.equal(recent.retry.hidden, true);
  assert.equal(projects.status.textContent, 'No accessible projects.');
});

test('starting with Igor submits the selected book once and retries a lost answer with the same key', async () => {
  const view = fixture();
  const projects = view['[data-picker-projects]'];
  const navigated = [];
  const attempts = [];
  const books = ['first-book', 'second-book'];
  const request = (endpoint, body) => {
    if (endpoint.endsWith('/projects')) {
      return Promise.resolve(directory([project(books.map((book) => resource(`stex://frige/project/${book}`)))]));
    }
    if (endpoint.endsWith('/conversations')) return Promise.resolve({ conversations: [] });
    assert.equal(endpoint, '/igor/api/directory/v1/start');
    const result = Promise.withResolvers();
    attempts.push({ body, ...result });
    return result.promise;
  };
  await startPicker(view.root, request, (route) => navigated.push(route));

  const [, links] = projects.rows.children[0].children[0].children;
  const [openFirst, firstAction, openSecond, secondAction] = links.children;
  assert.deepEqual([openFirst.href, openSecond.href], ['/frige/?book=first-book', '/frige/?book=second-book']);
  const [first, status] = firstAction.children;
  const [second] = secondAction.children;
  assert.equal(first.textContent, 'Start with Igor');
  assert.match(first.attributes.get('aria-label'), /first-book/);
  assert.equal(attempts.length, 0, 'rendering creates no new conversations');
  first.focus();
  const lost = first.click();
  await first.click();
  assert.equal(attempts.length, 1);
  assert.equal(status.textContent, 'Opening conversation?');
  assert.equal(first.attributes.get('aria-disabled'), 'true');
  const { idempotencyKey } = attempts[0].body;
  assert.match(idempotencyKey, /^[a-zA-Z0-9_-]{8,80}$/);
  assert.deepEqual(attempts[0].body, {
    projectId: 'fixture', bookRef: 'stex://frige/project/first-book', idempotencyKey,
  });
  attempts[0].reject(new Error('Response lost.'));
  await lost;
  assert.equal(status.textContent, 'Conversation could not be opened. Try again.');
  assert.equal(first.textContent, 'Retry with Igor');
  assert.equal(first.attributes.has('aria-disabled'), false);
  assert.equal(view.document.activeElement, first);

  const mismatched = first.click();
  assert.deepEqual(attempts[1].body, attempts[0].body);
  attempts[1].resolve({ conversation: { id: 'fixturebook1' }, route: '/igor/c/fixturebook2' });
  await mismatched;
  assert.deepEqual(navigated, []);
  assert.equal(first.textContent, 'Retry with Igor');
  const retried = first.click();
  assert.deepEqual(attempts[2].body, attempts[0].body);
  attempts[2].resolve({ conversation: { id: 'fixturebook1' }, route: '/igor/c/fixturebook1' });
  await retried;
  assert.deepEqual(navigated, ['/igor/c/fixturebook1']);

  const anotherBook = second.click();
  assert.equal(attempts[3].body.bookRef, 'stex://frige/project/second-book');
  assert.notEqual(attempts[3].body.idempotencyKey, idempotencyKey);
  attempts[3].resolve({ conversation: { id: 'fixturebook2' }, route: 'https://example.test/igor/c/fixturebook2' });
  await anotherBook;
  assert.deepEqual(navigated, ['/igor/c/fixturebook1']);
});
