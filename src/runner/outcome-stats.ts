interface SessionOutcome {
  id: string;
  resolved: boolean;
}

interface CandidateOutcomes {
  model: string;
  session_outcomes: readonly SessionOutcome[];
}

interface ScoredCandidate extends CandidateOutcomes {
  session_outcomes: readonly (SessionOutcome & {
    category: string;
    turns: readonly { status: 'pass' | 'fail' }[];
  })[];
}

function indexCandidates(models: readonly CandidateOutcomes[]) {
  const candidates = new Map<string, Map<string, boolean>>();
  for (const model of models) {
    const sessions = new Map(
      model.session_outcomes.map((session) => [session.id, session.resolved]),
    );
    if (
      !sessions.size ||
      sessions.size !== model.session_outcomes.length ||
      candidates.has(model.model)
    ) {
      throw new Error('Missing or duplicate session or candidate for ' + model.model);
    }
    candidates.set(model.model, sessions);
  }
  return candidates;
}

function requireMatchingSessions(
  reference: Map<string, boolean>,
  candidate: Map<string, boolean> | undefined,
) {
  if (
    !candidate ||
    candidate.size !== reference.size ||
    [...reference.keys()].some((id) => !candidate.has(id))
  ) {
    throw new Error(
      'Comparisons require the same session IDs for all candidates and trials',
    );
  }
  return candidate;
}

function binomialCdf(successes: number, trials: number, probability: number) {
  const logOdds = Math.log(probability) - Math.log1p(-probability);
  let logTerm = trials * Math.log1p(-probability);
  let result = Math.exp(logTerm);
  for (let hits = 1; hits <= successes; hits++) {
    logTerm += Math.log(trials - hits + 1) - Math.log(hits) + logOdds;
    result += Math.exp(logTerm);
  }
  return result;
}

function invertBinomialCdf(successes: number, trials: number, target: number) {
  let lower = 0;
  let upper = 1;
  for (let iteration = 0; iteration < 48; iteration++) {
    const midpoint = (lower + upper) / 2;
    if (binomialCdf(successes, trials, midpoint) > target) lower = midpoint;
    else upper = midpoint;
  }
  return (lower + upper) / 2;
}

function discordanceBounds(successes: number, trials: number) {
  // Two marginal intervals each use two tails. A union bound gives at least
  // 95% coverage for the difference without assuming independent margins.
  const tail = 0.05 / 4;
  return {
    lower: successes === 0 ? 0 : invertBinomialCdf(successes - 1, trials, 1 - tail),
    upper: successes === trials ? 1 : invertBinomialCdf(successes, trials, tail),
  };
}

export function summarizePairedScores(models: readonly ScoredCandidate[]) {
  const entries = [...indexCandidates(models)];
  const pairs = entries.flatMap(([left, leftSessions], index) =>
    entries.slice(index + 1).map(([right, sessions]) => {
      const rightSessions = requireMatchingSessions(leftSessions, sessions);
      let both = 0;
      let leftOnly = 0;
      let rightOnly = 0;
      for (const [id, leftResolved] of leftSessions) {
        const rightResolved = rightSessions.get(id);
        if (leftResolved && rightResolved) both++;
        else if (leftResolved) leftOnly++;
        else if (rightResolved) rightOnly++;
      }
      const total = leftSessions.size;
      const leftBounds = discordanceBounds(leftOnly, total);
      const rightBounds = discordanceBounds(rightOnly, total);
      const lower = leftBounds.lower - rightBounds.upper;
      const upper = leftBounds.upper - rightBounds.lower;
      return {
        left,
        right,
        sessions: total,
        both_resolved: both,
        left_only: leftOnly,
        right_only: rightOnly,
        neither_resolved: total - both - leftOnly - rightOnly,
        resolution_rate_difference: (leftOnly - rightOnly) / total,
        confidence_interval_95: [
          Math.floor(lower * 1_000_000) / 1_000_000,
          Math.ceil(upper * 1_000_000) / 1_000_000,
        ],
      };
    }),
  );
  return {
    interval_method:
      'Clopper-Pearson marginal bounds with Bonferroni correction within each pair',
    models: models.map(({ model, session_outcomes }) => {
      const counts = (sessions: ScoredCandidate['session_outcomes']) => ({
        sessions: sessions.length,
        resolved: sessions.filter((session) => session.resolved).length,
        turns: sessions.reduce((sum, session) => sum + session.turns.length, 0),
        passed_turns: sessions.reduce(
          (sum, session) =>
            sum + session.turns.filter((turn) => turn.status === 'pass').length,
          0,
        ),
      });
      return {
        model,
        ...counts(session_outcomes),
        by_category: [...Map.groupBy(session_outcomes, (session) => session.category)]
          .sort(([left], [right]) => left.localeCompare(right, 'en'))
          .map(([category, sessions]) => ({ category, ...counts(sessions) })),
      };
    }),
    pairs,
  };
}

export function summarizeRepeatability(
  trials: readonly (readonly CandidateOutcomes[])[],
) {
  const [first] = trials;
  if (!first?.length || trials.length < 2)
    throw new Error('Reliability requires at least two trials and one candidate');
  const candidates = indexCandidates(first);
  const indexedTrials = trials.map(indexCandidates);
  if (indexedTrials.some((trial) => trial.size !== candidates.size))
    throw new Error('Reliability trials must use the same candidate cohort');
  return {
    trials: trials.length,
    models: [...candidates].map(([model, reference]) => {
      const outcomes = indexedTrials.map((trial) =>
        requireMatchingSessions(reference, trial.get(model)),
      );
      return {
        model,
        sessions: reference.size,
        resolved_in_every_trial: [...reference.keys()].filter((id) =>
          outcomes.every((trial) => trial.get(id)),
        ).length,
        resolved_by_trial: outcomes.map(
          (trial) => [...trial.values()].filter(Boolean).length,
        ),
      };
    }),
  };
}
