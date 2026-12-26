/**
 * The workflow form of a rekey (task-397; P4.21, `bug-424`; `spec-017` §3.1, §4.8, §7.12): a rekey whose `from` and
 * `to` are both a bare workflow name, no `.`, maps every `<from>.<phase>` of its instance to `<to>.<phase>` and the
 * instance's workflow to `<to>`. Pure.
 */
import type { RekeyRecord } from './provenance';

/** Whether a rekey maps a workflow name (both values bare, no `.`). */
export function isWorkflowRekey(entry: { readonly from: string; readonly to: string }): boolean {
  return !entry.from.includes('.') && !entry.to.includes('.');
}

/**
 * The workflow an instance is deduced against: the plan's `workflow:` value after the workflow-form rekeys of
 * `instance` in its walk, oldest first. `rekeys` is in any order; the plan's document is never edited.
 */
export function rekeyedWorkflow(rekeys: readonly RekeyRecord[], instance: string, workflow: string): string {
  let name = workflow;
  for (const entry of [...rekeys].filter((rekey) => rekey.instance === instance && isWorkflowRekey(rekey)).sort((a, b) => b.position - a.position)) {
    if (entry.from === name) name = entry.to;
  }
  return name;
}
