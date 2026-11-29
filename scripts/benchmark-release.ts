import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { prepareRun } from '../src/run.ts';
import { hashCaseCoverage } from '../src/runner/coverage.ts';
import { executeRun } from '../src/runner/execute.ts';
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
const stageName = z.enum(['calibration', 'heldout', 'private-holdout', 'reliability']);
type Stage = z.infer<typeof stageName>;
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
  result_sha256: sha256.optional(),
  official_stage: stageName.optional(),
  git_revision: gitSha,
  git_dirty: z.literal(false),
});
const protocolSchema = z.strictObject({
  schema_version: z.literal(1),
  frozen_at: timestamp,
  automated_reviewer: name.optional(),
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
  published_holdout_sha256: sha256.optional(),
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
const reviewAutomation = z.strictObject({
  model_route: name,
  control_report_sha256: sha256,
  evidence_sha256: sha256,
});
const qualificationSchema = z.object({
  reviewer: name,
  passed: z.literal(true),
  label_controls: z.number().int().min(6),
  blind_controls: z.number().int().min(6),
  label_results: z.array(z.literal(true)),
  blind_results: z.array(z.literal(true)),
  verified_at: timestamp,
});
const labelReviewSchema = z.strictObject({
  reviewer: name,
  signed_at: timestamp,
  independently_reviewed_datasets: z.array(sha256).min(1),
  private_holdout_custodian: name,
  private_holdout_kept_out_of_development: z.literal(true),
  automation: reviewAutomation.optional(),
});
const agreementSchema = z.object({
  review_set: sha256,
  automated_evidence: z
    .strictObject({
      result_sha256: sha256,
      blinded_sample_sha256: sha256,
      graded_review_sha256: sha256,
    })
    .optional(),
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
  automation: reviewAutomation.optional(),
});

const stages = stageName.options;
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
const officialResults = 'evaluation/official-results';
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

function committedProtocol(revision: string, benchmarkVersion: string) {
  return git('show', revision + ':evaluation/protocols/v' + benchmarkVersion + '.json');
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

function publicRunMetadata(metadata: z.infer<typeof runMetadata>) {
  const identity = runSpec(metadata);
  const {
    created_at,
    finished_at,
    mode,
    evidence,
    grading_complete,
    result_sha256,
    official_stage,
    git_revision,
    git_dirty,
  } = metadata;
  return {
    ...identity,
    parameters: { ...identity.parameters, allowPaid: metadata.parameters.allowPaid },
    created_at,
    finished_at,
    mode,
    evidence,
    grading_complete,
    result_sha256,
    official_stage,
    git_revision,
    git_dirty,
  };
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

function checkPublicStage(spec: z.infer<typeof runIdentity>, source: string) {
  const coverage = publicCoverage(source);
  requireThat(
    spec.source_hashes.dataset === digest(source) &&
      spec.session_count === coverage.size &&
      spec.case_count ===
        [...coverage.values()].flatMap((session) => session.turns).length &&
      spec.case_coverage_sha256 === hashCaseCoverage(coverage),
    'The public holdout must cover the entire checked-in dataset',
  );
  return coverage;
}

function checkIndependentReviewer(
  reviewer: string,
  compared: z.infer<typeof runIdentity>,
) {
  const modelIdentity = (route: string) =>
    route
      .replace(/^(bedrock:converse:|openai:(responses|chat):)/, '')
      .replace(/^(us|eu|apac|global)\./, '');
  const model = modelIdentity(reviewer);
  requireThat(
    model !== modelIdentity(compared.judge.id) &&
      compared.providers.every(
        (route) =>
          typeof route.config.model === 'string' &&
          model !== modelIdentity(route.config.model),
      ),
    'The automated reviewer must be separate from the judge and candidates',
  );
}

function freeze(root: string, automatedReviewer?: string) {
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
    automated_reviewer: automatedReviewer,
    stages: Object.fromEntries(plans),
  });
  const publicSource = readFileSync('evaluation/datasets/golden/heldout.jsonl', 'utf8');
  checkPublicStage(protocol.stages.heldout, publicSource);
  matchProtocol(protocol.stages);
  if (protocol.automated_reviewer)
    checkIndependentReviewer(protocol.automated_reviewer, protocol.stages.heldout);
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
    'reviewer-qualification.json',
    'holdout.jsonl',
    'results-summary.json',
    ...runFolders.flatMap(([phase, folder]) => [
      folder + '/metadata.json',
      folder + '/comparison.json',
      ...(phase === 'private-holdout' ? [] : [folder + '/stats.md']),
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

function verifyMatrix(
  root: string,
  phase: Stage,
  folder: string,
  spec: z.infer<typeof runIdentity>,
) {
  const rawComparison = readJson(root, folder + '/comparison.json');
  const comparison = comparisonSchema.parse(rawComparison);
  if (phase === 'private-holdout') {
    requireThat(
      isDeepStrictEqual(rawComparison, comparison),
      'Private holdout comparison may contain only case outcomes and counts',
    );
  }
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

function checkReviewAutomation(
  root: string,
  protocol: z.infer<typeof protocolSchema>,
  review: {
    automation?: z.infer<typeof reviewAutomation> | undefined;
    signed_at: string;
  },
) {
  if (!review.automation && !protocol.automated_reviewer) return;
  requireThat(
    review.automation && protocol.automated_reviewer === review.automation.model_route,
    'Automated review must use the reviewer route in the frozen protocol',
  );
  const record = readFileSync(join(root, 'reviewer-qualification.json'));
  const qualification = qualificationSchema.parse(JSON.parse(record.toString('utf8')));
  requireThat(
    qualification.reviewer === review.automation.model_route &&
      qualification.label_controls === qualification.label_results.length &&
      qualification.blind_controls === qualification.blind_results.length &&
      Date.parse(qualification.verified_at) <= Date.parse(review.signed_at) &&
      digest(record) === review.automation.control_report_sha256,
    'Automated review must identify its passing qualification',
  );
  checkIndependentReviewer(qualification.reviewer, protocol.stages.heldout);
}

function checkLabelReview(root: string, protocol: z.infer<typeof protocolSchema>) {
  const labels = labelReviewSchema.parse(readJson(root, 'label-review.json'));
  checkReviewAutomation(root, protocol, labels);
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
  return Date.parse(labels.signed_at);
}

function checkJudgeReview(
  root: string,
  agreementFile: string,
  protocol: z.infer<typeof protocolSchema>,
) {
  const agreementBytes = readFileSync(join(root, agreementFile));
  const agreement = agreementSchema.parse(JSON.parse(agreementBytes.toString('utf8')));
  const judgeReview = judgeReviewSchema.parse(readJson(root, 'judge-review.json'));
  checkReviewAutomation(root, protocol, judgeReview);
  requireThat(
    agreement.review_set === judgeReview.review_set &&
      digest(agreementBytes) === judgeReview.agreement_sha256 &&
      digest(readFileSync(join(root, 'calibration-run/comparison.json'))) ===
        judgeReview.calibration_comparison_sha256,
    'Judge review must identify the calibration evidence',
  );
  if (judgeReview.automation) {
    const calibration = runMetadata.parse(
      readJson(root, 'calibration-run/metadata.json'),
    );
    const automatedEvidence = agreement.automated_evidence;
    requireThat(
      automatedEvidence &&
        automatedEvidence.result_sha256 === calibration.result_sha256 &&
        automatedEvidence.graded_review_sha256 ===
          judgeReview.automation.evidence_sha256,
      'Automated judge review must identify the completed calibration result and its grades',
    );
    if (agreementFile === 'judge-review/agreement.json') {
      requireThat(
        digest(readFileSync(join(root, 'calibration-run/result.json'))) ===
          automatedEvidence.result_sha256 &&
          digest(readFileSync(join(root, 'judge-review/review.json'))) ===
            automatedEvidence.blinded_sample_sha256 &&
          digest(readFileSync(join(root, 'reviewer-graded-blind.json'))) ===
            automatedEvidence.graded_review_sha256,
        'Local calibration or review files differ from the automated evidence',
      );
    }
  }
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
  return Date.parse(judgeReview.signed_at);
}

function checkRunStart(
  metadata: z.infer<typeof runMetadata>,
  phase: Stage,
  protocol: z.infer<typeof protocolSchema>,
  labelsSignedAt: number,
) {
  requireThat(
    metadata.evidence === 'live_attempt' &&
      metadata.parameters.allowPaid === true &&
      metadata.official_stage === phase &&
      isDeepStrictEqual(runSpec(metadata), protocol.stages[phase]),
    phase + ' must be an official paid run matching the frozen protocol',
  );
  const start = Date.parse(metadata.created_at);
  requireThat(
    start >= Date.parse(protocol.frozen_at) && start >= labelsSignedAt,
    phase + ' must start after protocol freeze and label review',
  );
  return start;
}

function checkRunCompletion(
  metadata: z.infer<typeof runMetadata>,
  revision: string,
  startedAt: number,
) {
  requireThat(
    metadata.grading_complete &&
      metadata.result_sha256 &&
      metadata.finished_at &&
      metadata.git_revision === revision &&
      Date.parse(metadata.finished_at) >= startedAt,
    metadata.official_stage + ' must complete live grading at the frozen revision',
  );
  return Date.parse(metadata.finished_at);
}

function runOfficialStage(phase: Stage, root: string, args: string[]) {
  const { options, prepared, metadata: preparedMetadata } = prepareRun(args);
  const liveMetadata = { ...preparedMetadata, official_stage: phase };
  const metadata = runMetadata.parse(liveMetadata);
  const protocol = protocolSchema.parse(
    JSON.parse(committedProtocol(metadata.git_revision, metadata.benchmark_version)),
  );
  matchProtocol(protocol.stages);
  checkPublicStage(
    protocol.stages.heldout,
    git('show', metadata.git_revision + ':evaluation/datasets/golden/heldout.jsonl'),
  );
  const labels = checkLabelReview(root, protocol);
  const start = checkRunStart(metadata, phase, protocol, labels);
  if (phase !== 'calibration') {
    const calibration = runMetadata.parse(
      readJson(root, 'calibration-run/metadata.json'),
    );
    const calibrationStart = checkRunStart(
      calibration,
      'calibration',
      protocol,
      labels,
    );
    const calibrationEnd = checkRunCompletion(
      calibration,
      metadata.git_revision,
      calibrationStart,
    );
    verifyMatrix(root, 'calibration', 'calibration-run', protocol.stages.calibration);
    const judge = checkJudgeReview(root, 'judge-review/agreement.json', protocol);
    requireThat(
      calibrationEnd <= judge && judge <= start,
      phase + ' must start after the completed calibration and signed judge review',
    );
  }
  return executeRun(options, prepared, liveMetadata);
}

export function verify(root: string) {
  checkFiles(root);
  requireThat(
    readFileSync(join(root, 'README.md'), 'utf8').trim(),
    'An official snapshot needs a report',
  );
  const release = releaseSchema.parse(readJson(root, 'release.json'));
  requireThat(
    basename(root) === 'v' + release.version,
    'Snapshot directory must match the version',
  );
  const protocolBytes = readFileSync(join(root, 'protocol.json'));
  const protocol = protocolSchema.parse(JSON.parse(protocolBytes.toString('utf8')));
  const publishedHoldout = join(root, 'holdout.jsonl');
  requireThat(
    existsSync(publishedHoldout) === Boolean(release.published_holdout_sha256),
    'Published holdout must match the release manifest',
  );
  if (release.published_holdout_sha256) {
    requireThat(
      release.published_holdout_sha256 ===
        protocol.stages['private-holdout'].source_hashes.dataset &&
        digest(readFileSync(publishedHoldout)) === release.published_holdout_sha256,
      'Published holdout must exactly match the dataset scored in the frozen run',
    );
  }
  requireThat(
    digest(protocolBytes) === release.protocol_sha256,
    'Protocol checksum does not match release metadata',
  );
  git('merge-base', '--is-ancestor', release.source_revision, 'HEAD');
  requireThat(
    committedProtocol(release.source_revision, release.version) ===
      protocolBytes.toString('utf8'),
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
    'scripts/benchmark-automated-review.ts': 'scripts/benchmark-automated-review.ts',
  };
  for (const [key, path] of Object.entries(sourceFiles)) {
    const content = execFileSync('git', ['show', release.source_revision + ':' + path]);
    requireThat(
      frozen[key] === digest(content),
      'Frozen source hash differs for ' + path,
    );
  }
  const checkedInCoverage = checkPublicStage(
    protocol.stages.heldout,
    git('show', release.source_revision + ':evaluation/datasets/golden/heldout.jsonl'),
  );
  matchProtocol(protocol.stages);
  const labelsSignedAt = checkLabelReview(root, protocol);
  const judgeSignedAt = checkJudgeReview(root, 'agreement.json', protocol);

  let repeatCoverage: ReturnType<typeof publicCoverage> | undefined;
  const runs = new Set<string>();
  for (const [phase, folder] of runFolders) {
    const rawMetadata = readJson(root, folder + '/metadata.json');
    const metadata = runMetadata.parse(rawMetadata);
    const start = checkRunStart(metadata, phase, protocol, labelsSignedAt);
    const end = checkRunCompletion(metadata, release.source_revision, start);
    requireThat(
      isDeepStrictEqual(rawMetadata, publicRunMetadata(metadata)),
      folder + ' metadata must omit local paths and run internals',
    );
    requireThat(
      phase === 'calibration' ? judgeSignedAt >= end : start >= judgeSignedAt,
      folder + ' must follow the calibration review sequence',
    );
    requireThat(!runs.has(metadata.created_at), folder + ' must be a distinct run');
    runs.add(metadata.created_at);
    const coverage = verifyMatrix(root, phase, folder, protocol.stages[phase]);
    if (phase === 'heldout') {
      requireThat(
        isDeepStrictEqual(coverage, checkedInCoverage),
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

function bundle(runRoot: string, publishHoldout?: string) {
  const reference = runMetadata.parse(readJson(runRoot, 'heldout-run/metadata.json'));
  const releaseVersion = 'v' + reference.benchmark_version;
  const destination = join(officialResults, releaseVersion);
  requireThat(!existsSync(destination), 'Snapshot already exists: ' + destination);
  const protocol = committedProtocol(
    reference.git_revision,
    reference.benchmark_version,
  );
  const preregistered = protocolSchema.parse(JSON.parse(protocol));
  checkJudgeReview(runRoot, 'judge-review/agreement.json', preregistered);
  const holdout = publishHoldout ? readFileSync(publishHoldout) : undefined;
  const holdoutHash = holdout === undefined ? undefined : digest(holdout);
  requireThat(
    !holdoutHash ||
      holdoutHash === preregistered.stages['private-holdout'].source_hashes.dataset,
    'Publish only the exact holdout evaluated under the frozen protocol',
  );
  const temp = mkdtempSync(join(officialResults, '.bundle-'));
  try {
    const snapshot = join(temp, releaseVersion);
    mkdirSync(snapshot);
    const files: string[] = [];
    const save = (path: string, content: string) => {
      writeFileSync(join(snapshot, path), content);
      files.push(path);
    };
    const saveJson = (path: string, data: unknown) =>
      save(path, JSON.stringify(data, null, 2) + '\n');
    const copy = (path: string, source = path) => {
      copyFileSync(join(runRoot, source), join(snapshot, path));
      files.push(path);
    };
    copy('README.md');
    copy('label-review.json');
    copy('judge-review.json');
    copy('agreement.json', 'judge-review/agreement.json');
    if (existsSync(join(runRoot, 'reviewer-qualification.json')))
      copy('reviewer-qualification.json');
    save('protocol.json', protocol);
    if (holdout !== undefined) {
      writeFileSync(join(snapshot, 'holdout.jsonl'), holdout);
      files.push('holdout.jsonl');
    }
    saveJson('release.json', {
      schema_version: 2,
      classification: 'official',
      version: reference.benchmark_version,
      source_revision: reference.git_revision,
      protocol_sha256: digest(protocol),
      published_holdout_sha256: holdoutHash,
    });
    for (const [phase, folder] of runFolders) {
      mkdirSync(join(snapshot, folder));
      const metadata = folder + '/metadata.json';
      const comparison = folder + '/comparison.json';
      saveJson(
        metadata,
        publicRunMetadata(runMetadata.parse(readJson(runRoot, metadata))),
      );
      if (phase === 'private-holdout') {
        saveJson(comparison, comparisonSchema.parse(readJson(runRoot, comparison)));
      } else {
        copy(comparison);
        const stats = folder + '/stats.md';
        if (existsSync(join(runRoot, stats))) copy(stats);
      }
    }
    saveJson('results-summary.json', summarize(snapshot));
    save(
      'SHA256SUMS',
      files
        .sort()
        .map((path) => digest(readFileSync(join(snapshot, path))) + '  ' + path)
        .join('\n') + '\n',
    );
    verify(snapshot);
    requireThat(!existsSync(destination), 'Snapshot already exists: ' + destination);
    renameSync(snapshot, destination);
    console.log('Prepared ' + destination);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function checkChanges(base: string) {
  gitSha.parse(base);
  const root = officialResults + '/';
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
    const [command, path, ...args] = process.argv.slice(2);
    if (command === 'freeze' && path) freeze(path, args[0]);
    else if (command === 'summarize' && path)
      process.stdout.write(JSON.stringify(summarize(path), null, 2) + '\n');
    else if (command === 'bundle' && path) {
      requireThat(
        !args.length || (args.length === 2 && args[0] === '--publish-holdout'),
        'Optional bundle argument: --publish-holdout <scored dataset>',
      );
      bundle(path, args[1]);
    } else if (command === 'run-stage' && path && args[0])
      process.exitCode = runOfficialStage(
        stageName.parse(path),
        args[0],
        args.slice(1),
      );
    else if (command === 'verify' && path) verify(path);
    else if (command === 'check-changes' && path) checkChanges(path);
    else
      throw new Error(
        'Usage: benchmark:release <freeze | bundle | summarize | verify | check-changes> <run root | snapshot | base SHA>\n' +
          'Use benchmark:workflow run-official to execute a frozen release stage.',
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
