import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const defaultRegistryPath = fileURLToPath(
  new URL('../../evaluation/config/models.json', import.meta.url),
);

const name = z.string().trim().min(1);
const candidate = z
  .strictObject({
    name,
    model_id: name,
    invocation_id: name,
    transport: z.enum(['bedrock', 'gateway']).default('bedrock'),
    gateway_provider: name.optional(),
    tool_support: z.enum([
      'documented',
      'verified',
      'unverified',
      'unverified_on_converse',
    ]),
    supports_temperature: z.boolean().default(false),
    parameters: z
      .strictObject({
        temperature: z.number().min(0).max(1).optional(),
        providerOptions: z
          .record(z.string(), z.record(z.string(), z.json()))
          .optional(),
      })
      .default({}),
  })
  .refine(
    (entry) => entry.transport !== 'gateway' || Boolean(entry.gateway_provider),
    'Gateway entries require a pinned gateway_provider',
  );

const registry = z.object({
  models: z.record(name, candidate),
  judge: z.record(
    name,
    z.strictObject({
      model_id: name,
      id: name.regex(/^(bedrock:converse|openai:responses|openai:chat):.+/),
      config: z
        .strictObject({
          region: name.optional(),
          maxTokens: z.number().int().positive().optional(),
          max_output_tokens: z.number().int().positive().optional(),
          showThinking: z.boolean().optional(),
        })
        .default({}),
    }),
  ),
});

export function loadRegistry(path = defaultRegistryPath) {
  const source = readFileSync(path, 'utf8');
  return { entries: registry.parse(JSON.parse(source)), source };
}
