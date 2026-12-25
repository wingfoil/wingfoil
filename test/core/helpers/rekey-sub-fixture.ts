/**
 * task-397 — the fixture of the renamed sub-workflow cases (`spec-017` §4.8, §7.12 "The workflow form"): `life` as
 * `./rekey-fixture` builds it (an instance with no start marker, `release-line:rl-v1` adopted into `life.seed`), with
 * a phase `first` that includes the sub-workflow `sub` (one phase, `moved`), and a phase record that names
 * `sub.moved`. Then `sub` is renamed `subb`: its file, its `name:` and the `include:` of `life`.
 *
 * Not a `.test.ts` file, so Jest never collects it as a suite.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { commitAll, writeFixtureFile } from '../../storage/helpers/git-fixture';
import { buildRekeyRepo, commitWith, LIFE_FILE } from './rekey-fixture';

const life = (sub: string): string =>
  `name: life
startable: true
phases:
  - name: seed
    role: developer
    actions:
      - 'memory.add(type: release-line, version: "v1")'
  - name: first
    include: ${sub}
  - name: close
    role: approver
`;

const subYaml = (name: string): string => `name: ${name}\nincludable: true\nphases:\n  - name: moved\n    role: developer\n`;

/** The workflow `life` including `sub`; `sub.moved` finalized by a record; the instance is `life-1-plan`. */
export async function buildSubRepo(): Promise<string> {
  const root = await buildRekeyRepo({ rename: false, legacy: true });
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/life.yaml\n  - workflows/custom/sub.yaml\n');
  writeFixtureFile(root, LIFE_FILE, life('sub'));
  writeFixtureFile(root, '.wingfoil/workflows/custom/sub.yaml', subYaml('sub'));
  commitAll(root, 'life includes sub');
  commitWith(root, 'workflow: finalize life-1-plan sub.moved', { 'WingFoil-Phase': 'sub.moved completed', 'WingFoil-Instance': 'life-1-plan' });
  return root;
}

/** Rename `sub` to `subb`: the file, the `name:` and `life`'s include. */
export function renameSub(root: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/life.yaml\n  - workflows/custom/subb.yaml\n');
  writeFixtureFile(root, LIFE_FILE, life('subb'));
  writeFixtureFile(root, '.wingfoil/workflows/custom/subb.yaml', subYaml('subb'));
  // `sub.yaml` is removed so that `sub` is no longer declared.
  rmSync(join(root, '.wingfoil', 'workflows', 'custom', 'sub.yaml'));
  commitAll(root, 'rename workflow sub to subb');
}
