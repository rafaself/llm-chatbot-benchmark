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

test('official promotion rejects extra private artifacts with valid checksums', () => {
  for (const artifact of ['result.json', 'stats.md']) {
    const temp = mkdtempSync(join(tmpdir(), 'sonora-release-'));
    const path = 'private-holdout-run/' + artifact;
    const content = '{}\n';
    try {
      mkdirSync(join(temp, 'private-holdout-run'));
      writeFileSync(join(temp, path), content);
      const hash = createHash('sha256').update(content).digest('hex');
      writeFileSync(join(temp, 'SHA256SUMS'), hash + '  ' + path + '\n');
      assert.throws(() => verify(temp), {
        message: 'Unexpected release artifact ' + path,
      });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
});
