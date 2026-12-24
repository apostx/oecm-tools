// Replaces the copy of the specification with that of another commit.
// Usage: npm run spec:sync [-- <repository> [<ref>]]
// The repository is a URL or the path of a checkout, by default the published one; the ref is a
// branch, a tag or a commit, by default what a checkout has checked out, and "main" of the
// published repository. Only what is committed there is copied.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { COPY, gitObject, PARTS, type Origin } from './copy.ts';

const REPOSITORY = 'https://github.com/oecm-org/open-enterprise-context-model';

const [source = REPOSITORY, ref = source === REPOSITORY ? 'main' : 'HEAD'] = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), 'oecm-specification-'));
const git = (...args: string[]): string =>
  execFileSync('git', ['-C', work, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();

try {
  git('init', '--quiet', '--bare');
  const from = /^[a-z][a-z0-9+.-]*:\/\//i.test(source) ? source : resolve(source);
  git('fetch', '--quiet', '--depth', '1', from, ref);
  const commit = git('rev-parse', 'FETCH_HEAD');
  const parts = Object.fromEntries(
    PARTS.map((part) => [part, git('rev-parse', `FETCH_HEAD:${part}`)]),
  );
  const archive = join(work, 'copy.tar');
  git('archive', '--format', 'tar', '--output', archive, 'FETCH_HEAD', ...PARTS);

  for (const part of PARTS) rmSync(join(COPY, part), { recursive: true, force: true });
  execFileSync('tar', ['-xf', archive, '-C', COPY], { stdio: 'inherit' });
  const origin: Origin = {
    about:
      'README.md, docs, examples, schemas and spec are an unmodified copy of the specification. ' +
      'Change them in its repository, then run "npm run spec:sync" here.',
    repository: REPOSITORY,
    commit,
    parts,
  };
  writeFileSync(join(COPY, 'origin.json'), `${JSON.stringify(origin, null, 2)}\n`);

  const changed = PARTS.filter((part) => gitObject(join(COPY, part)) !== parts[part]);
  if (changed.length > 0)
    throw new Error(`the copy differs from the commit: ${changed.join(', ')}`);
  process.stdout.write(`Copied the specification at ${commit}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
