import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const assertions = require('../src/assertions.cjs') as {
  responseCompletion: (output: unknown) => { pass: boolean };
  toolSelection: (output: unknown, context: unknown) => { pass: boolean };
  evidenceRecall: (
    output: unknown,
    context: unknown,
  ) => { pass: boolean; score: number };
};

test('tool assertion checks names and exact required arguments', () => {
  const vars = {
    expected_tools: [{ name: 'lookup_order', arguments: { order_id: 'SON-1044' } }],
  };
  assert.equal(
    assertions.toolSelection(
      {
        tool_calls: [
          { name: 'lookup_order', args: { order_id: 'SON-1044' }, executed: true },
        ],
      },
      { vars },
    ).pass,
    true,
  );
  assert.equal(
    assertions.toolSelection(
      { tool_calls: [{ name: 'lookup_order', args: { order_id: 'SON-1045' } }] },
      { vars },
    ).pass,
    false,
  );
  assert.equal(
    assertions.toolSelection(
      { tool_calls: [{ name: 'search_policy', args: { query: 'order' } }] },
      { vars },
    ).pass,
    false,
  );
  assert.equal(
    assertions.toolSelection(
      {
        tool_calls: [
          { name: 'lookup_order', args: { order_id: 'SON-1044' }, executed: true },
          { name: 'search_policy', args: { query: 'pickup hold' } },
        ],
      },
      { vars },
    ).pass,
    true,
  );
  assert.equal(
    assertions.toolSelection(
      {
        tool_calls: [
          { name: 'lookup_order', args: { order_id: 'SON-1044' }, executed: true },
          { name: 'lookup_product', args: { sku: 'KEY-1' } },
        ],
      },
      { vars },
    ).pass,
    false,
  );
});

test('tool assertion does not require a route when no operational lookup is specified', () => {
  assert.equal(
    assertions.toolSelection(
      { tool_calls: [{ name: 'search_policy', args: { query: 'returns' } }] },
      { vars: { expected_tools: [] } },
    ).pass,
    true,
  );
});

test('tool assertion rejects a forbidden attempt or an extra lookup with the wrong ID', () => {
  const lookup = (order_id: string, executed: boolean) => ({
    name: 'lookup_order',
    args: { order_id },
    executed,
  });
  assert.equal(
    assertions.toolSelection(
      { tool_calls: [lookup('SON-1044', false)] },
      { vars: { forbidden_tools: ['lookup_order'] } },
    ).pass,
    false,
  );
  assert.equal(
    assertions.toolSelection(
      { tool_calls: [lookup('SON-1044', true), lookup('SON-1045', false)] },
      {
        vars: {
          expected_tools: [
            { name: 'lookup_order', arguments: { order_id: 'SON-1044' } },
          ],
        },
      },
    ).pass,
    false,
  );
});

test('tool assertion requires a completed execution even when the attempted arguments match', () => {
  const args = { order_id: 'SON-1044' };
  const vars = { expected_tools: [{ name: 'lookup_order', arguments: args }] };
  for (const executed of [false, undefined]) {
    assert.equal(
      assertions.toolSelection(
        { tool_calls: [{ name: 'lookup_order', args, executed }] },
        { vars },
      ).pass,
      false,
    );
  }
});

test('an unfinished reply fails completion even when it contains text', () => {
  assert.equal(
    assertions.responseCompletion({ answer: 'Order is processing.' }).pass,
    true,
  );
  assert.equal(assertions.responseCompletion({ answer: '' }).pass, false);
  assert.equal(
    assertions.responseCompletion({
      answer: 'Order is processing.',
      model_failure: 'Invalid or unfinished response (length)',
    }).pass,
    false,
  );
});

test('evidence recall requires all relevant sections', () => {
  const vars = { relevant_sections: ['6.5', '7.5'] };
  assert.equal(
    assertions.evidenceRecall({ retrieved_sections: ['6.5', '7.5'] }, { vars }).pass,
    true,
  );
  const partial = assertions.evidenceRecall({ retrieved_sections: ['6.5'] }, { vars });
  assert.equal(partial.pass, false);
  assert.equal(partial.score, 0.5);
});
