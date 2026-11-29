import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { load } from 'js-yaml';
import type { ProviderOptions, UnifiedConfig } from 'promptfoo';
import { loadCalibrationDataset, loadDataset } from '../dataset.ts';
import type { RunnerOptions } from './cli.ts';
import { meteredRate } from './metered-bedrock.ts';
import { requireSpendCapacity } from './spend.ts';
import { loadRegistry } from './registry.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export interface PreparedRun {
  config: UnifiedConfig;
  tests: ReturnType<typeof loadDataset>;
  selected: string[];
  judge: ProviderOptions;
  registrySource: string | undefined;
  plannedRequests: number;
}

export function prepareConfig(options: RunnerOptions): PreparedRun {
  if (options.repeat !== 1) {
    throw new Error(
      'Conversation evals require --repeat 1; Promptfoo replays repeats into the same _conversation history.',
    );
  }
  const tests = options.calibration
    ? loadCalibrationDataset()
    : loadDataset(options.dataset, options.category);
  const selected = options.models ?? ['nova-micro'];
  if (new Set(selected).size !== selected.length)
    throw new Error('Duplicate model selection');
  const registry = options.live ? loadRegistry(options.registry) : undefined;
  const judgeKey = options.judge ?? options.judgeProvider;
  const judgeEntry =
    registry && Object.hasOwn(registry.entries.judge, judgeKey)
      ? registry.entries.judge[judgeKey]
      : undefined;
  if (options.live && !judgeEntry) throw new Error('Unknown judge: ' + judgeKey);

  const plannedRequests =
    tests.length *
    (options.live ? selected.length : 1) *
    options.repeat *
    (options.maxTurns + 1 + 3) *
    (options.retries + 1);
  if (plannedRequests > options.maxRequests)
    throw new Error(
      'Request upper bound ' +
        plannedRequests +
        ' exceeds --max-requests ' +
        options.maxRequests,
    );

  const config = load(
    readFileSync(join(ROOT, 'evaluation/promptfooconfig.yaml'), 'utf8'),
  ) as UnifiedConfig;
  const adapter = 'file://' + join(ROOT, 'src/chatbot.ts');
  config.prompts = ['file://' + join(ROOT, 'evaluation/prompts/chat.json')];
  config.tests = tests;
  config.providers = registry
    ? selected.map((key): ProviderOptions => {
        const model = Object.hasOwn(registry.entries.models, key)
          ? registry.entries.models[key]
          : undefined;
        if (!model) throw new Error('Unknown model: ' + key);
        if (options.meterSpend) {
          if (model.transport !== 'bedrock')
            throw new Error('Spend metering requires Bedrock candidate routes');
          const rate = meteredRate(model.invocation_id, options.region);
          if (!options.prepareOnly)
            requireSpendCapacity(
              process.env.SONORA_SPEND_LEDGER,
              model.invocation_id,
              rate,
              options.maxTokens,
            );
        }
        const judgeUsesCandidateRoute =
          model.transport === 'bedrock' &&
          judgeEntry?.id === 'bedrock:converse:' + model.invocation_id;
        if (model.model_id === judgeEntry?.model_id || judgeUsesCandidateRoute)
          throw new Error(
            key + ': candidate and judge must use different model identities',
          );
        if (
          model.tool_support.startsWith('unverified') &&
          !options.allowUnverifiedTools
        ) {
          throw new Error(
            key +
              ': tool support is unverified; use --allow-unverified-tools for a capability probe',
          );
        }
        if (options.temperature !== undefined && !model.supports_temperature) {
          throw new Error(
            key + ': omit --temperature; comparable sampling settings are unavailable',
          );
        }
        return {
          id: adapter,
          label: key,
          config: {
            mode: 'live',
            model: model.invocation_id,
            transport: model.transport,
            ...(options.meterSpend ? { meterSpend: true } : {}),
            region: options.region,
            ...model.parameters,
            ...(model.transport === 'gateway'
              ? {
                  providerOptions: {
                    ...model.parameters.providerOptions,
                    gateway: { only: [model.gateway_provider] },
                  },
                }
              : {}),
            ...(options.temperature === undefined
              ? {}
              : { temperature: options.temperature }),
            maxTokens: options.maxTokens,
            maxTurns: options.maxTurns,
            retries: options.retries,
            timeoutMs: options.timeoutMs,
          },
        };
      })
    : [
        {
          id: adapter,
          label: 'offline-fixture',
          config: { mode: 'smoke', maxTurns: options.maxTurns },
        },
      ];

  const judge: ProviderOptions = judgeEntry
    ? {
        id: judgeEntry.id,
        config: {
          ...judgeEntry.config,
          ...(judgeEntry.id.startsWith('bedrock:')
            ? { region: options.region }
            : { maxRetries: options.retries }),
        },
      }
    : { id: 'file://' + join(ROOT, 'src/smoke.ts') };
  if (options.live) {
    config.description = 'Live Sonora benchmark with a separately configured judge';
  }
  if (!config.defaultTest || typeof config.defaultTest === 'string')
    throw new Error(
      'Expected inline defaultTest criteria in evaluation/promptfooconfig.yaml',
    );
  // A generated result directory is not the repository root: use absolute assertion scripts.
  const defaultAssertions = config.defaultTest.assert ?? [];
  let judgeProvider = judge;
  if (options.meterSpend) {
    const prefix = 'bedrock:converse:';
    if (!judge.id?.startsWith(prefix))
      throw new Error('Spend metering requires a Bedrock Converse judge');
    const model = judge.id.slice(prefix.length);
    const rate = meteredRate(model, options.region);
    const maxTokens = judge.config?.maxTokens ?? 384;
    if (typeof maxTokens !== 'number') throw new Error('Invalid judge token limit');
    if (!options.prepareOnly)
      requireSpendCapacity(process.env.SONORA_SPEND_LEDGER, model, rate, maxTokens);
    judgeProvider = {
      id: 'file://' + join(ROOT, 'src/metered-judge.ts'),
      config: {
        model,
        region: options.region,
        maxTokens,
      },
    };
  }
  config.defaultTest.assert = defaultAssertions.map((assertion) => {
    if (
      assertion.type !== 'javascript' ||
      typeof assertion.value !== 'string' ||
      !assertion.value.startsWith('file://../src/')
    )
      return assertion;
    return {
      ...assertion,
      value: 'file://' + join(ROOT, assertion.value.slice('file://../'.length)),
    };
  });
  config.defaultTest = {
    ...config.defaultTest,
    options: {
      ...config.defaultTest.options,
      disableVarExpansion: true,
      provider: judgeProvider,
    },
  };
  config.evaluateOptions = {
    maxConcurrency: options.concurrency,
    repeat: options.repeat,
    delay: options.delayMs,
  };
  return {
    config,
    tests,
    selected,
    judge,
    registrySource: registry?.source,
    plannedRequests,
  };
}

export function sessionCount(tests: Array<{ metadata: { conversationId: string } }>) {
  return new Set(tests.map((test) => test.metadata.conversationId)).size;
}
