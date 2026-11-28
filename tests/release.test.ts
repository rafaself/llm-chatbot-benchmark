import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verify } from '../scripts/benchmark-release.ts';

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
