import { z } from 'zod';
import pricing from '../../evaluation/config/prices.json' with { type: 'json' };
import { reserveSpend, type SpendRate } from './spend.ts';

type Price = {
  short: { input: number; output: number; cache_write?: number };
  long?: { input: number; output: number; cache_write?: number };
  long_context_input_tokens?: number;
};
const rates: Record<string, Price> = pricing.routes;
const inputWindows: Record<string, number> = {
  'amazon.nova-micro-v1:0': 128_000,
  'amazon.nova-lite-v1:0': 300_000,
  'nvidia.nemotron-nano-3-30b': 512_000,
  'nvidia.nemotron-super-3-120b': 512_000,
  'openai.gpt-oss-20b-1:0': 128_000,
  'openai.gpt-oss-120b-1:0': 128_000,
  'us.anthropic.claude-haiku-5-5': 1_000_000,
  'us.openai.gpt-6-luna': 1_000_000,
  'us.openai.gpt-6.1-sol': 1_000_000,
  'us.openai.gpt-6.2-sol': 1_050_000,
  'us.amazon.nova-2-lite-v1:0': 1_000_000,
};
const requestSchema = z.object({
  inferenceConfig: z.object({ maxTokens: z.number().int().positive() }),
  serviceTier: z.object({ type: z.literal('default') }).optional(),
  performanceConfig: z.object({ latency: z.literal('standard') }).optional(),
});

export function meteredRate(model: string, region: string): SpendRate {
  const price = Object.hasOwn(rates, 'bedrock:' + model)
    ? rates['bedrock:' + model]
    : undefined;
  const inputWindow = Object.hasOwn(inputWindows, model)
    ? inputWindows[model]
    : undefined;
  if (!price || !inputWindow || region !== 'us-east-1')
    throw new Error(
      'Spend metering has no verified Standard rate and context limit for ' + model,
    );
  const rate = price.long ?? price.short;
  return {
    inputWindow,
    inputNanos: Math.ceil(rate.input * 1000),
    outputNanos: Math.ceil(rate.output * 1000),
    cacheWriteNanos: Math.ceil(Math.max(rate.cache_write ?? 0, rate.input * 2) * 1000),
  };
}

export function meteredBedrockFetch(
  model: string,
  region: string,
  ledger = process.env.SONORA_SPEND_LEDGER,
  send: typeof fetch = fetch,
): typeof fetch {
  if (!ledger) throw new Error('A spend ledger is required for metered Bedrock calls');
  const rate = meteredRate(model, region);
  return async (input, init) => {
    if (
      input instanceof Request ||
      typeof init?.body !== 'string' ||
      init.method !== 'POST'
    )
      throw new Error(
        'Spend metering only supports non-streaming Bedrock Converse requests',
      );
    const url = new URL(input);
    const modelPath = decodeURIComponent(url.pathname);
    if (
      url.origin !== 'https://bedrock-runtime.' + region + '.amazonaws.com' ||
      modelPath !== '/model/' + model + '/converse' ||
      url.search
    )
      throw new Error('Unexpected endpoint in metered Bedrock request');
    const request = requestSchema.parse(JSON.parse(init.body));
    const settle = reserveSpend(ledger, model, rate, request.inferenceConfig.maxTokens);
    const response = await send(input, { ...init, redirect: 'error' });
    if (response.ok) {
      const { usage } = z
        .object({ usage: z.unknown().optional() })
        .parse(await response.clone().json());
      settle?.(usage);
    }
    return response;
  };
}
