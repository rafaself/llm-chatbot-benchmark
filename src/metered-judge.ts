import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { generateText } from 'ai';
import type { ProviderResponse } from 'promptfoo';
import { meteredBedrockFetch } from './runner/metered-bedrock.ts';

interface JudgeConfig {
  model: string;
  region: string;
  maxTokens: number;
}

export default class MeteredJudge {
  #config: JudgeConfig;
  constructor({ config }: { config: JudgeConfig }) {
    this.#config = config;
  }

  id() {
    return 'bedrock:converse:' + this.#config.model;
  }

  async callApi(prompt: string): Promise<ProviderResponse> {
    if (process.env.BENCHMARK_ALLOW_PAID !== '1')
      return { error: 'Paid judge calls require --live --allow-paid' };
    try {
      const { model, region, maxTokens } = this.#config;
      const provider = createAmazonBedrock({
        region,
        credentialProvider: fromNodeProviderChain(),
        fetch: meteredBedrockFetch(model, region),
      });
      const result = await generateText({
        model: provider(model),
        prompt,
        maxOutputTokens: maxTokens,
        maxRetries: 0,
        timeout: { stepMs: 60000 },
      });
      return {
        output: result.text,
        tokenUsage: {
          prompt: result.totalUsage.inputTokens,
          completion: result.totalUsage.outputTokens,
          total: result.totalUsage.totalTokens,
          numRequests: 1,
        },
      };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}
