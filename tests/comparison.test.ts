import assert from 'node:assert/strict';
import test from 'node:test';
import { contextSessionPath, loadDataset } from '../src/dataset.ts';
import { compareModels } from '../src/runner/comparison.ts';
import type { SessionTurnResult } from '../src/runner/sessions.ts';

test('resolution excludes directness and exact recall and requires the full candidate/turn matrix', () => {
  const cases = loadDataset(contextSessionPath);
  const rows: SessionTurnResult[] = cases.map((turn) => ({
    provider: { label: 'model-a' },
    metadata: turn.metadata,
    response: { conversationOutput: 'An answer' },
    success: false,
    gradingResult: {
      componentResults: [
        'answer_quality',
        'groundedness',
        'tool_accuracy',
        'evidence_recall',
        'directness',
      ].map((metric) => ({
        assertion: { metric },
        pass:
          metric !== (turn.metadata.turnIndex === 1 ? 'evidence_recall' : 'directness'),
      })),
    },
  }));
  const complete = compareModels(rows, cases, ['model-a'], 'fixture');
  assert.equal(complete.complete, true);
  assert.equal(complete.models[0]?.resolved, 1);
  assert.equal(complete.models[0]?.directness_only_failures, 2);
  assert.equal(complete.models[0]?.evidence_recall_only_failures, 1);
  assert.equal(complete.models[0]?.legacy_passed, 0);

  const missing = compareModels(rows, cases, ['model-a', 'model-b'], 'fixture');
  assert.equal(missing.complete, false);
  assert.equal(missing.models[1]?.missing, 3);
  assert.equal(missing.models[1]?.resolved, 0);

  const directness = rows[0]?.gradingResult?.componentResults?.find(
    (component) => component.assertion?.metric === 'directness',
  );
  assert.ok(directness);
  directness.metadata = { graderError: true };
  const advisoryError = compareModels(rows, cases, ['model-a'], 'fixture');
  assert.equal(advisoryError.complete, false);
  assert.equal(advisoryError.models[0]?.resolved, 1);
  assert.equal(advisoryError.models[0]?.grader_errors, 1);

  const grade = rows[0]?.gradingResult?.componentResults?.[0];
  assert.ok(grade);
  grade.metadata = { graderError: true };
  const graderError = compareModels(rows, cases, ['model-a'], 'fixture');
  assert.equal(graderError.complete, false);
  assert.equal(graderError.models[0]?.grader_errors, 1);
  assert.equal(graderError.models[0]?.resolved, 0);
});

test('unfinished model replies are completed outcomes and provider failures block the matrix', () => {
  const cases = loadDataset(contextSessionPath).slice(0, 1);
  const [first] = cases;
  assert.ok(first);
  const row: SessionTurnResult = {
    provider: { label: 'model-a' },
    metadata: {
      ...first.metadata,
      model_failure: 'Invalid or unfinished response (length)',
    },
    response: { conversationOutput: '' },
  };
  const comparison = compareModels([row], cases, ['model-a'], 'fixture');
  assert.equal(comparison.complete, true);
  assert.equal(comparison.models[0]?.resolved, 0);
  assert.equal(comparison.models[0]?.unfinished_replies, 1);
  assert.equal(comparison.models[0]?.target_errors, 0);

  row.metadata = first.metadata;
  row.response = { error: 'provider not responding' };
  const missing = compareModels([row], cases, ['model-a'], 'fixture');
  assert.equal(missing.complete, false);
  assert.equal(missing.models[0]?.target_errors, 1);
});
