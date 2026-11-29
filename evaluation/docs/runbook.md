# Sonora benchmark release runbook

The release goal is to compare how reliably candidate routes resolve Sonora support conversations under the same benchmark contract. The headline is resolved sessions out of planned sessions. Publish the category results, common failure causes, trial consistency, and the latency and cost needed to achieve that quality.

## Freeze the comparison

Use one revision, candidate registry, grading route, and configuration per comparison. A candidate is an exact model and serving route. Record sampling controls, tool support, and the maximum answer tokens, tool steps, retries, and request timeout. Sonora fixes the prompt, retriever, policy and SQLite fixtures, tools, labels, and grading criteria across the candidate pool. Settings specific to a route are visible in the registry and resolved config. Promptfoo receives gold labels for grading. Candidate models receive the conversation and tool interface and results.

The v0.0.1 artifact was run from `ee0d561c47c5bb1247d38df22982e3738ca3348c`. The starting revision for this work was `ddd335b8c1a003e3871f6b6d39a8b2bcc1834573`. The replay verifies the original development dataset hash against the release manifest and applies the session rule to saved assertion verdicts. The release candidate uses updated rubrics and tool checks, so evaluate all routes on the new definition before reporting a comparison. [Original release manifest](../official-results/v0.0.1/release.json)

The checked-in registry provides Bedrock candidates and Bedrock or OpenAI judge routes. Use `SONORA_MODEL_REGISTRY` to pass another JSON registry to the workflow, or `--registry` with the runner. Candidate keys and judge keys are labels of your choice. Set each entry's `model_id` to the same canonical identifier for that underlying model across routes. The runner rejects candidate and judge collisions on this identifier. Choose a judge from another model family where feasible.

For a candidate served through AI Gateway, set `transport` to `gateway`, `invocation_id` to the gateway model ID, and `gateway_provider` to the exact provider slug. The adapter restricts the call to that provider and uses the same AI SDK tool loop and limits as Bedrock. Use `AI_GATEWAY_API_KEY` for Gateway, the AWS credential chain for Bedrock, and `OPENAI_API_KEY` for native OpenAI judging. Keep credentials in the environment. Check every exact route in the pilot before including its scores. For example, a Gateway registry entry has this shape.

```json
{
  "name": "Example candidate",
  "model_id": "publisher.model-version",
  "invocation_id": "publisher/model-version",
  "transport": "gateway",
  "gateway_provider": "provider-slug",
  "tool_support": "unverified",
  "supports_temperature": false
}
```

The names in this entry are placeholders. Use the sampled settings supported by each real route, and classify comparisons by the configured routes and controls. Missing rates or usage are reported as unknown. [Registry examples](../config/models.json) · [Gateway provider controls](https://vercel.com/docs/ai-gateway/models-and-providers/provider-options)

## 1. Verify locally and preview the plan

Run from the repository root using Bash and Node.js 22.22 or later. The example uses nine candidates, including GPT-6.1 Sol, and GPT-6.2 Sol as the Bedrock judge. Substitute keys for your own cohort and judge. Each command takes a stage-wide request ceiling. Reliability divides its ceiling across three independent launches. The ceilings bound planned benchmark calls including rubric calls and configured retries. Use provider-side usage and the pilot to check budget in dollars.

For a metered run, preflight checks whether the ledger can reserve one request
for each configured route before starting Promptfoo. Full-context
reservations on the Sol routes can exceed a small dollar budget. The offline
previews remain available for those configurations.

```bash
npm ci
npm run check
npm run smoke
npm run --silent benchmark:replay -- archive

run_root="evaluation/results/rc-$(date -u +%Y%m%dT%H%M%SZ)"
judge=bedrock-sol-6.2
models=(nova-micro nova-lite nemotron-nano nemotron-super gpt-oss-20b gpt-oss-120b haiku-5.5 gpt-6-luna gpt-6.1-sol)
calibration_models=(nova-micro haiku-5.5 gpt-6.1-sol)
repeat_models=(nova-micro gpt-6-luna)

npm run benchmark:workflow -- preview pilot "$run_root" "$judge" 189 "${models[@]}"
npm run benchmark:workflow -- preview calibration "$run_root" "$judge" 735 "${calibration_models[@]}"
npm run benchmark:workflow -- preview development "$run_root" "$judge" 3654 "${models[@]}"
npm run benchmark:workflow -- preview workflows "$run_root" "$judge" 2268 "${models[@]}"
npm run benchmark:workflow -- preview heldout "$run_root" "$judge" 630 "${models[@]}"
npm run benchmark:workflow -- preview reliability "$run_root" "$judge" 756 "${repeat_models[@]}"
```

Use the preview's `metadata.json` to verify the cases, routes, hashes and ceiling. Smoke verifies fixture wiring. For a route marked unverified, preview and run its pilot with `SONORA_PROBE_UNVERIFIED=1` and a separate output root. Record the exact tested route and mark it verified in the selected registry only after observing successful tool exchange.

## 2. Pilot every route, then calibrate the judge

Each live command requires explicit paid authorization. The pilot runs one three-turn session per candidate. Check the actual order lookup, history propagation, policy retrieval, and judge replies in the raw result. Check for entitlement, throttling, and missing usage. Confirm the pricing date and forecast the rest of the run from actual pilot usage.

Calibration uses 35 turns across 24 sessions. It adds four full workflows from `workflows.draft.jsonl` to the existing development selection. Independently review the labels for `SON-WFL-001`, `SON-WFL-004`, `SON-WFL-006`, and `SON-WFL-008` against the fixture and policy before calibrating. These cases test reuse of earlier tool evidence, fresh evidence after a correction or a new question, and another customer's privacy boundary.

```bash
npm run benchmark:workflow -- run pilot --allow-paid "$run_root" "$judge" 189 "${models[@]}"
npm run benchmark:workflow -- run calibration --allow-paid "$run_root" "$judge" 735 "${calibration_models[@]}"
npm run benchmark:review -- export "$run_root/calibration-run/result.json" "$run_root/judge-review" 48
```

Give `judge-review/review.json` to an independent reviewer. Keep `key.json` private to the evaluation operator. The export reserves one graded example for each of the seven focus turns, then fills the sample across categories, candidate routes, and judge verdicts. It stops if a focus turn has no eligible answer. The reviewer checks the reference against the policy or SQLite fixture, then replaces the three null grades with true or false. Grade answer quality on all material required facts and prohibited claims. Grade groundedness on the supplied transcript and tool evidence available for that turn. For an explicit repeat request, the preceding answer can be grounded in earlier tool evidence. Grade directness on how clearly and promptly the answer addresses the customer.

```bash
npm run --silent benchmark:review -- compare \
  "$run_root/judge-review/key.json" "$run_root/judge-review/review.json" \
  > "$run_root/judge-review/agreement.json"
```

For this release, use 85% agreement on answer quality and groundedness as an initial calibration gate. Also adjudicate every false pass on privacy, material factual errors, or unsupported commitments. The sample is deliberately stratified, so report its agreement as calibration evidence for that sample. If the judge or labels change, freeze a new configuration and recalibrate before opening the holdout. Record the rubric and reviewer decision with the run.

## 3. Run the full comparison and diagnose failures

Run the original development suite and the added 12-scenario workflow suite as distinct scorecards. The workflow suite exercises corrections, missing identifiers, privacy, and mixed policy and operational questions. Its labels are drafts. Obtain independent source review before promoting them or relying on their scores for a decision. The original development labels also require review for decision-grade use.

```bash
npm run full-benchmark -- --allow-paid "$run_root" "$judge" 3654 "${models[@]}"
npm run benchmark:workflow -- run workflows --allow-paid "$run_root" "$judge" 2268 "${models[@]}"
```

`comparison.md` lists session resolution, unfinished replies, diagnostic failures, infrastructure errors, and per-candidate category breakdowns. `comparison.json` includes every planned session and each turn's failing checks. The headline requires a completed reply with passing answer quality, groundedness, and tool accuracy on every turn. Exact policy-section recall and directness help diagnose differences between routes. `stats.md` has target latency, separate target and judge costs, and the original Promptfoo pass counts.

Use the raw trace to distinguish retrieval misses, wrong or forbidden tool attempts, missing tool executions, unsupported answers, and provider or grader errors. Report per-category denominators, including small ones. A candidate reply that runs out of tokens contributes a failed turn and remains in the comparison. The workflow exits nonzero when a provider error, grader error, missing result, or duplicate prevents a complete outcome matrix. Diagnose the error and use a fresh run root and request ceiling for a retry.

For a model decision, compare candidates on the same sessions, look at the disagreements, and report quality together with p95 latency and cost. For close scores, report the paired counts of which candidate resolved each session and how often the result repeated. Make a recommendation for the intended support workload and state the evidence behind it.

## 4. Open the holdout and measure repeatability

First freeze the release-candidate prompt, data, tools, judge, rubrics, and model cohort after reviewing development cases. Keep the existing public holdout for the release check. Its small sample and public status limit the claims it can support. Use an independently maintained private set for a blind claim.

For a publishable release, follow the official promotion procedure and use its `run-official` commands for calibration, both holdouts, and reliability. [Official promotion procedure](official-promotion.md)

```bash
npm run benchmark:workflow -- run heldout --allow-paid "$run_root" "$judge" 630 "${models[@]}"
npm run benchmark:workflow -- run reliability --allow-paid "$run_root" "$judge" 756 "${repeat_models[@]}"
```

Reliability uses the cross-source and robustness cases from the workflow suite, with fresh conversation history in each trial. Select the finalist or regression-control keys before launching the three trials. `reliability.json` reports how many sessions each route resolved in every trial and gives per-trial counts. Confirm both the chosen routes and the repeated-case coverage when making reliability claims.

## 5. Publish the evidence

Keep the resolved config, raw traces and logs, and applicable registry in the working run archive. The official bundle records source hashes, calibration agreement and reviewer attestations, comparisons, public run statistics, and repeatability. Include the serving routes, blocked or unverified candidates, request budget and usage, scoring changes and their impact on comparability, and unknown cost or latency fields. Label replay, fixture, draft, and live evidence in the final report. Build and verify the immutable snapshot before publication. [Official promotion procedure](official-promotion.md)
