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
