/**
 * Frige grant session for the workspace page.
 *
 * Purpose: load, create and revoke the author's standing grant for Igor on one book and publish
 * its state to the shared store under "grant" as
 * `{ book, status: 'loading' | 'ready' | 'locked' | 'unavailable' | 'error', grant, code, busy }`.
 * Ownership: Frige owns and enforces the grant; this module only relays the author's explicit
 * click and mirrors Frige's answer. It never creates a grant on its own.
 * Failure behaviour: every failure is kept in the state with its code; a grant is shown active
 * only when Frige's list says so. A retry after a failed create reuses its idempotency key, so a
 * repeated click cannot create a second grant.
 */
import { createGrant, getGrants, revokeGrant } from './frige-api.js';
import { activeGrant } from './model.js';

/** A fresh idempotency key. */
const newKey = () => (typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

/**
 * Creates the session controller.
 * @param {ReturnType<import('./store.js').createStore>} store
 * @param {{ getGrants: Function, createGrant: Function, revokeGrant: Function }} [api]  Test seam.
 * @returns {{ ensure(book: string | null): void, reload(book: string): Promise<void>, grant(book: string): Promise<void>, revoke(book: string): Promise<void> }}
 */
export function createFrigeSession(store, api = { getGrants, createGrant, revokeGrant }) {
  let key = null;
  /** Publishes a new state. */
  const publish = (book, patch) => store.set('grant', { book, status: 'ready', grant: null, code: '', busy: false, ...patch });
  /** Maps a failure to a state. */
  const failure = (error) => (error.code === 'PROJECT_LOCKED' ? { status: 'locked', code: error.code } : { status: error.unavailable ? 'unavailable' : 'error', code: error.code || 'ERROR' });

  /** Loads the grants of a book. */
  async function reload(book) {
    publish(book, { status: 'loading' });
    try { publish(book, { grant: activeGrant(await api.getGrants(book)) }); }
    catch (error) { publish(book, failure(error)); }
  }
  return {
    reload,
    /** Loads the grant for `book` once per book (null clears nothing and loads nothing). */
    ensure(book) {
      if (!book) return;
      const known = store.get('grant');
      if (known?.book === book) return;
      reload(book);
    },
    async grant(book) {
      const known = store.get('grant');
      if (known?.busy) return;
      publish(book, { ...known, book, busy: true });
      key ||= newKey();
      try { const created = await api.createGrant(book, key); key = null; publish(book, { grant: activeGrant([created]) }); }
      catch (error) { publish(book, { ...failure(error), grant: known?.grant || null }); }
    },
    async revoke(book) {
      const known = store.get('grant');
      if (known?.busy || !known?.grant) return;
      publish(book, { ...known, busy: true });
      try { await api.revokeGrant(book, known.grant.id); await reload(book); }
      catch (error) { publish(book, { ...failure(error), grant: known.grant }); }
    },
  };
}
