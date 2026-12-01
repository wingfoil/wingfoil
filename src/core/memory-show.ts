/**
 * `wingfoil memory show <id>` and the one lookup it shares with the `wingfoil://memory/{type}/{id}` Resource
 * (task-372, `dl-200` (a); `spec-008` §12's `memory show` row, `spec-006` §3's Memory table, `spec-004` §2.2; design
 * D2 (a)).
 *
 * {@link loadMemoryDocument} is the single-document Resource's lookup, moved here so the Resource handler
 * (`src/mcp/memory-resource.ts`) and {@link memoryShowFn} read through one function and cannot drift: the document
 * of that type and id, archived ones included, its whole file, and the warnings of the files the type could hold
 * that the lookup could not read. `memory show` prints the Resource's `metadata` (`id`, `type`, `status`, `title`),
 * then `path`, then `text`, and the warnings as its success warnings.
 *
 * It also holds {@link loadWorkingTreeMemoryYaml}, the working-tree `memory.yaml` read of the two reads that live
 * outside `./index.ts` (`memory show`, `memory types`, `./memory-types.ts`), refused as every read-only query
 * refuses it.
 */
import { join } from 'path';

import {
  ambiguousReferenceError,
  findMemoryDocumentById,
  findMemoryDocumentByTypeAndId,
  loadMemoryDocuments,
  resolveElementReference,
  type MemoryDocumentSummary,
  type MemoryYaml,
} from '../memory';
import { readDocument } from '../storage';
import { DiagnosticsError, formatDiagnostic, ValidationError, type Diagnostic } from '../validation';

import { requireInitializedProject } from './init';
import { ConfigFileUnreadableError, loadMemoryYaml } from './loaders';
import { missingOperandReason, type CoreFn } from './registry';
import { coreErr, coreOk, type CoreResult } from './types';
import { UsageError } from './usage-error';

/**
 * One Memory document as the `wingfoil://memory/{type}/{id}` Resource serves it, and as `memory show` prints it: the
 * Resource's `metadata` — `id`, `type`, `status`, `title`, the document's own frontmatter values, in that order —,
 * then `path`, root-relative, then `text`, the whole file, frontmatter and body, byte for byte.
 */
export interface MemoryShowRecord {
  readonly id: unknown;
  readonly type: unknown;
  readonly status: unknown;
  readonly title: unknown;
  readonly path: string;
  readonly text: string;
}

/** What {@link loadMemoryDocument} found: the document, when the type holds one with that id, and the warnings. */
export interface LoadedMemoryDocument {
  /** The document, or `undefined` when no document of the type carries the id. */
  readonly document?: MemoryShowRecord;
  /**
   * The files the lookup could not read on its way, among those the type can hold (task-195, `bug-231`; task-314,
   * `bug-283`), each a formatted `W_MEMORY_UNREADABLE` line: beside the document when found, and the refusal's details
   * when not, since the document may be one of them.
   */
  readonly warnings: readonly string[];
}

/**
 * The one lookup of a Memory document by type and id (design D2 (a)): `findMemoryDocumentByTypeAndId` with
 * `includeArchived: true` — REQ-STATE-06 keeps an archived document "present on disk and in git history", and
 * addressing one by id is explicit retrieval (task-171, `dl-038` option 1) — then the resolved path's raw bytes,
 * since `spec-004` §2.2 wants the full file, not the re-serialized parsed frontmatter.
 *
 * `type` is not checked against `memoryYaml`: the caller refuses an undeclared type in its own words.
 */
export function loadMemoryDocument(root: string, memoryYaml: MemoryYaml, type: string, id: string): LoadedMemoryDocument {
  const diagnostics: Diagnostic[] = [];
  const doc = findMemoryDocumentByTypeAndId(root, memoryYaml, type, id, {
    includeArchived: true,
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });
  const warnings = diagnostics.map(formatDiagnostic);
  if (!doc) return { warnings };
  const document: MemoryShowRecord = {
    id: doc.frontmatter.id,
    type: doc.frontmatter.type,
    status: doc.frontmatter.status,
    title: doc.frontmatter.title,
    path: doc.path,
    text: readDocument(join(root, doc.path)),
  };
  return { document, warnings };
}

/**
 * The working tree's `memory.yaml` for a read: a root with no `.wingfoil/` is refused first with the shared
 * not-initialized message (`requireInitializedProject`), then the loader's failures map as `./index.ts`'s
 * `coreErrorOf` maps them — a `spec-003` diagnostics error and a `ValidationError` as `VALIDATION`, an unreadable file
 * as `IO`, a missing one as `NOT_FOUND` —; anything else is a programmer bug and propagates.
 */
export function loadWorkingTreeMemoryYaml(root: string): CoreResult<MemoryYaml> {
  const initialized = requireInitializedProject(root);
  if (!initialized.ok) return initialized;
  try {
    return coreOk(loadMemoryYaml(root));
  } catch (error) {
    if (error instanceof DiagnosticsError) return coreErr({ code: 'VALIDATION', message: error.message, details: { diagnostics: error.diagnostics } });
    if (error instanceof ValidationError) return coreErr({ code: 'VALIDATION', message: error.message, details: { issues: error.issues } });
    if (error instanceof ConfigFileUnreadableError) return coreErr({ code: 'IO', message: error.message });
    const errno = error as NodeJS.ErrnoException | null;
    if (errno && errno.code === 'ENOENT') return coreErr({ code: 'NOT_FOUND', message: errno.message });
    throw error;
  }
}

/** `wingfoil memory show <id>` params: the id, or a short reference (`spec-008` §7), rides the bare positional. */
export interface MemoryShowParams {
  readonly root: string;
  readonly positional?: string;
}

/**
 * `memory show` `CoreOperation.fn` (task-372, `mutates: false`, the working tree, `spec-008` §11): finds the element's
 * type by its id — a full id, else a short reference, as `memory history` resolves it, the full id from then on —
 * then reads it through {@link loadMemoryDocument}, so the record and the warnings are the Resource's, scoped to the
 * type. An id no document carries, or a document whose `type` `memory.yaml` does not declare (where the Resource
 * answers `resource not found`), is `NOT_FOUND`, `document not found: <id>`, exit `1`; an ambiguous short reference
 * is `memory history`'s `CONFLICT`. An absent or blank `<id>` is the registrar's missing-operand usage error, for a
 * caller that bypasses the registrar (`task-371`'s `CorePositional` contract).
 */
export const memoryShowFn: CoreFn<unknown, MemoryShowRecord> = async (params) => {
  const { root, positional: reference } = params as MemoryShowParams;
  if (reference === undefined || reference.trim().length === 0) throw new UsageError(missingOperandReason('id'));

  const loaded = loadWorkingTreeMemoryYaml(root);
  if (!loaded.ok) return loaded;
  const memoryYaml = loaded.value;

  // The element's type, from its id: the lookup's own warnings are not reported, since the type-scoped read below
  // reports the files that type could hold, as the Resource does.
  let found: MemoryDocumentSummary | undefined = findMemoryDocumentById(root, memoryYaml, reference);
  if (!found) {
    const resolution = resolveElementReference(loadMemoryDocuments(root, memoryYaml), memoryYaml, reference);
    if (resolution.kind === 'ambiguous') return coreErr(ambiguousReferenceError(reference, resolution.candidates));
    if (resolution.kind === 'found') found = resolution.document;
  }
  const notFound = coreErr<MemoryShowRecord>({ code: 'NOT_FOUND', message: `document not found: ${reference}` });
  if (!found) return notFound;
  const type = found.frontmatter.type;
  if (typeof type !== 'string' || !Object.keys(memoryYaml.types).includes(type)) return notFound;

  const read = loadMemoryDocument(root, memoryYaml, type, String(found.frontmatter.id));
  return read.document === undefined ? notFound : coreOk(read.document, undefined, read.warnings);
};
