import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';

test('production mounts the canonical business session without the partial integration gateway', () => {
  const entry = readFileSync(
    new URL('../app/page.tsx', import.meta.url),
    'utf8',
  );
  assert.match(entry, /<WorkbenchApp\s*\/>/);
  assert.doesNotMatch(entry, /CompactEntry|LiveWorkbench|iframe|design-review/);
});

test('approved page templates and design system remain exactly the verified reference source', () => {
  const baseline = JSON.parse(
    readFileSync(
      new URL('./fixtures/approved-interface.json', import.meta.url),
      'utf8',
    ),
  );
  for (const [name, expected] of Object.entries(baseline.sha256)) {
    const source = readFileSync(
      new URL(`../public/design-review/${name}`, import.meta.url),
    );
    assert.equal(
      createHash('sha256').update(source).digest('hex'),
      expected,
      `${name}: approved design changed; obtain an explicit design change before updating this baseline`,
    );
  }
});

test('production build replaces stale preview entry with canonical navigation and preserves reference source', async () => {
  const { mkdtemp, mkdir, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { finalizeBuiltInterface } =
    await import('../scripts/finalize-built-interface.mjs');
  const directory = await mkdtemp(path.join(tmpdir(), 'canonical-interface-'));
  try {
    await mkdir(path.join(directory, 'design-review'));
    await finalizeBuiltInterface(directory);
    const html = await readFile(
      path.join(directory, 'design-review/index.html'),
      'utf8',
    );
    assert.match(html, /new URL\('\/', window.location.origin\)/);
    assert.match(html, /target.hash = window.location.hash/);
    assert.match(html, /target.search = window.location.search/);
    assert.doesNotMatch(html, /LiveWorkbench|app\.js|iframe/);
    const pkg = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    assert.equal(
      pkg.scripts.postbuild,
      'node scripts/finalize-built-interface.mjs',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
