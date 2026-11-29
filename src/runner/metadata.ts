import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import pkg from '../../package.json' with { type: 'json' };
import benchmark from '../../evaluation/benchmark.json' with { type: 'json' };
import { workflowDatasetPath } from '../dataset.ts';
import type { RunnerOptions } from './cli.ts';
import { ROOT, sessionCount, type PreparedRun } from './config.ts';
import { hashCaseCoverage } from './coverage.ts';

export function createMetadata(options: RunnerOptions, prepared: PreparedRun) {
  const hash = (data: string | Buffer) =>
    createHash('sha256').update(data).digest('hex');
  const sourceFiles = (directory: string): string[] =>
    readdirSync(join(ROOT, directory)).flatMap((name) => {
      const path = join(directory, name);
      return statSync(join(ROOT, path)).isDirectory()
        ? sourceFiles(path)
        : name.endsWith('.ts')
          ? [path]
          : [];
    });
  const sources = [
    'evaluation/promptfooconfig.yaml',
    'evaluation/benchmark.json',
    'src/assertions.cjs',
    'evaluation/config/models.json',
    'evaluation/config/prices.json',
    'evaluation/prompts/chat.json',
    'package.json',
    'package-lock.json',
    'scripts/benchmark-automated-review.ts',
    ...sourceFiles('src'),
  ];
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : undefined;
  };
  const coverage = new Map(
    [...Map.groupBy(prepared.tests, (test) => test.metadata.conversationId)].map(
      ([id, turns]) => [
        id,
        {
          category: turns[0]?.metadata.category ?? 'unknown',
          turns: turns.map((turn) => turn.vars.id),
        },
      ],
    ),
  );
  return {
    created_at: new Date().toISOString(),
    mode: options.live ? 'live' : 'smoke',
    evidence: options.prepareOnly
      ? 'unexecuted'
      : options.live
        ? 'live_attempt'
        : 'fixture',
    git_revision: git('rev-parse', 'HEAD') || null,
    git_dirty: git('status', '--porcelain') !== '',
    benchmark_id: benchmark.id,
    benchmark_version: benchmark.version,
    models: options.live ? prepared.selected : ['offline-fixture'],
    providers: prepared.config.providers,
    judge: prepared.judge,
    case_count: prepared.tests.length,
    session_count: sessionCount(prepared.tests),
    categories: [
      ...new Set(prepared.tests.map((test) => test.vars.expected_category)),
    ].sort(),
    selected_cases_sha256: hash(JSON.stringify(prepared.tests)),
    case_coverage_sha256: hashCaseCoverage(coverage),
    parameters: options,
    planned_max_requests: prepared.plannedRequests,
    versions: { promptfoo: pkg.devDependencies.promptfoo, ...pkg.dependencies },
    source_hashes: {
      dataset: hash(readFileSync(resolve(options.dataset))),
      ...(options.calibration
        ? { calibration_workflow_dataset: hash(readFileSync(workflowDatasetPath)) }
        : {}),
      ...(prepared.registrySource === undefined
        ? {}
        : { selected_registry: hash(prepared.registrySource) }),
      policy: hash(
        readFileSync(join(ROOT, 'evaluation/datasets/sonora_store_policy.md')),
      ),
      operational_database: hash(
        readFileSync(join(ROOT, 'evaluation/datasets/sonora_store_database.sqlite')),
      ),
      ...Object.fromEntries(
        sources.map((file) => [file, hash(readFileSync(join(ROOT, file)))]),
      ),
    },
  };
}
