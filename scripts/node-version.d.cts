/** The version `<root>/.nvmrc` declares, or `null` when the file is missing or is not `X.Y.Z`. */
export function declaredNode(root: string): string | null;

/**
 * `null` when `declared` and `running` are the same version (a leading `v` ignored in both), otherwise the message
 * naming both and the baseline the run must not be compared with.
 */
export function nodeMismatch(declared: string, running: string): string | null;
