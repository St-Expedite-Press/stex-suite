import { igorSessionCookie } from './hosted.mjs';

const bookId = /^[a-z0-9][a-z0-9-]{0,62}$/;
const unavailable = () => ({ status: 503, body: { code: 'BOOK_SESSION_UNAVAILABLE', error: 'The book session is unavailable. Try again.' } });
const missing = () => ({ status: 404, body: { code: 'BOOK_SESSION_NOT_FOUND', error: 'Book session not found.' } });

async function read(target, path, headers, data, limit = 24_576) {
  const reply = await fetch(new URL(path, target), {
    headers: { accept: 'application/json', ...headers, ...(data && { 'content-type': 'application/json' }) },
    ...(data && { method: 'POST', body: JSON.stringify(data) }),
    redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (!/^application\/json\b/i.test(reply.headers.get('content-type') || '')) throw new Error('Expected a JSON response.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of reply.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('The book session response is too large.');
    chunks.push(chunk);
  }
  return { status: reply.status, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
}

export function bookUnlockCookie(cookie, book) {
  return String(cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`stex_frige_unlock_book_${book}=`)) || '';
}

/** Igor owns the conversation and rechecks the Suite mapping on every scoped request. */
export async function resolveBookBinding(targets, cookie, actor, conversationId) {
  const session = igorSessionCookie(cookie);
  if (!session) return missing();
  try {
    const binding = await read(targets.igor, `/igor/api/directory/v1/sessions/${conversationId}`, { cookie: session });
    if ([401, 403, 404].includes(binding.status)) return missing();
    const { book } = binding.body;
    if (binding.status !== 200 || binding.body.schemaVersion !== 'stex.igor.book-session.v1' ||
      binding.body.actor !== actor['x-stex-actor'] ||
      binding.body.conversationId !== conversationId || typeof book?.id !== 'string' ||
      bookId.exec(book.id)?.[0] !== book.id || book.reference !== `stex://frige/project/${book.id}`) return unavailable();
    return { status: 200, body: book };
  } catch {
    return unavailable();
  }
}

/** Frige independently checks the actor, book and project password. */
export async function openBookSession(targets, cookie, actor, conversationId) {
  const binding = await resolveBookBinding(targets, cookie, actor, conversationId);
  if (binding.status !== 200) return binding;
  const book = binding.body;
  try {
    const unlock = bookUnlockCookie(cookie, book.id);
    const engine = await read(targets.frige, `/frige/api/stex/book-session/v1/projects/${book.id}`, { ...actor, ...(unlock && { cookie: unlock }) });
    if (engine.status === 403 && engine.body.code === 'PROJECT_LOCKED') {
      return { status: 403, body: { code: 'PROJECT_LOCKED', error: 'This project is password protected.', book: book.id } };
    }
    if (engine.status === 404) return missing();
    if (engine.status !== 200 || engine.body.schemaVersion !== 'stex.frige.book-session.v1' ||
      engine.body.id !== book.id || typeof engine.body.title !== 'string') return unavailable();
    return { status: 200, body: { schemaVersion: 'stex.workspace.book-session.v1', conversationId, book: book.id, title: engine.body.title } };
  } catch {
    return unavailable();
  }
}

export async function sendBookMessage(targets, platform, secret, cookie, actor, conversationId, message) {
  if (!secret) return unavailable();
  const binding = await openBookSession(targets, cookie, actor, conversationId);
  if (binding.status !== 200) return binding;
  const book = binding.body.book;
  const project = `stex://frige/project/${book}`;
  const unlock = bookUnlockCookie(cookie, book);
  let evidence = null;
  try {
    const result = await read(platform, '/api/knowledge/v1/editorial/resolve', { ...actor, ...(unlock && { cookie: unlock }) }, { project });
    if (result.status === 200 && result.body.schemaVersion === 'stex.frige.editorial-evidence.v1' && result.body.project?.reference === project) {
      evidence = result.body.evidence;
    }
  } catch { /* A missing knowledge service leaves the conversation usable. */ }
  try {
    return await read(targets.igor, `/igor/api/directory/v1/sessions/${conversationId}/messages`, {
      cookie: igorSessionCookie(cookie), 'x-stex-igor-book-session-token': secret,
    }, { ...message, project, evidence }, 2_097_152);
  } catch {
    return unavailable();
  }
}
