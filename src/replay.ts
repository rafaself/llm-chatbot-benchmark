import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { developmentDatasetPath, loadDataset } from './dataset.ts';
import {
  compareModels,
  renderComparison,
  type Comparison,
} from './runner/comparison.ts';
import { readEvalRows } from './runner/sessions.ts';

const snapshot = new URL('../evaluation/official-results/v0.0.1/', import.meta.url);
const release = z.object({
  evaluation: z.object({
    models: z.array(z.string()).min(1),
    dataset_sha256: z.string(),
  }),
});
const metadata = z.object({
  run_id: z.string(),
  created_at: z.string(),
  git_revision: z.string().nullable(),
  source_hashes: z.record(z.string(), z.string()),
  selected_cases_sha256: z.string(),
  providers: z.unknown(),
  judge: z.unknown(),
  parameters: z.record(z.string(), z.unknown()),
});

function json(path: string | URL): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function replayArchive(dataset = developmentDatasetPath) {
  const rows = readEvalRows(json(new URL('result.json', snapshot)));
  const { evaluation } = release.parse(json(new URL('release.json', snapshot)));
  if (
    createHash('sha256').update(readFileSync(dataset)).digest('hex') !==
    evaluation.dataset_sha256
  )
    throw new Error('Archive replay requires the original v0.0.1 development dataset');
  const result = compareModels(
    rows,
    loadDataset(dataset),
    evaluation.models,
    'archive',
  );
  process.stdout.write(renderComparison(result));
}

function reliability(paths: string[]) {
  if (paths.length < 2) throw new Error('Pass at least two live comparison.json files');
  const runs = paths.map((path) => {
    const meta = metadata.parse(json(join(dirname(path), 'metadata.json')));
    const parameters = { ...meta.parameters };
    delete parameters.output;
    const { run_id, created_at, ...inputs } = meta;
    const comparison = json(path) as Comparison;
    if (comparison.evidence !== 'live' || !comparison.complete)
      throw new Error('Reliability requires complete live runs: ' + path);
    return {
      id: JSON.stringify([run_id, created_at]),
      fingerprint: JSON.stringify({ ...inputs, parameters }),
      comparison,
    };
  });
  if (new Set(runs.map((run) => run.id)).size !== runs.length)
    throw new Error('Pass distinct run artifacts for independent reliability trials');
  const [first] = runs;
  if (!first || runs.some((run) => run.fingerprint !== first.fingerprint))
    throw new Error(
      'Reliability trials must have identical cases, sources and configuration',
    );
  const models = first.comparison.models.map((model) => {
    const outcomes = runs.map((run) => {
      const entry = run.comparison.models.find(
        (candidate) => candidate.model === model.model,
      );
      const trials = new Map(
        entry?.session_outcomes.map((session) => [session.id, session.resolved]),
      );
      if (
        trials.size !== model.sessions ||
        model.session_outcomes.some((session) => !trials.has(session.id))
      )
        throw new Error(
          'Reliability trial lacks the same session coverage for ' + model.model,
        );
      return trials;
    });
    return {
      model: model.model,
      sessions: model.sessions,
      resolved_in_every_trial: model.session_outcomes.filter((session) =>
        outcomes.every((trial) => trial.get(session.id)),
      ).length,
      resolved_by_trial: outcomes.map(
        (trial) => [...trial.values()].filter(Boolean).length,
      ),
    };
  });
  process.stdout.write(JSON.stringify({ trials: runs.length, models }, null, 2) + '\n');
}

try {
  const [command, ...paths] = process.argv.slice(2);
  if (!command || command === 'archive') replayArchive(paths[0]);
  else if (command === 'reliability') reliability(paths);
  else
    throw new Error(
      'Usage: benchmark:replay [archive [original-dataset] | reliability <comparison.json> ...]',
    );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
