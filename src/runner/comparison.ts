import type { EvalTurn } from '../dataset.ts';
import { assistantText, modelNameForRow, type SessionTurnResult } from './sessions.ts';

export const rubricMetrics = ['answer_quality', 'groundedness', 'directness'] as const;
const metrics = [...rubricMetrics, 'tool_accuracy', 'evidence_recall'] as const;
const requiredMetrics = ['answer_quality', 'groundedness', 'tool_accuracy'] as const;
type Metric = (typeof metrics)[number];
type Status =
  'pass' | 'fail' | 'target_error' | 'grader_error' | 'missing' | 'duplicate';
interface TurnScore {
  id: string;
  category: string;
  status: Status;
  failed?: Metric[];
  legacy_pass?: boolean;
  ungraded_metrics?: Metric[];
  model_failure?: string;
}

export function readGrades(row: SessionTurnResult) {
  const grades = new Map<Metric, boolean>();
  for (const metric of metrics) {
    const results =
      row.gradingResult?.componentResults?.filter(
        (result) => result.assertion?.metric === metric,
      ) ?? [];
    const [result] = results;
    if (
      results.length === 1 &&
      typeof result?.pass === 'boolean' &&
      !result.metadata?.graderError
    ) {
      grades.set(metric, result.pass);
    }
  }
  return grades;
}

function scoreTurn(turn: EvalTurn, rows: SessionTurnResult[]): TurnScore {
  const base = { id: turn.vars.id, category: turn.metadata.category };
  const [row] = rows;
  if (rows.length !== 1 || !row) {
    const status: Status = rows.length ? 'duplicate' : 'missing';
    return { ...base, status };
  }
  if (row.response?.error) {
    return { ...base, status: 'target_error' };
  }
  if (row.metadata?.model_failure) {
    return { ...base, status: 'fail', model_failure: row.metadata.model_failure };
  }
  if (!assistantText(row)) {
    return { ...base, status: 'target_error' };
  }
  const grades = readGrades(row);
  const ungraded = metrics.filter((metric) => !grades.has(metric));
  if (requiredMetrics.some((metric) => !grades.has(metric))) {
    return { ...base, status: 'grader_error', ungraded_metrics: ungraded };
  }
  const failed = metrics.filter((metric) => grades.get(metric) === false);
  const status: Status = requiredMetrics.some((metric) => grades.get(metric) === false)
    ? 'fail'
    : 'pass';
  return {
    ...base,
    status,
    failed,
    legacy_pass: row.success === true,
    ...(ungraded.length ? { ungraded_metrics: ungraded } : {}),
  };
}

function summarizeSessions(sessions: Array<{ resolved: boolean; turns: TurnScore[] }>) {
  const turns = sessions.flatMap((session) => session.turns);
  const failures = Object.fromEntries(
    metrics.map((metric) => [
      metric,
      turns.filter((turn) => turn.failed?.includes(metric)).length,
    ]),
  );
  return {
    sessions: sessions.length,
    resolved: sessions.filter((session) => session.resolved).length,
    turns: turns.length,
    passed: turns.filter((turn) => turn.status === 'pass').length,
    legacy_passed: turns.filter((turn) => turn.legacy_pass).length,
    directness_only_failures: turns.filter(
      (turn) => turn.failed?.length === 1 && turn.failed[0] === 'directness',
    ).length,
    evidence_recall_only_failures: turns.filter(
      (turn) => turn.failed?.length === 1 && turn.failed[0] === 'evidence_recall',
    ).length,
    unfinished_replies: turns.filter((turn) => turn.model_failure).length,
    target_errors: turns.filter((turn) => turn.status === 'target_error').length,
    grader_errors: turns.filter((turn) => turn.ungraded_metrics?.length).length,
    missing: turns.filter((turn) => turn.status === 'missing').length,
    duplicates: turns.filter((turn) => turn.status === 'duplicate').length,
    failures_by_metric: failures,
  };
}

export function compareModels(
  rows: SessionTurnResult[],
  tests: EvalTurn[],
  models: string[],
  evidence: 'live' | 'fixture' | 'archive',
) {
  const testIds = new Set(tests.map((test) => test.vars.id));
  const modelNames = new Set(models);
  const groups = new Map<string, SessionTurnResult[]>();
  const sessions = Map.groupBy(tests, (test) => test.metadata.conversationId);
  let unexpected = 0;
  for (const row of rows) {
    const model = modelNameForRow(row);
    const id = row.metadata?.case_id;
    if (!id || !testIds.has(id) || !modelNames.has(model)) {
      unexpected++;
      continue;
    }
    const key = JSON.stringify([model, id]);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const byModel = models.map((model) => {
    const scores = [...sessions].map(([id, planned]) => {
      const turns = planned.map((test) =>
        scoreTurn(test, groups.get(JSON.stringify([model, test.vars.id])) ?? []),
      );
      return {
        id,
        category: planned[0]?.metadata.category ?? 'unknown',
        resolved: turns.every((turn) => turn.status === 'pass'),
        turns,
      };
    });
    return {
      model,
      ...summarizeSessions(scores),
      by_category: [...Map.groupBy(scores, (score) => score.category)]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([category, categoryScores]) => ({
          category,
          ...summarizeSessions(categoryScores),
        })),
      session_outcomes: scores,
    };
  });
  return {
    evidence,
    complete:
      unexpected === 0 &&
      byModel.every(
        (model) =>
          !(
            model.target_errors ||
            model.grader_errors ||
            model.missing ||
            model.duplicates
          ),
      ),
    unexpected_rows: unexpected,
    models: byModel,
  };
}

export type Comparison = ReturnType<typeof compareModels>;

export function renderComparison(comparison: Comparison) {
  const lines = [
    '# Sonora session resolution',
    '',
    'Evidence: ' +
      comparison.evidence +
      '. Complete outcome matrix: ' +
      (comparison.complete ? 'yes' : 'no') +
      '.',
    '',
    'Resolution requires a completed reply and passing grades for answer quality, groundedness, and tool use on every turn. Exact section recall and directness are diagnostics. Denominators include all planned cases.',
    '',
    '| Model | Resolved sessions | Passed turns | Directness only | Exact recall only | Unfinished replies | Target errors | Grader errors | Missing / duplicate turns |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...comparison.models.map(
      (model) =>
        `| ${model.model} | ${model.resolved}/${model.sessions} | ${model.passed}/${model.turns} | ${model.directness_only_failures} | ${model.evidence_recall_only_failures} | ${model.unfinished_replies} | ${model.target_errors} | ${model.grader_errors} | ${model.missing} / ${model.duplicates} |`,
    ),
    '',
    '| Model | Category | Resolved sessions | Passed turns | Answer / grounding / tool / evidence failures |',
    '| --- | --- | --- | --- | --- |',
    ...comparison.models.flatMap((model) =>
      model.by_category.map(
        (category) =>
          `| ${model.model} | ${category.category} | ${category.resolved}/${category.sessions} | ${category.passed}/${category.turns} | ${['answer_quality', 'groundedness', 'tool_accuracy', 'evidence_recall'].map((metric) => category.failures_by_metric[metric]).join(' / ')} |`,
      ),
    ),
  ];
  return lines.join('\n') + '\n';
}
