import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const nanos = z.number().int().safe().nonnegative();
const entrySchema = z.discriminatedUnion('event', [
  z.strictObject({ event: z.literal('limit'), nanos: nanos.positive() }),
  z.strictObject({
    event: z.literal('reserve'),
    id: z.uuid(),
    route: z.string(),
    nanos,
  }),
  z.strictObject({ event: z.literal('settle'), id: z.uuid(), nanos }),
]);

type Entry = z.infer<typeof entrySchema>;
const inputUsage = z.object({
  inputTokens: z.number().int().safe().nonnegative(),
  outputTokens: z.number().int().safe().nonnegative(),
  cacheReadInputTokens: z.number().int().safe().nonnegative().optional(),
  cacheWriteInputTokens: z.number().int().safe().nonnegative().optional(),
});

export interface SpendRate {
  inputWindow: number;
  inputNanos: number;
  outputNanos: number;
  cacheWriteNanos?: number;
}

function reservationNanos(rate: SpendRate, maxOutputTokens: number) {
  const input = Math.max(rate.inputNanos, rate.cacheWriteNanos ?? rate.inputNanos);
  return nanos
    .positive()
    .parse(rate.inputWindow * input + maxOutputTokens * rate.outputNanos);
}

function readLedger(path: string) {
  const entries: Entry[] = readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => entrySchema.parse(JSON.parse(line)));
  const header = entries.shift();
  if (header?.event !== 'limit')
    throw new Error('Spend ledger requires an initial limit');
  const requests = new Map<string, { held: number; actual?: number }>();
  for (const entry of entries) {
    if (entry.event === 'reserve' && !requests.has(entry.id)) {
      requests.set(entry.id, { held: entry.nanos });
    } else if (entry.event === 'settle') {
      const request = requests.get(entry.id);
      if (!request || request.actual !== undefined || entry.nanos > request.held)
        throw new Error('Invalid spend settlement');
      request.actual = entry.nanos;
    } else {
      throw new Error('Invalid spend ledger event');
    }
  }
  const total = [...requests.values()].reduce(
    (amount, request) => amount + (request.actual ?? request.held),
    0,
  );
  if (total > header.nanos) throw new Error('Spend ledger exceeds its approved limit');
  return { limit: header.nanos, total, requests };
}

export function initializeSpend(path: string, maxNanos: number) {
  const limit = nanos.positive().parse(maxNanos);
  appendFileSync(path, JSON.stringify({ event: 'limit', nanos: limit }) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
}

export function requireSpendCapacity(
  ledger: string | undefined,
  route: string,
  rate: SpendRate,
  maxOutputTokens: number,
) {
  if (!ledger)
    throw new Error('Set SONORA_SPEND_LEDGER to the approved shared spend ledger');
  const { total, limit } = readLedger(ledger);
  if (reservationNanos(rate, maxOutputTokens) > limit - total)
    throw new Error('The spend ledger cannot reserve one call for ' + route);
}

function transact(
  path: string,
  update: (state: ReturnType<typeof readLedger>) => Entry,
) {
  const lock = path + '.lock';
  const fd = openSync(lock, 'wx', 0o600);
  try {
    appendFileSync(path, JSON.stringify(update(readLedger(path))) + '\n');
  } finally {
    closeSync(fd);
    rmSync(lock);
  }
}

export function reserveSpend(
  path: string | undefined,
  route: string,
  rate: SpendRate,
  maxOutputTokens: number,
) {
  if (!path) return undefined;
  if (!existsSync(path))
    throw new Error('Initialize the approved spend ledger before invoking models');
  const ceiling = reservationNanos(rate, maxOutputTokens);
  const id = randomUUID();
  transact(path, ({ total, limit }) => {
    if (total + ceiling > limit)
      throw new Error('Spend ceiling would be exceeded by the next model call');
    return { event: 'reserve', id, route, nanos: ceiling };
  });
  return (usage: unknown) => {
    const parsed = inputUsage.safeParse(usage);
    if (!parsed.success) return; // Preserve the full reservation when the billable usage is unknown.
    const tokens = parsed.data;
    const actual =
      tokens.inputTokens * rate.inputNanos +
      tokens.outputTokens * rate.outputNanos +
      (tokens.cacheReadInputTokens ?? 0) * rate.inputNanos +
      (tokens.cacheWriteInputTokens ?? 0) * (rate.cacheWriteNanos ?? rate.inputNanos);
    transact(path, ({ requests }) => {
      const request = requests.get(id);
      if (!request || actual > request.held)
        throw new Error('Provider usage exceeded the reservation');
      return { event: 'settle', id, nanos: nanos.parse(actual) };
    });
  };
}
