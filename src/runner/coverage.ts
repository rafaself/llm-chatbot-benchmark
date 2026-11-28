import { createHash } from 'node:crypto';

export type CaseCoverage = ReadonlyMap<
  string,
  { category: string; turns: readonly string[] }
>;

export function hashCaseCoverage(coverage: CaseCoverage) {
  const sessions = [...coverage]
    .sort(([left], [right]) => (left < right ? -1 : Number(left > right)))
    .map(([id, session]) => [id, session.category, session.turns]);
  return createHash('sha256').update(JSON.stringify(sessions)).digest('hex');
}
