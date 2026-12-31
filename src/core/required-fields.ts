/**
 * The required-field check two verbs share (`spec-010` § Validation rules): `memory submit` before
 * leaving the initial state, and `memory amend` on a document already past it (task-127 review F1).
 * One function, so the two can never disagree about what "filled" means.
 *
 * A field is refused when it is missing — absent, `null`, blank, a mapping, or a list on a field the
 * type does not declare in `template.frontmatter.lists` (`bug-147`, task-168 re-review rulings) — or
 * when it holds a
 * not-applicable value that may not stand (`dl-124`, task-168): the type does not list the field in
 * `template.frontmatter.not_applicable_allowed`, or the value is not `"n/a — <reason>"`. A required
 * field the type does not list — `task.kind` in this repository — therefore cannot be skipped by
 * writing `n/a` in it.
 *
 * A field the type's `template.frontmatter.exempt` lists for this document's `id` is not required of
 * it at all (`bug-342`, task-279): neither checked nor named in the refusal. The declaration in
 * `memory.yaml` is the only source of the exemption — this repository's releases added before
 * `dl-092` carry no `kind`; no id is written here.
 */
import { missingRequiredFields, notApplicableRefusals, valueRefusals, type MemoryYaml, type NotApplicableRefusal } from '../memory';

import { coreErr, coreOk, type CoreResult } from './types';

function describeRefusal(type: string, refusal: NotApplicableRefusal): string {
  switch (refusal.problem) {
    case 'no-reason':
      return `${refusal.field} needs a reason, written "n/a — <reason>"`;
    case 'bad-form':
      return `${refusal.field} must be written "n/a — <reason>", with an em dash before the reason`;
    default:
      return `${refusal.field} does not accept one (type '${type}' does not list it in template.frontmatter.not_applicable_allowed)`;
  }
}

/**
 * `VALIDATION` (exit 1) naming every refused field, or `ok`. A list is a value only on the fields the
 * type declares in `template.frontmatter.lists`. The message is
 * `missing required field on <verb>: a, b`, then — joined by `; ` when both apply —
 * `not-applicable value on <verb>: <field> …`, each clause in declared field order.
 */
export function requireRequiredFields(
  memoryYaml: MemoryYaml,
  type: string,
  frontmatter: Readonly<Record<string, unknown>>,
  verb: 'submit' | 'amend' | null,
  extra: readonly string[] = [],
): CoreResult<undefined> {
  const template = memoryYaml.types[type]?.template?.frontmatter;
  const id = frontmatter['id'];
  const exempt = template?.exempt ?? {};
  // Own properties only: a field named like an Object.prototype member (`constructor`, `toString`) is
  // an ordinary required field, never the prototype's function (task-279 review F1).
  const exemptIds = (field: string): readonly string[] => (Object.hasOwn(exempt, field) ? (exempt[field] ?? []) : []);
  // `extra` (the step form of `memory validate`, task-416): fields a check names beyond the type's own, once each, after them.
  const declared = template?.required ?? [];
  const required = [...declared, ...extra.filter((field) => !declared.includes(field))].filter(
    (field) => !(typeof id === 'string' && exemptIds(field).includes(id)),
  );
  // `verb` null (the step form) words the clauses without "on <verb>".
  const on = verb === null ? '' : ` on ${verb}`;
  const missing = missingRequiredFields(frontmatter, required, template?.lists ?? []);
  const refused = notApplicableRefusals(frontmatter, required, template?.not_applicable_allowed ?? []);
  const clauses: string[] = [];
  if (missing.length > 0) clauses.push(`missing required field${on}: ${missing.join(', ')}`);
  if (refused.length > 0) {
    clauses.push(`not-applicable value${on}: ${refused.map((refusal) => describeRefusal(type, refusal)).join(', ')}`);
  }
  // A field already refused as missing or not applicable is not named again (task-394 design, item 7).
  const named = new Set([...missing, ...refused.map((refusal) => refusal.field)]);
  const outside = valueRefusals(frontmatter, template?.values).filter((r) => !named.has(r.field));
  if (outside.length > 0) {
    clauses.push(
      `value not allowed${on}: ${outside.map((r) => `${r.field} ${r.value} (allowed: ${r.allowed.join(', ')})`).join(', ')}`,
    );
  }
  if (clauses.length === 0) return coreOk(undefined);
  return coreErr({ code: 'VALIDATION', message: clauses.join('; ') });
}
