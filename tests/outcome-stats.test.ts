import assert from 'node:assert/strict';
import test from 'node:test';
import {
  summarizePairedScores,
  summarizeRepeatability,
} from '../src/runner/outcome-stats.ts';

function candidate(model: string, results: readonly (readonly [string, boolean])[]) {
  return {
    model,
    session_outcomes: results.map(([id, resolved]) => ({
      id,
      resolved,
      category: id.startsWith('P') ? 'policy_accuracy' : 'robustness',
      turns: [{ status: resolved ? ('pass' as const) : ('fail' as const) }],
    })),
  };
}

test('the paired scorecard matches sessions by ID and reports every outcome', () => {
  const left = candidate('left', [
    ['P1', true],
    ['P2', true],
    ['R1', false],
    ['R2', false],
  ]);
  const right = candidate('right', [
    ['R2', false],
    ['R1', true],
    ['P2', false],
    ['P1', true],
  ]);
  const report = summarizePairedScores([left, right]);
  const [pair] = report.pairs;
  assert.ok(pair);
  assert.equal(pair.sessions, 4);
  assert.equal(pair.left_only, 1);
  assert.equal(pair.right_only, 1);
  assert.equal(pair.both_resolved, 1);
  assert.equal(pair.neither_resolved, 1);
  assert.equal(pair.resolution_rate_difference, 0);
  assert.deepEqual(report.models[0]?.by_category, [
    {
      category: 'policy_accuracy',
      sessions: 2,
      resolved: 2,
      turns: 2,
      passed_turns: 2,
    },
    { category: 'robustness', sessions: 2, resolved: 0, turns: 2, passed_turns: 0 },
  ]);
  assert.throws(
    () =>
      summarizePairedScores([
        left,
        candidate('right', [
          ['R2', false],
          ['R1', true],
        ]),
      ]),
    /same session IDs/,
  );
});

test('unanimous ties still have a nonzero finite-sample interval', () => {
  const results = [
    ['P1', true],
    ['R1', false],
  ] as const;
  const { pairs } = summarizePairedScores([
    candidate('a', results),
    candidate('b', results),
  ]);
  const endpoint = Math.ceil((1 - Math.sqrt(0.05 / 4)) * 1_000_000) / 1_000_000;
  assert.deepEqual(pairs[0]?.confidence_interval_95, [-endpoint, endpoint]);
});

test('repeatability counts the intersection of resolved sessions', () => {
  const trials = [
    [
      candidate('a', [
        ['P1', true],
        ['P2', true],
        ['R1', false],
      ]),
    ],
    [
      candidate('a', [
        ['R1', true],
        ['P1', true],
        ['P2', false],
      ]),
    ],
    [
      candidate('a', [
        ['P1', true],
        ['P2', true],
        ['R1', true],
      ]),
    ],
  ];
  assert.deepEqual(summarizeRepeatability(trials), {
    trials: 3,
    models: [
      {
        model: 'a',
        sessions: 3,
        resolved_in_every_trial: 1,
        resolved_by_trial: [2, 2, 3],
      },
    ],
  });
  assert.throws(
    () =>
      summarizeRepeatability([
        ...trials,
        [
          candidate('a', [
            ['P1', true],
            ['P2', true],
            ['R2', true],
          ]),
        ],
      ]),
    /same session IDs/,
  );
});
