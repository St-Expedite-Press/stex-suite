/**
 * Test helper: the author's explicit Apply (D-038) for tests that drive the
 * project store directly.
 *
 * Since D-038 the store accepts or rolls back only with an approval naming
 * exactly the changes it would write. These helpers build that approval the
 * way the workstation does: from the record as it stands, before the call, so
 * a test exercises the real check rather than a bypass. They never forge a
 * match: a record that is missing, superseded or already decided yields an
 * approval naming whatever the record shows (often nothing), which the store
 * then refuses or reports exactly as before.
 *
 * Not a test file; it holds no tests. Synthetic data only.
 */
import { expectedOf } from '../src/change-contract.mjs';

/**
 * Adds an approval to an accept decision; leaves a reject untouched.
 *
 * @param {import('../src/project-store-vault.mjs').ProjectStore} store
 * @param {string} scopeId
 * @param {string} changeSetId
 * @param {{ nodeId?: string | null, decision: 'accept' | 'reject' }} choice
 * @param {string} [actor]  The approving actor id; `local` as in local mode.
 * @returns {Promise<object>}  The choice, with `approval` when accepting.
 */
export async function approve(store, scopeId, changeSetId, choice, actor = 'local') {
  if (choice?.decision !== 'accept') return choice;
  const record = await store.changeSet(scopeId).catch(() => null);
  const targets = record && record.id === changeSetId
    ? record.changes.filter((change) => change.status === 'pending' && (!choice.nodeId || change.nodeId === choice.nodeId))
    : [];
  return { ...choice, approval: { actor, expected: expectedOf(targets) } };
}

/**
 * Adds an approval to a rollback of a contract's accepted changes.
 *
 * @param {import('../src/project-store-vault.mjs').ProjectStore} store
 * @param {string} contractId
 * @param {{ nodeId?: string | null }} [options]
 * @param {string} [actor]
 * @returns {Promise<object>}  The options, with `approval`.
 */
export async function approveRevert(store, contractId, options = {}, actor = 'local') {
  const record = await store.contract(contractId).catch(() => null);
  const targets = record ? record.changes.filter((change) => change.status === 'accepted' && (!options?.nodeId || change.nodeId === options.nodeId)) : [];
  return { ...options, approval: { actor, expected: expectedOf(targets) } };
}

let restoreCounter = 0;
/**
 * Adds what the History dialog sends with a restore (D-038, H2.4): the hash of the revision being
 * restored, read before the call as the dialog does, and a fresh operation id. A revision that
 * cannot be read yields a placeholder hash, so the store reports its own refusal as before.
 *
 * @param {import('../src/project-store-vault.mjs').ProjectStore} store
 * @param {string} id  Piece id.
 * @param {string} revisionId
 * @param {{ baseHash: string, baseRevisionId: string | null }} base
 * @returns {Promise<object>}  The restore request body.
 */
export async function approveRestore(store, id, revisionId, base) {
  const afterHash = await store.readRevision(id, revisionId).then((revision) => revision.hash, () => '0'.repeat(64));
  return { ...base, afterHash, operationId: `restore-test-${String(++restoreCounter).padStart(6, '0')}` };
}
