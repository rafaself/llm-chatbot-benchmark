import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { meteredBedrockFetch } from '../src/runner/metered-bedrock.ts';
import { initializeSpend } from '../src/runner/spend.ts';

test('metering reserves before dispatch and retains a reservation when usage is missing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sonora-meter-'));
  try {
    const ledger = join(root, 'spend.jsonl');
    const model = 'us.amazon.nova-2-lite-v1:0';
    initializeSpend(ledger, 700_000_000);
    let calls = 0;
    const read = () =>
      readFileSync(ledger, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    const send: typeof fetch = async () => {
      assert.equal(read().at(-1)?.event, 'reserve');
      calls++;
      return calls === 1
        ? Response.json({ usage: { inputTokens: 400, outputTokens: 25 } })
        : Response.json({});
    };
    const metered = meteredBedrockFetch(model, 'us-east-1', ledger, send);
    const url =
      'https://bedrock-runtime.us-east-1.amazonaws.com/model/' + model + '/converse';
    const request = {
      method: 'POST',
      body: JSON.stringify({ inferenceConfig: { maxTokens: 100 } }),
    };
    await assert.rejects(
      metered('https://example.invalid', request),
      /Unexpected endpoint/,
    );
    assert.equal(calls, 0);
    await metered(url, request);
    assert.equal(read().at(-1)?.nanos, 182500);
    await metered(url, request);
    await assert.rejects(metered(url, request), /Spend ceiling/);
    assert.equal(calls, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
