/**
 * Workspace page shared state: a tiny keyed store with change subscriptions and refresh requests.
 *
 * Purpose: let widgets on one page see the same Frige facts (active grant, loaded node, latest
 * change) and ask each other to reload after a Frige operation, without a framework.
 * Ownership: Pantheon presentation. Values here are copies of owner responses; the owners
 * (Frige, the platform API) stay canonical and every value can be dropped and reloaded.
 * Failure behaviour: a throwing subscriber never blocks the others; unsubscribing is idempotent.
 * DOM-free so it is unit-tested directly.
 */

/**
 * Creates a store.
 * @returns {{
 *   get(key: string): any,
 *   set(key: string, value: any): void,
 *   subscribe(key: string, listener: (value: any) => void): () => void,
 *   refresh(targets: string[]): void,
 *   onRefresh(listener: (targets: string[]) => void): () => void,
 * }}
 */
export function createStore() {
  const values = new Map();
  const listeners = new Map();
  const refreshers = new Set();
  /** Calls every listener, isolating failures. */
  const each = (set, ...args) => { for (const listener of [...set]) { try { listener(...args); } catch { /* one widget's failure must not stop the others */ } } };
  return {
    get: (key) => values.get(key) ?? null,
    set(key, value) {
      values.set(key, value);
      each(listeners.get(key) || new Set(), value);
    },
    subscribe(key, listener) {
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(listener);
      return () => listeners.get(key)?.delete(listener);
    },
    /** Asks the widgets named in `targets` (for example "manuscript", "revision", "proof") to reload. */
    refresh(targets) { each(refreshers, [...targets]); },
    onRefresh(listener) { refreshers.add(listener); return () => refreshers.delete(listener); },
  };
}
