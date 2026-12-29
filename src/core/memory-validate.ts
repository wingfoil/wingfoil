/**
 * `wingfoil memory validate <document>` (task-372, `dl-200` (a), W1-R5; `spec-008` §6, §11 and §12's `memory validate`
 * row, `spec-006` §2's `failed` and §3's Memory table; design D3 (a), D4 (a)): a dry check that runs the checks
 * `memory submit` runs on a document and writes nothing.
 *
 * It reaches them as `memory submit` does — `prepareMemoryTransition` for locating the document at `HEAD` and
 * resolving the `submit` edge (row 5), then {@link checkMemorySubmit} (rows 6–7) — so a change to those checks reaches
 * both commands. It runs no identity, membership or agent-context step: those are `memory submit`'s pre-flight as a
 * command that writes (`spec-006` §7), not checks of the document.
 *
 * Every outcome of the checks is a {@link MemoryValidateReport}; a finding is a completed check's failing verdict,
 * exit `1` after the report. A path operand is refused before any check, with no report ({@link resolveValidateTarget}).
 */
import { existsSync, lstatSync, statSync } from 'fs';
import { join, relative, resolve, sep } from 'path';

import {
  findMemoryDocumentByIdAtRev,
  loadMemoryDocumentsAtRev,
  loadMemoryDocumentSummary,
  resolveElementReference,
  resolveTypeTransition,
  type MemoryDocumentSummary,
  type MemoryYaml,
} from '../memory';
import { pathPatternRegExp } from '../storage/memory-path';

import { requireConfinedTarget } from './confinement';
import { loadMemoryYamlAtRev } from './loaders';
import { checkMemorySubmit } from './memory-submit-check';
import { memoryValidateStep, type MemoryValidateStepReport } from './memory-validate-step';
import { prepareMemoryTransition, type PreparedMemoryTransition } from './memory-transition';
import { missingOperandReason, type CoreFn } from './registry';
import { atHeadOr, resolveRevision } from './revision';
import { coreErr, coreFailed, coreOk, type CoreError, type CoreResult } from './types';
import { UsageError } from './usage-error';

/** One finding of `memory validate`: the refusal `memory submit` would return — its code and its message, word for word. */
export interface MemoryValidateFinding {
  readonly code: string;
  readonly message: string;
}

/**
 * `memory validate`'s report (`spec-008` §12): `target`, the operand as given; then — when the checks located the
 * document — `id`, `path`, `type`, `from` and `to` (the transition `memory submit` would make, absent when no `submit`
 * edge leaves `from`); then `findings`, empty on a clean document, else one entry.
 */
export interface MemoryValidateReport {
  readonly target: string;
  readonly id?: string;
  readonly path?: string;
  readonly type?: string;
  readonly from?: string;
  readonly to?: string;
  readonly findings: readonly MemoryValidateFinding[];
}

/** `wingfoil memory validate <document>` params: the id, short reference or path rides the bare positional. */
export interface MemoryValidateParams {
  readonly root: string;
  readonly positional?: string;
  /** `--workflow`, `--step`, `--require`: the step form (task-416, {@link memoryValidateStep}). */
  readonly options?: Readonly<Record<string, string | readonly string[]>>;
}

/** Where the checks located the document: the report's `id` … `to`. */
interface ValidateLocation {
  readonly id: string;
  readonly path: string;
  readonly type: string;
  readonly from: string;
  readonly to?: string;
}

/** The element a target names, for the checks: the id or reference to look up, and whether a short reference may answer. */
interface ValidateReference {
  readonly reference: string;
  readonly resolveReference: boolean;
}

/**
 * `memory validate` `CoreOperation.fn` (task-372, `mutates: false`). An absent or blank `<document>` is the registrar's
 * missing-operand usage error, for a caller that bypasses the registrar (`task-371`'s `CorePositional` contract).
 */
export const memoryValidateFn: CoreFn<unknown, MemoryValidateReport | MemoryValidateStepReport> = async (params) => {
  const { root, positional: target, options } = params as MemoryValidateParams;
  const workflow = lastOption(options, 'workflow');
  const step = lastOption(options, 'step');
  const require = lastOption(options, 'require');
  if (workflow !== undefined || step !== undefined || require !== undefined) {
    // The step form (task-416, design D1 (a)): no <document> alongside it, and `--require` only with the step flags.
    if (target !== undefined) throw new UsageError('<document> and --workflow/--step/--require are two forms of memory validate: give one');
    if (workflow === undefined && step === undefined) throw new UsageError('missing required argument: --workflow and --step (--require needs them)');
    return memoryValidateStep(root, { workflow, step, require });
  }
  if (target === undefined || target.trim().length === 0) throw new UsageError(missingOperandReason('document'));

  const resolved = resolveValidateTarget(root, target);
  if (!resolved.ok) return resolved;
  const { reference, resolveReference } = resolved.value;

  // Row 5, as `memory submit` reaches it inside `beginMemoryTransition`, with no identity step before it.
  const prepared = prepareMemoryTransition(root, reference, 'submit', { resolveReference });
  if (!prepared.ok) return validateVerdict(target, locateAtHead(root, reference, resolveReference), prepared.error, []);
  // Rows 6–7: the one function `memory submit` calls.
  const checked = checkMemorySubmit(root, prepared.value);
  const warnings = checked.ok ? [...prepared.value.warnings, ...checked.value.warnings] : prepared.value.warnings;
  return validateVerdict(target, locationOf(prepared.value), checked.ok ? undefined : checked.error, warnings);
};

/** A single-valued option: a repeated occurrence keeps the last. */
function lastOption(options: MemoryValidateParams['options'], name: string): string | undefined {
  const value = options?.[name];
  return typeof value === 'string' || value === undefined ? value : value[value.length - 1];
}

/** The report, and its verdict: a clean document is `coreOk`; a finding is `coreFailed` with `spec-008` §6's line. */
function validateVerdict(
  target: string,
  location: ValidateLocation | undefined,
  refusal: CoreError | undefined,
  warnings: readonly string[],
): CoreResult<MemoryValidateReport> {
  const findings = refusal === undefined ? [] : [{ code: refusal.code, message: refusal.message }];
  const report: MemoryValidateReport = { target, ...(location ?? {}), findings };
  if (refusal === undefined) return coreOk(report, undefined, warnings);
  return coreFailed(report, `memory submit would refuse ${location?.id ?? target}: ${refusal.message}`, warnings);
}

/** The location of a document `prepareMemoryTransition` cleared. */
function locationOf(prepared: PreparedMemoryTransition): ValidateLocation {
  return { id: prepared.id, path: prepared.path, type: prepared.type, from: prepared.from, to: prepared.to };
}

/**
 * The location of the document `reference` names at `HEAD`, for the report of a refusal `prepareMemoryTransition`
 * returned after it had located the document (an illegal transition, a WIP limit, a working-tree problem): the
 * committed document's id, path, declared type and status, and the target of its `submit` edge when one leaves that
 * status. `undefined` when `HEAD` holds no such document of a declared type — the refusal was decided before any
 * document was located. A read only: it decides nothing, the refusal does.
 */
function locateAtHead(root: string, reference: string, resolveReference: boolean): ValidateLocation | undefined {
  const committed = committedMemoryYaml(root);
  if (committed === undefined) return undefined;
  const { sha, yaml: memoryYaml } = committed;
  try {
    let found: MemoryDocumentSummary | undefined = findMemoryDocumentByIdAtRev(root, sha, memoryYaml, reference);
    if (!found && resolveReference) {
      const resolution = resolveElementReference(loadMemoryDocumentsAtRev(root, sha, memoryYaml), memoryYaml, reference);
      if (resolution.kind === 'found') found = resolution.document;
    }
    if (!found) return undefined;
    const { id, type, status } = found.frontmatter;
    if (typeof id !== 'string' || typeof type !== 'string' || !Object.keys(memoryYaml.types).includes(type) || typeof status !== 'string') {
      return undefined;
    }
    const to = submitTarget(memoryYaml, type, status, found.path);
    return { id, path: found.path, type, from: status, ...(to === undefined ? {} : { to }) };
  } catch {
    // A read that fails here only leaves the location out: the refusal being reported is `memory submit`'s own.
    return undefined;
  }
}

/** The state `memory submit` would move a `type` document in `from` to, or `undefined` when no `submit` edge leaves it. */
function submitTarget(memoryYaml: MemoryYaml, type: string, from: string, path: string): string | undefined {
  try {
    return resolveTypeTransition(memoryYaml, type, from, 'submit', path);
  } catch {
    return undefined;
  }
}

/** Whether `target` names a path, not an id (design D4 (a)): it holds a `/` (or `\`) or ends in `.md`. */
function isPathTarget(target: string): boolean {
  return /[/\\]/.test(target) || target.endsWith('.md');
}

const SYMLINK_NOT_READ = 'a symbolic link is not read as a Memory document';

/**
 * The element `target` names. An id or short reference is looked up as given. A path is resolved against the
 * project root and refused before any check, in this order (`spec-008` §6), each `CoreResult.error` at exit `1`:
 *
 * 1. outside the root: the confinement guard's refusal (`requireConfinedTarget`);
 * 2. a symbolic link — the file, or a directory on its way under the root — as every Memory scan leaves one out;
 * 3. a path no type of the committed `memory.yaml` produces (`spec-017` §1.4's token rule, `pathPatternRegExp`);
 * 4. no such file;
 * 5. a file whose frontmatter has no readable `id`;
 * 6. a file other than the one `HEAD` resolves that `id` to.
 *
 * A path that passes names the element its `id` declares, with no short-reference retry. When `HEAD` holds no
 * readable `memory.yaml`, steps 3 and 6 cannot be asked and that `id` is handed on as it is: `prepareMemoryTransition`
 * then refuses as `memory submit` would, on the missing committed configuration.
 */
function resolveValidateTarget(root: string, target: string): CoreResult<ValidateReference> {
  if (!isPathTarget(target)) return coreOk({ reference: target, resolveReference: true });

  const confined = requireConfinedTarget(root, target, 'validate');
  if (!confined.ok) return confined;
  const path = relative(root, resolve(root, target)).split(sep).join('/');

  const segments = path.split('/');
  for (let index = 1; index <= segments.length; index += 1) {
    const prefix = segments.slice(0, index).join('/');
    let isLink: boolean;
    try {
      isLink = lstatSync(join(root, prefix)).isSymbolicLink();
    } catch {
      break; // missing from here on: step 4 words it
    }
    if (isLink) {
      const where = index === segments.length ? `${path} is a symbolic link` : `${path} is reached through the symbolic link ${prefix}`;
      return coreErr({ code: 'VALIDATION', message: `${where}: ${SYMLINK_NOT_READ}` });
    }
  }

  const memoryYaml = committedMemoryYaml(root);
  if (memoryYaml !== undefined && !Object.values(memoryYaml.yaml.types).some((entry) => pathPatternRegExp(entry.path).test(path))) {
    return coreErr({ code: 'VALIDATION', message: `not a Memory document path: ${path} (no type memory.yaml declares has a path pattern that produces it)` });
  }
  const absolute = join(root, path);
  if (!existsSync(absolute) || !statSync(absolute).isFile()) return coreErr({ code: 'NOT_FOUND', message: `no such file: ${path}` });

  let id: unknown;
  try {
    id = loadMemoryDocumentSummary(root, path).frontmatter.id;
  } catch (error) {
    return coreErr({ code: 'VALIDATION', message: `cannot read the id of ${path}: ${(error as Error).message}` });
  }
  if (typeof id !== 'string' || id.trim().length === 0) {
    return coreErr({ code: 'VALIDATION', message: `cannot read the id of ${path}: its frontmatter declares no id` });
  }
  if (memoryYaml === undefined) return coreOk({ reference: id, resolveReference: false });

  let atHead: MemoryDocumentSummary | undefined;
  try {
    atHead = findMemoryDocumentByIdAtRev(root, memoryYaml.sha, memoryYaml.yaml, id);
  } catch {
    // The `dl-149` refusal of the document `HEAD` holds under that id: `prepareMemoryTransition` words it.
    atHead = undefined;
  }
  if (atHead !== undefined && atHead.path !== path) {
    return coreErr({ code: 'VALIDATION', message: `${path} declares id '${id}', which HEAD resolves to ${atHead.path}` });
  }
  return coreOk({ reference: id, resolveReference: false });
}

/** The `memory.yaml` committed at `HEAD`, with the sha it was read at, or `undefined` when there is none or it is not readable. */
function committedMemoryYaml(root: string): { readonly sha: string; readonly yaml: MemoryYaml } | undefined {
  try {
    const sha = atHeadOr(root, () => resolveRevision(root, 'HEAD'), null);
    if (sha === null) return undefined;
    const yaml = loadMemoryYamlAtRev(root, sha, 'HEAD');
    return yaml === null ? undefined : { sha, yaml };
  } catch {
    return undefined;
  }
}
