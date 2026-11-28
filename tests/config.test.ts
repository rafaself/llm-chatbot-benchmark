import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { parseOptions } from '../src/runner/cli.ts';
import { prepareConfig } from '../src/runner/config.ts';
import { executeRun } from '../src/runner/execute.ts';
import { createMetadata } from '../src/runner/metadata.ts';

const options = (...args: string[]) => parseOptions(args, {});
const temporaryDirectory = () => mkdtempSync(join(tmpdir(), 'benchmark-runner-'));

test('smoke run preserves fixture providers and output files without invoking Promptfoo', () => {
  const directory = temporaryDirectory();
  try {
    const parsed = options(
      '--smoke',
      '--prepare-only',
      '--output',
      join(directory, 'run'),
    );
    const prepared = prepareConfig(parsed);
    assert.equal(prepared.tests.length, 6);
    const smokeProviders = prepared.config.providers as unknown as Array<{
      label?: string;
      config?: { mode?: string };
    }>;
    assert.equal(smokeProviders[0]?.label, 'offline-fixture');
    assert.equal(smokeProviders[0]?.config?.mode, 'smoke');
    assert.equal(prepared.judge.id, 'file://' + join(process.cwd(), 'src/smoke.ts'));
    const defaultTest = prepared.config.defaultTest;
    assert.ok(defaultTest && typeof defaultTest !== 'string');
    assert.equal(defaultTest.assert?.length, 6);
    const metadata = createMetadata(parsed, prepared);
    assert.equal(executeRun(parsed, prepared, metadata), 0);
    const output = join(directory, 'run');
    const config = readFileSync(join(output, 'config.yaml'), 'utf8');
    assert.match(config, /offline-fixture/);
    assert.match(config, /expected_category: clarification/);
    assert.equal(
      JSON.parse(readFileSync(join(output, 'metadata.json'), 'utf8')).evidence,
      'unexecuted',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('workflow refuses runner flags in the candidate list', () => {
  const directory = temporaryDirectory();
  try {
    const result = spawnSync(
      'bash',
      [
        'scripts/benchmark-workflow.sh',
        'preview',
        'pilot',
        directory,
        'bedrock',
        '1',
        'nova-micro',
        '--max-requests',
        '21',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Candidate keys/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('calibration expands complete workflow sessions and records both dataset hashes', () => {
  const parsed = options(
    '--live',
    '--prepare-only',
    '--calibration',
    '--models',
    'nova-micro',
    'haiku-5.5',
    'gpt-6-luna',
    '--max-requests',
    '735',
  );
  const prepared = prepareConfig(parsed);
  assert.equal(prepared.tests.length, 35);
  assert.equal(prepared.plannedRequests, 735);
  const workflows = prepared.tests.filter((turn) =>
    turn.vars.session_id.startsWith('SON-WFL-'),
  );
  assert.equal(workflows.length, 12);
  assert.equal(workflows.filter((turn) => turn.metadata.calibration_focus).length, 7);
  assert.ok(
    createMetadata(parsed, prepared).source_hashes.calibration_workflow_dataset,
  );
});

test('live config preserves model routes, capability gate, judge, and request ceiling', () => {
  const live = options(
    '--live',
    '--prepare-only',
    '--models',
    'nova-micro',
    'nova-lite',
    '--category',
    'operational_accuracy',
  );
  const prepared = prepareConfig(live);
  assert.equal(prepared.tests.length, 5);
  const liveProviders = prepared.config.providers as unknown as Array<{
    label?: string;
    config?: { model?: string };
  }>;
  assert.deepEqual(
    liveProviders.map((provider) => provider.label),
    ['nova-micro', 'nova-lite'],
  );
  assert.deepEqual(
    liveProviders.map((provider) => provider.config?.model),
    ['amazon.nova-micro-v1:0', 'amazon.nova-lite-v1:0'],
  );
  assert.equal(prepared.judge.id, 'bedrock:converse:us.openai.gpt-6.1-sol');
  assert.equal(prepared.plannedRequests, 70);

  assert.throws(
    () => prepareConfig(options('--live', '--prepare-only', '--models', 'qwen3-32b')),
    /unverified/,
  );
  assert.throws(
    () =>
      prepareConfig(options('--live', '--prepare-only', '--models', 'unknown-model')),
    /Unknown model/,
  );
  assert.throws(
    () =>
      prepareConfig(
        options(
          '--live',
          '--prepare-only',
          '--models',
          'nova-micro',
          '--max-requests',
          '1',
        ),
      ),
    /exceeds --max-requests/,
  );
  assert.throws(() => prepareConfig(options('--smoke', '--repeat', '2')), /--repeat 1/);
});

test('run refuses to overwrite existing output directories', () => {
  const directory = temporaryDirectory();
  try {
    const output = join(directory, 'run');
    const parsed = options('--smoke', '--prepare-only', '--output', output);
    const prepared = prepareConfig(parsed);
    executeRun(parsed, prepared, createMetadata(parsed, prepared));
    assert.throws(
      () => executeRun(parsed, prepared, createMetadata(parsed, prepared)),
      /EEXIST/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('registry selects a pinned transport and checks judge identity across routes', () => {
  const directory = temporaryDirectory();
  try {
    const registry = join(directory, 'models.json');
    writeFileSync(
      registry,
      JSON.stringify({
        models: {
          candidate: {
            name: 'Fixture candidate',
            model_id: 'publisher.candidate',
            invocation_id: 'publisher/candidate',
            transport: 'gateway',
            gateway_provider: 'fixture-provider',
            tool_support: 'verified',
            supports_temperature: true,
            parameters: {
              providerOptions: { gateway: { models: ['fallback/model'] } },
            },
          },
        },
        judge: {
          independent: {
            model_id: 'judge.model',
            id: 'openai:responses:fixture-judge',
          },
          shared: {
            model_id: 'publisher.candidate',
            id: 'openai:responses:different-alias',
          },
        },
      }),
    );
    const args = [
      '--live',
      '--prepare-only',
      '--registry',
      registry,
      '--models',
      'candidate',
    ];
    const prepared = prepareConfig(
      options(...args, '--judge', 'independent', '--temperature', '0'),
    );
    const providers = prepared.config.providers as Array<{
      config: Record<string, unknown>;
    }>;
    assert.equal(providers[0]?.config.transport, 'gateway');
    assert.deepEqual(providers[0]?.config.providerOptions, {
      gateway: { only: ['fixture-provider'] },
    });
    assert.equal(prepared.judge.id, 'openai:responses:fixture-judge');
    assert.throws(
      () => prepareConfig(options(...args, '--judge', 'shared')),
      /different model identities/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
