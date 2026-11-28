import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verify } from '../scripts/benchmark-release.ts';
import { hashCaseCoverage } from '../src/runner/coverage.ts';

test('case coverage binds session IDs, categories, and ordered turns', () => {
  const first = { category: 'returns', turns: ['t1', 't2'] };
  const second = { category: 'orders', turns: ['t3'] };
  const hash = hashCaseCoverage(
    new Map([
      ['s1', first],
      ['s2', second],
    ]),
  );
  assert.equal(
    hash,
    hashCaseCoverage(
      new Map([
        ['s2', second],
        ['s1', first],
      ]),
    ),
  );
  for (const changedFirst of [
    { ...first, category: 'orders' },
    { ...first, turns: ['t1', 't4'] },
    { ...first, turns: ['t2', 't1'] },
  ]) {
    assert.notEqual(
      hash,
      hashCaseCoverage(
        new Map([
          ['s1', changedFirst],
          ['s2', second],
        ]),
      ),
    );
  }
  assert.notEqual(
    hash,
    hashCaseCoverage(
      new Map([
        ['s3', first],
        ['s2', second],
      ]),
    ),
  );
});

test('official promotion rejects raw private traces even with a valid checksum', () => {
  const temp = mkdtempSync(join(tmpdir(), 'sonora-release-'));
  const trace = 'private-holdout-run/result.json';
  const content = '{}\n';
  try {
    mkdirSync(join(temp, 'private-holdout-run'));
    writeFileSync(join(temp, trace), content);
    const hash = createHash('sha256').update(content).digest('hex');
    writeFileSync(join(temp, 'SHA256SUMS'), hash + '  ' + trace + '\n');
    assert.throws(
      () => verify(temp),
      /Unexpected release artifact private-holdout-run\/result\.json/,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
