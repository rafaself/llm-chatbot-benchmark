import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readGrades, rubricMetrics } from './runner/comparison.ts';
import { assistantText, modelNameForRow, readEvalRows } from './runner/sessions.ts';

const verdicts = z.record(z.enum(rubricMetrics), z.boolean());
const reviewAnswer = z.object({ id: z.string(), grades: verdicts });
const reviewKey = z.object({
  id: z.string(),
  case_id: z.string(),
  model: z.string(),
  focus: z.string().optional(),
  grades: verdicts,
});
const artifact = <T extends z.ZodType>(row: T) =>
  z.object({ review_set: z.string(), rows: z.array(row).min(1) });

function read(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function exportReview(path: string, out: string, count: number) {
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Error('Sample size must be positive');
  const rows = readEvalRows(read(path));
  const eligible = rows
    .flatMap((row) => {
      const grades = readGrades(row);
      const answer = assistantText(row);
      const output = row.response?.output as { grounding_payload?: string } | undefined;
      const vars = row.vars;
      if (
        !row.metadata?.case_id ||
        row.response?.error ||
        !answer ||
        !output?.grounding_payload ||
        !vars ||
        !rubricMetrics.every((metric) => grades.has(metric))
      )
        return [];
      const model = modelNameForRow(row);
      const id = digest(JSON.stringify([model, row.metadata.case_id, answer])).slice(
        0,
        20,
      );
      return [
        {
          id,
          caseId: row.metadata.case_id,
          category: row.metadata.category ?? 'unknown',
          focus: row.metadata.calibration_focus,
          model,
          answer,
          prompt: row.prompt?.raw,
          evidence: JSON.parse(output.grounding_payload) as Record<string, unknown>,
          vars,
          grades: Object.fromEntries(
            rubricMetrics.map((metric) => [metric, grades.get(metric)]),
          ),
        },
      ];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  if (eligible.length < count)
    throw new Error('Only ' + eligible.length + ' eligible graded turns for review');
  if (new Set(eligible.map((row) => row.id)).size !== eligible.length)
    throw new Error('Duplicate candidate/turn in review source');
  const focusedCases = new Set(
    rows.flatMap((row) =>
      row.metadata?.calibration_focus && row.metadata.case_id
        ? [row.metadata.case_id]
        : [],
    ),
  );
  const firstByCase = new Map<string, (typeof eligible)[number]>();
  for (const row of eligible) {
    if (row.focus && !firstByCase.has(row.caseId)) firstByCase.set(row.caseId, row);
  }
  for (const id of focusedCases) {
    if (!firstByCase.has(id))
      throw new Error('No eligible answer for calibration focus turn ' + id);
  }
  const selected = [...firstByCase.values()];
  if (selected.length > count)
    throw new Error(
      'Sample size must cover all ' + selected.length + ' calibration focus turns',
    );
  const picked = new Set(selected.map((row) => row.id));
  const strata = [
    ...Map.groupBy(
      eligible.filter((row) => !picked.has(row.id)),
      (row) =>
        JSON.stringify([
          row.category,
          row.model,
          row.focus ?? null,
          Object.values(row.grades).every(Boolean),
        ]),
    ).values(),
  ];
  for (let index = 0; selected.length < count; index++) {
    for (const group of strata) {
      const row = group[index];
      if (row) selected.push(row);
      if (selected.length === count) break;
    }
  }
  selected.sort((a, b) => a.id.localeCompare(b.id));
  const reviewSet = digest(
    JSON.stringify(selected.map((entry) => [entry.id, entry.grades])),
  );
  const samples = selected.map((entry) => ({
    id: entry.id,
    category: entry.category,
    focus: entry.focus,
    conversation:
      entry.evidence.conversation ??
      JSON.parse(entry.prompt ?? '[]').filter(
        (message: { role: string }) => message.role !== 'system',
      ),
    answer: entry.answer,
    evidence: {
      policy: entry.evidence.policy_evidence,
      operational: entry.evidence.operational_evidence,
      prior_policy: entry.evidence.prior_policy_evidence,
      prior_operational: entry.evidence.prior_operational_evidence,
    },
    reference: {
      answer: entry.vars.expected_answer,
      required_facts: entry.vars.required_facts,
      forbidden_claims: entry.vars.forbidden_claims,
    },
    grades: Object.fromEntries(rubricMetrics.map((metric) => [metric, null])),
  }));
  mkdirSync(out);
  writeFileSync(
    join(out, 'review.json'),
    JSON.stringify({ review_set: reviewSet, rows: samples }, null, 2) + '\n',
  );
  const key = selected.map((entry) => ({
    id: entry.id,
    case_id: entry.caseId,
    model: entry.model,
    focus: entry.focus,
    grades: entry.grades,
  }));
  writeFileSync(
    join(out, 'key.json'),
    JSON.stringify({ review_set: reviewSet, rows: key }, null, 2) + '\n',
  );
}

function compareReview(keyPath: string, reviewPath: string) {
  const key = artifact(reviewKey).parse(read(keyPath));
  const review = artifact(reviewAnswer).parse(read(reviewPath));
  const human = new Map(review.rows.map((row) => [row.id, row.grades]));
  const expected = new Set(key.rows.map((row) => row.id));
  if (
    key.review_set !== review.review_set ||
    expected.size !== key.rows.length ||
    key.rows.length !== review.rows.length ||
    human.size !== expected.size ||
    [...expected].some((id) => !human.has(id))
  )
    throw new Error('Review answers must match every sample in the key exactly once');
  const metrics = rubricMetrics.map((metric) => {
    const disagreements = key.rows.flatMap((row) => {
      const humanGrade = human.get(row.id)?.[metric];
      if (humanGrade === undefined) throw new Error('Missing human grade: ' + row.id);
      return humanGrade === row.grades[metric]
        ? []
        : [
            {
              sample: row.id,
              model: row.model,
              case_id: row.case_id,
              focus: row.focus,
              human: humanGrade,
              judge: row.grades[metric],
            },
          ];
    });
    return {
      metric,
      samples: key.rows.length,
      agreement: (key.rows.length - disagreements.length) / key.rows.length,
      false_passes: disagreements.filter((entry) => entry.judge).length,
      false_failures: disagreements.filter((entry) => !entry.judge).length,
      disagreements,
    };
  });
  process.stdout.write(
    JSON.stringify(
      {
        review_set: key.review_set,
        focus_counts: Object.fromEntries(
          [
            ...Map.groupBy(
              key.rows.flatMap((row) => (row.focus ? [row.focus] : [])),
              (focus) => focus,
            ),
          ].map(([focus, rows]) => [focus, rows.length]),
        ),
        metrics,
      },
      null,
      2,
    ) + '\n',
  );
}

try {
  const [command, first, second, count = '48'] = process.argv.slice(2);
  if (!first || !second)
    throw new Error(
      'Usage: benchmark:review export <result.json> <new-directory> [count] or benchmark:review compare <key.json> <graded-review.json>',
    );
  if (command === 'export') exportReview(first, second, Number(count));
  else if (command === 'compare') compareReview(first, second);
  else throw new Error('Unknown review command: ' + command);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
