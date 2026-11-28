import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { hashCaseCoverage } from '../src/runner/coverage.ts';
import {
  summarizePairedScores,
  summarizeRepeatability,
} from '../src/runner/outcome-stats.ts';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const gitSha = z.string().regex(/^[a-f0-9]{40}$/);
const version = z.string().regex(/^\d+\.\d+\.\d+$/);
const name = z.string().trim().min(1);
const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const route = z.object({ label: name, id: name, config: z.record(name, z.unknown()) });
const runIdentity = z.object({
  benchmark_id: name,
  benchmark_version: version,
  models: z.array(name).min(1),
  providers: z.array(route).min(1),
  judge: z.object({ id: name, config: z.record(name, z.unknown()) }),
  source_hashes: z.record(name, sha256),
  selected_cases_sha256: sha256,
  case_coverage_sha256: sha256,
  case_count: z.number().int().positive(),
  session_count: z.number().int().positive(),
  planned_max_requests: z.number().int().positive(),
  parameters: z.record(name, z.unknown()),
});
const runMetadata = runIdentity.extend({
  created_at: timestamp,
  finished_at: timestamp.optional(),
  mode: z.literal('live'),
  evidence: z.enum(['live_attempt', 'unexecuted']),
  grading_complete: z.boolean().optional(),
  git_revision: gitSha,
  git_dirty: z.literal(false),
});
const protocolSchema = z.strictObject({
  schema_version: z.literal(1),
  frozen_at: timestamp,
  stages: z.strictObject({
    calibration: runIdentity,
    heldout: runIdentity,
    'private-holdout': runIdentity,
    reliability: runIdentity,
  }),
});
const releaseSchema = z.strictObject({
  schema_version: z.literal(2),
  classification: z.literal('official'),
  version,
  source_revision: gitSha,
  protocol_sha256: sha256,
});
const comparisonSchema = z.object({
  evidence: z.literal('live'),
  complete: z.literal(true),
  unexpected_rows: z.literal(0),
  models: z
    .array(
      z.object({
        model: name,
        sessions: count,
        turns: count,
        resolved: count,
        passed: count,
        session_outcomes: z.array(
          z.object({
            id: name,
            category: name,
            resolved: z.boolean(),
            turns: z
              .array(z.object({ id: name, status: z.enum(['pass', 'fail']) }))
              .min(1),
          }),
        ),
      }),
    )
    .min(1),
});
const labelReviewSchema = z.strictObject({
  reviewer: name,
  signed_at: timestamp,
  independently_reviewed_datasets: z.array(sha256).min(1),
  private_holdout_custodian: name,
  private_holdout_kept_out_of_development: z.literal(true),
});
const agreementSchema = z.object({
  review_set: sha256,
  focus_counts: z.object({
    fresh_evidence: z.number().int().positive(),
    prior_evidence: z.number().int().positive(),
    privacy_boundary: z.number().int().positive(),
  }),
  metrics: z.array(
    z.object({
      metric: name,
      samples: z.number().int().min(48),
      agreement: z.number().min(0).max(1),
      false_passes: count,
      false_failures: count,
    }),
  ),
});
const judgeReviewSchema = z.strictObject({
  reviewer: name,
  signed_at: timestamp,
  review_set: sha256,
  agreement_sha256: sha256,
  calibration_comparison_sha256: sha256,
  reviewed_core_false_passes: count,
  unresolved_critical_false_passes: z.literal(0),
});

const stages = ['calibration', 'heldout', 'private-holdout', 'reliability'] as const;
const reliabilityFolders = [
  'reliability-run-1',
  'reliability-run-2',
  'reliability-run-3',
] as const;
const runFolders = [
  ['calibration', 'calibration-run'],
  ['heldout', 'heldout-run'],
  ['private-holdout', 'private-holdout-run'],
  ...reliabilityFolders.map((folder) => ['reliability', folder] as const),
] as const;
const volatileParameters = new Set([
  'output',
  'dataset',
  'registry',
  'allowPaid',
  'prepareOnly',
  'allowFailedCases',
]);
const stageParameters = new Set(['models', 'category', 'calibration', 'maxRequests']);

function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function readJson(root: string, path: string): unknown {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

function digest(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function runSpec(metadata: z.infer<typeof runMetadata>) {
  const identity = runIdentity.parse(metadata);
  identity.providers = identity.providers.map((provider) => ({
    ...provider,
    id:
      provider.id.startsWith('file://') && provider.id.endsWith('/src/chatbot.ts')
        ? 'file://src/chatbot.ts'
        : provider.id,
  }));
  identity.parameters = Object.fromEntries(
    Object.entries(identity.parameters).filter(([key]) => !volatileParameters.has(key)),
  );
  return identity;
}

function matchProtocol(stagesToCheck: z.infer<typeof protocolSchema>['stages']) {
  const reference = stagesToCheck.heldout;
  requireThat(
    reference.benchmark_id === 'sonora-customer-support-e2e',
    'Unexpected benchmark',
  );
  const frozenSources = (hashes: Record<string, string>) => {
    requireThat(hashes.dataset, 'Every stage needs its dataset hash');
    return Object.fromEntries(
      Object.entries(hashes).filter(
        ([key]) => key !== 'dataset' && key !== 'calibration_workflow_dataset',
      ),
    );
  };
  const execution = (stage: typeof reference) =>
    Object.fromEntries(
      Object.entries(stage.parameters).filter(([key]) => !stageParameters.has(key)),
    );
  for (const [phase, stage] of Object.entries(stagesToCheck)) {
    requireThat(
      stage.benchmark_id === reference.benchmark_id &&
        stage.benchmark_version === reference.benchmark_version &&
        isDeepStrictEqual(stage.judge, reference.judge) &&
        isDeepStrictEqual(
          frozenSources(stage.source_hashes),
          frozenSources(reference.source_hashes),
        ) &&
        isDeepStrictEqual(execution(stage), execution(reference)),
      phase +
        ' must share the frozen benchmark, judge, sources, and execution settings',
    );
    requireThat(
      new Set(stage.models).size === stage.models.length &&
        isDeepStrictEqual(
          stage.providers.map((provider) => provider.label),
          stage.models,
        ) &&
        stage.providers.every((provider) =>
          reference.providers.some((entry) => isDeepStrictEqual(entry, provider)),
        ),
      phase + ' has a candidate route outside the frozen cohort',
    );
  }
  requireThat(
    isDeepStrictEqual(stagesToCheck['private-holdout'].models, reference.models),
    'The public and private holdouts require the same cohort',
  );
  requireThat(
    stagesToCheck.calibration.parameters.calibration === true &&
      stagesToCheck.calibration.source_hashes.calibration_workflow_dataset,
    'Calibration must cover the workflow suite',
  );
  const privateHash = stagesToCheck['private-holdout'].source_hashes.dataset;
  requireThat(
    [reference, stagesToCheck.calibration, stagesToCheck.reliability].every(
      (stage) => stage.source_hashes.dataset !== privateHash,
    ),
    'The private holdout must have a distinct dataset hash',
  );
}

function publicCoverage(source: string) {
  const caseSchema = z.object({
    item: z.object({
      id: name,
      category: name,
      turns: z.array(z.object({ id: name })).min(1),
    }),
  });
  return new Map(
    source
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const { item } = caseSchema.parse(JSON.parse(line));
        return [
          item.id,
          { category: item.category, turns: item.turns.map((turn) => turn.id) },
        ];
      }),
  );
}

function freeze(root: string) {
  const plans = stages.map((stage) => {
    const output =
      stage === 'reliability' ? 'reliability-preview-1' : stage + '-preview';
    const metadata = runMetadata.parse(readJson(root, output + '/metadata.json'));
    requireThat(
      metadata.evidence === 'unexecuted',
      'Freeze requires an unexecuted preview for ' + stage,
    );
    return [stage, runSpec(metadata)];
  });
  const protocol = protocolSchema.parse({
    schema_version: 1,
    frozen_at: new Date().toISOString(),
    stages: Object.fromEntries(plans),
  });
  const publicSource = readFileSync('evaluation/datasets/golden/heldout.jsonl', 'utf8');
  const coverage = publicCoverage(publicSource);
  requireThat(
    protocol.stages.heldout.source_hashes.dataset === digest(publicSource) &&
      protocol.stages.heldout.session_count === coverage.size &&
      protocol.stages.heldout.case_count ===
        [...coverage.values()].flatMap((session) => session.turns).length &&
      protocol.stages.heldout.case_coverage_sha256 === hashCaseCoverage(coverage),
    'The public holdout preview must use the checked-in holdout',
  );
  matchProtocol(protocol.stages);
  process.stdout.write(JSON.stringify(protocol, null, 2) + '\n');
}

function checkFiles(root: string) {
  requireThat(
    lstatSync(join(root, 'SHA256SUMS')).isFile(),
    'Expected a regular SHA256SUMS file',
  );
  const expected = new Map<string, string>();
  for (const line of readFileSync(join(root, 'SHA256SUMS'), 'utf8')
    .trim()
    .split('\n')) {
    const entry = /^([a-f0-9]{64}) {2}([\w./-]+)$/.exec(line);
    const checksum = entry?.[1];
    const path = entry?.[2];
    requireThat(
      checksum &&
        path &&
        path.split('/').every((part) => part && part !== '.' && part !== '..') &&
        path !== 'SHA256SUMS' &&
        !expected.has(path),
      'Invalid or duplicate SHA256SUMS entry',
    );
    expected.set(path, checksum);
  }
  const allowed = new Set([
    'README.md',
    'release.json',
    'protocol.json',
    'label-review.json',
    'judge-review.json',
    'agreement.json',
    'results-summary.json',
    ...runFolders.flatMap(([, folder]) => [
      folder + '/metadata.json',
      folder + '/comparison.json',
      folder + '/stats.md',
    ]),
  ]);
  function walk(relative: string) {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(path);
      else if (path !== 'SHA256SUMS') {
        requireThat(
          entry.isFile() && allowed.has(path),
          'Unexpected release artifact ' + path,
        );
        requireThat(
          expected.get(path) === digest(readFileSync(join(root, path))),
          'Checksum mismatch for ' + path,
        );
        expected.delete(path);
      }
    }
  }
  walk('');
  requireThat(expected.size === 0, 'Checksum manifest references missing artifacts');
}

function verifyMatrix(root: string, folder: string, spec: z.infer<typeof runIdentity>) {
  const comparison = comparisonSchema.parse(
    readJson(root, folder + '/comparison.json'),
  );
  requireThat(
    isDeepStrictEqual(
      comparison.models.map((model) => model.model),
      spec.models,
    ),
    folder + ' must include every configured candidate exactly once',
  );
  let reference: ReturnType<typeof publicCoverage> | undefined;
  for (const model of comparison.models) {
    const sessions: ReturnType<typeof publicCoverage> = new Map();
    const turns = new Set<string>();
    let resolved = 0;
    let passed = 0;
    for (const session of model.session_outcomes) {
      requireThat(!sessions.has(session.id), folder + ' has a duplicate session');
      sessions.set(session.id, {
        category: session.category,
        turns: session.turns.map(({ id }) => id),
      });
      for (const turn of session.turns) {
        requireThat(!turns.has(turn.id), folder + ' has a duplicate turn');
        turns.add(turn.id);
        if (turn.status === 'pass') passed++;
      }
      requireThat(
        session.resolved === session.turns.every((turn) => turn.status === 'pass'),
        folder + ' has an inconsistent session outcome',
      );
      if (session.resolved) resolved++;
    }
    requireThat(
      turns.size === spec.case_count &&
        model.turns === turns.size &&
        sessions.size === spec.session_count &&
        model.sessions === sessions.size &&
        model.resolved === resolved &&
        model.passed === passed,
      folder + ' has invalid case coverage or score totals',
    );
    requireThat(
      !reference || isDeepStrictEqual(sessions, reference),
      folder + ' candidates must share the same cases',
    );
    requireThat(
      hashCaseCoverage(sessions) === spec.case_coverage_sha256,
      folder + ' case coverage does not match the frozen protocol',
    );
    reference = sessions;
  }
  return reference;
}

function summarize(root: string) {
  const models = (folder: string) =>
    comparisonSchema.parse(readJson(root, folder + '/comparison.json')).models;
  return {
    public_regression: summarizePairedScores(models('heldout-run')),
    private_holdout: summarizePairedScores(models('private-holdout-run')),
    reliability: summarizeRepeatability(reliabilityFolders.map(models)),
  };
}

export function verify(root: string) {
  checkFiles(root);
  const release = releaseSchema.parse(readJson(root, 'release.json'));
  requireThat(
    basename(root) === 'v' + release.version,
    'Snapshot directory must match the version',
  );
  const protocolBytes = readFileSync(join(root, 'protocol.json'));
  const protocol = protocolSchema.parse(JSON.parse(protocolBytes.toString('utf8')));
  requireThat(
    digest(protocolBytes) === release.protocol_sha256,
    'Protocol checksum does not match release metadata',
  );
  git('merge-base', '--is-ancestor', release.source_revision, 'HEAD');
  requireThat(
    git(
      'show',
      release.source_revision + ':evaluation/protocols/v' + release.version + '.json',
    ) === protocolBytes.toString('utf8'),
    'The run revision must contain the exact preregistered protocol',
  );
  requireThat(
    protocol.stages.heldout.benchmark_version === release.version,
    'Release and protocol versions differ',
  );
  const frozen = protocol.stages.heldout.source_hashes;
  const sourceFiles = {
    policy: 'evaluation/datasets/sonora_store_policy.md',
    operational_database: 'evaluation/datasets/sonora_store_database.sqlite',
    'evaluation/benchmark.json': 'evaluation/benchmark.json',
    'evaluation/prompts/chat.json': 'evaluation/prompts/chat.json',
    'evaluation/promptfooconfig.yaml': 'evaluation/promptfooconfig.yaml',
    'src/assertions.cjs': 'src/assertions.cjs',
    'package-lock.json': 'package-lock.json',
  };
  for (const [key, path] of Object.entries(sourceFiles)) {
    const content = execFileSync('git', ['show', release.source_revision + ':' + path]);
    requireThat(
      frozen[key] === digest(content),
      'Frozen source hash differs for ' + path,
    );
  }
  const publicSource = git(
    'show',
    release.source_revision + ':evaluation/datasets/golden/heldout.jsonl',
  );
  requireThat(
    protocol.stages.heldout.source_hashes.dataset === digest(publicSource),
    'The regression run must use the public holdout at the frozen revision',
  );
  matchProtocol(protocol.stages);

  const labels = labelReviewSchema.parse(readJson(root, 'label-review.json'));
  for (const spec of Object.values(protocol.stages)) {
    for (const hash of [
      spec.source_hashes.dataset,
      spec.source_hashes.calibration_workflow_dataset,
    ]) {
      requireThat(
        !hash || labels.independently_reviewed_datasets.includes(hash),
        'A stage dataset lacks independent label review',
      );
    }
  }
  const agreementPath = join(root, 'agreement.json');
  const agreement = agreementSchema.parse(readJson(root, 'agreement.json'));
  const judgeReview = judgeReviewSchema.parse(readJson(root, 'judge-review.json'));
  requireThat(
    agreement.review_set === judgeReview.review_set &&
      digest(readFileSync(agreementPath)) === judgeReview.agreement_sha256 &&
      digest(readFileSync(join(root, 'calibration-run/comparison.json'))) ===
        judgeReview.calibration_comparison_sha256,
    'Judge review must identify the calibration evidence',
  );
  let reviewedFalsePasses = 0;
  for (const name of ['answer_quality', 'groundedness']) {
    const metrics = agreement.metrics.filter((metric) => metric.metric === name);
    const [metric] = metrics;
    requireThat(
      metrics.length === 1 &&
        metric &&
        metric.agreement >= 0.85 &&
        metric.agreement ===
          (metric.samples - metric.false_passes - metric.false_failures) /
            metric.samples,
      name + ' must have at least 85% agreement and consistent review counts',
    );
    reviewedFalsePasses += metric.false_passes;
  }
  requireThat(
    judgeReview.reviewed_core_false_passes === reviewedFalsePasses,
    'Every core false pass requires review',
  );

  let repeatCoverage: ReturnType<typeof publicCoverage> | undefined;
  const runs = new Set<string>();
  for (const [phase, folder] of runFolders) {
    const metadata = runMetadata.parse(readJson(root, folder + '/metadata.json'));
    requireThat(
      metadata.evidence === 'live_attempt' &&
        metadata.parameters.allowPaid === true &&
        metadata.grading_complete &&
        metadata.finished_at &&
        metadata.git_revision === release.source_revision &&
        isDeepStrictEqual(runSpec(metadata), protocol.stages[phase]),
      folder + ' must be a complete live run using the frozen protocol',
    );
    const start = Date.parse(metadata.created_at);
    requireThat(
      start >= Date.parse(protocol.frozen_at) &&
        start >= Date.parse(labels.signed_at) &&
        Date.parse(metadata.finished_at) >= start,
      folder + ' has invalid run or review timing',
    );
    requireThat(
      phase === 'calibration'
        ? Date.parse(judgeReview.signed_at) >= Date.parse(metadata.finished_at)
        : start >= Date.parse(judgeReview.signed_at),
      folder + ' must follow the calibration review sequence',
    );
    requireThat(!runs.has(metadata.created_at), folder + ' must be a distinct run');
    runs.add(metadata.created_at);
    const coverage = verifyMatrix(root, folder, protocol.stages[phase]);
    if (phase === 'heldout') {
      requireThat(
        isDeepStrictEqual(coverage, publicCoverage(publicSource)),
        'Public regression coverage must match the entire committed holdout',
      );
    }
    if (phase === 'reliability') {
      requireThat(
        !repeatCoverage || isDeepStrictEqual(repeatCoverage, coverage),
        'Reliability runs must use the same cases',
      );
      repeatCoverage = coverage;
    }
  }
  requireThat(
    isDeepStrictEqual(readJson(root, 'results-summary.json'), summarize(root)),
    'The official scorecard must match the verified run outcomes',
  );
  console.log('Verified official Sonora snapshot v' + release.version);
}

function checkChanges(base: string) {
  gitSha.parse(base);
  const root = 'evaluation/official-results/';
  const changed = git(
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    base,
    'HEAD',
    '--',
    root,
  ).split('\0');
  const snapshots = new Set(
    changed.flatMap((path) => {
      const version = path.slice(root.length).split('/')[0];
      return version?.startsWith('v') ? [root + version] : [];
    }),
  );
  for (const snapshot of snapshots) {
    requireThat(
      !git('ls-tree', base, '--', snapshot).trim(),
      'Published snapshot is immutable: ' + snapshot,
    );
    verify(snapshot);
  }
  if (!snapshots.size) console.log('No official snapshot changes');
}

if (import.meta.main) {
  try {
    const [command, path] = process.argv.slice(2);
    if (command === 'freeze' && path) freeze(path);
    else if (command === 'summarize' && path)
      process.stdout.write(JSON.stringify(summarize(path), null, 2) + '\n');
    else if (command === 'verify' && path) verify(path);
    else if (command === 'check-changes' && path) checkChanges(path);
    else
      throw new Error(
        'Usage: benchmark:release <freeze | summarize | verify | check-changes> <run root | snapshot | base SHA>',
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
