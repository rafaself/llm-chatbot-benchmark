# Official Sonora promotion

The official comparison measures completed support sessions for the declared
model and serving routes. Use the versioned fixtures, the same judge and core
runtime settings across stages, and the exact cohort declared for the public
and private holdouts. Use the development results to select routes and focus
cases before freezing the protocol. [Release runbook](runbook.md)

## Prepare and freeze

Have a reviewer independent of the case author verify the development, workflow,
public holdout, and private holdout labels. Record the reviewed dataset hashes.
Have the private holdout custodian confirm that its scenarios and near-duplicates
were kept out of development. Choose its coverage and sample size before scoring.
Keep the file and raw Promptfoo traces outside tracked Git files.

Once the reviewed inputs and release settings are settled, set the intended
official version in `evaluation/benchmark.json` and commit the benchmark
definition. Preview the four release stages from that clean revision. Example
caps for the public stages are in the runbook. Derive the private cap from its
turn count and candidate count, then verify it in the preview.

```bash
# After previewing calibration, heldout, and reliability.
export SONORA_PRIVATE_HOLDOUT_DATASET=/absolute/path/to/private-holdout.jsonl
npm run benchmark:workflow -- preview private-holdout "$run_root" "$judge" "$private_cap" "${models[@]}"
mkdir -p evaluation/protocols
npm run --silent benchmark:release -- freeze "$run_root" > evaluation/protocols/v1.0.0.json
```

Commit the protocol ahead of the live release runs. The official artifacts
must point to a clean run revision containing that exact protocol. Freeze
captures the resolved routes, judge settings, request ceilings, selected-case
hashes, shared source hashes, and per-stage datasets. It also commits to the
session IDs, categories, and ordered turn IDs for each stage, so the verifier
can check coverage using the published outcomes. It omits local dataset,
registry, and output paths. The private source file stays with its custodian.

## Collect the evidence

Place the signed label review at `$run_root/label-review.json` before execution.
After explicit approval for the previewed ceilings, use `run-official` with the
same arguments as the preview. It checks the committed protocol against the
prepared run before starting Promptfoo.

```bash
npm run benchmark:workflow -- run-official calibration --allow-paid "$run_root" "$judge" "$calibration_cap" "${calibration_models[@]}"
```

Complete the blinded review from the calibration run. A reviewer records the
agreement results and adjudicates every
false pass on answer quality or groundedness. The two core rubrics each require
at least 85% agreement. Resolve any critical false pass before running the
release holdouts or the three fresh reliability trials. If the judge or the
reviewed cases change, freeze the revised protocol and repeat calibration.
Place the signed review at `$run_root/judge-review.json` and the agreement at
`$run_root/judge-review/agreement.json`. The other official stages require
complete calibration and a passing review from the same frozen revision.

```bash
npm run benchmark:workflow -- run-official heldout --allow-paid "$run_root" "$judge" "$heldout_cap" "${models[@]}"
npm run benchmark:workflow -- run-official private-holdout --allow-paid "$run_root" "$judge" "$private_cap" "${models[@]}"
npm run benchmark:workflow -- run-official reliability --allow-paid "$run_root" "$judge" "$reliability_cap" "${repeat_models[@]}"
```

Keep the completed run folders under the same `$run_root`. Write the release
report to `$run_root/README.md`.

The resulting bundle under `evaluation/official-results/v<version>/` contains
the following files:

- `release.json` with schema version 2, classification `official`, the
  benchmark `version`, `source_revision`, and `protocol_sha256`.
- `protocol.json`, an exact copy of the committed protocol.
- `label-review.json` with `reviewer`, `signed_at`,
  `independently_reviewed_datasets` (SHA-256 digests),
  `private_holdout_custodian`, and `private_holdout_kept_out_of_development`.
- `agreement.json`, the output of `benchmark:review -- compare`, and
  `judge-review.json` with `reviewer`, `signed_at`, `review_set`,
  `agreement_sha256`, `calibration_comparison_sha256`,
  `reviewed_core_false_passes`, and `unresolved_critical_false_passes`.
- `metadata.json` and `comparison.json` in `calibration-run/`,
  `heldout-run/`, `private-holdout-run/`, and `reliability-run-1/` through
  `reliability-run-3/`. The bundle retains run provenance and omits local
  paths and internal session records from metadata. The private comparison
  contains only opaque case IDs, category keys, counts, and pass/fail outcomes.
- `README.md` with the result, scope, and limitations.
- `results-summary.json` generated from the run comparisons. It contains
  paired outcomes and category counts for both holdouts, plus the number of
  sessions resolved in each reliability trial and in all three trials.
  Per-stage `stats.md` can accompany the public runs.
- `SHA256SUMS` listing the SHA-256 of every other file in the snapshot.

The review files are attestations from the named reviewers. The verifier
checks their coverage, dates, and attachment to the evidence. The review
itself remains a human responsibility.

## Verify and publish

```bash
npm run benchmark:release -- bundle "$run_root"
npm run benchmark:release -- verify evaluation/official-results/v1.0.0
```

The bundle command builds the scorecard and checksum manifest, then places the
snapshot in the results directory after verification. It refuses to replace
an existing snapshot. Review the report and files before committing and
publishing them.

Verification checks the committed protocol, source files,
review and calibration records, case coverage, exact serving configurations,
three distinct repeat trials, the recomputed scorecard, and artifact checksums.
Keep raw private questions, gold answers, and logs outside the public snapshot.
In the report, include the paired outcome counts and uncertainty from the common sessions,
along with per-category denominators and repeat success. For each pair, the
scorecard reports the resolution-rate difference with a conservative 95%
interval from Clopper–Pearson bounds on the two discordance rates. These are
per-pair intervals and assume independent sampled sessions. Report the uncertainty
in light of the workload and sampling design.
[Clopper and Pearson's binomial interval method](https://doi.org/10.1093/biomet/26.4.404)
