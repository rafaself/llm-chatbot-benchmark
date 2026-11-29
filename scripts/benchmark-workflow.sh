#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

usage() {
  cat >&2 <<'EOF'
Usage: npm run benchmark:workflow -- preview <stage> <run-root> <judge> <request-cap> <model>...
       npm run benchmark:workflow -- run <stage> --allow-paid <run-root> <judge> <request-cap> <model>...
       npm run benchmark:workflow -- run-official <stage> --allow-paid <run-root> <judge> <request-cap> <model>...
Stages: pilot, calibration, development, workflows, heldout, private-holdout, reliability
Official stages: calibration, heldout, private-holdout, reliability
Set SONORA_MODEL_REGISTRY to use a custom candidate and judge registry.
Set SONORA_PROBE_UNVERIFIED=1 only for a pilot that probes unverified tool routes.
Set SONORA_PRIVATE_HOLDOUT_DATASET to the local path for private-holdout.
EOF
  exit 2
}

(($# >= 6)) || usage
mode=$1
stage=$2
shift 2
runner=(node src/run.ts)
case $mode in
  preview) mode_args=(--prepare-only) ;;
  run|run-official)
    [[ ${1:-} == --allow-paid ]] || usage
    shift
    mode_args=(--allow-paid --allow-failed-cases)
    ;;
  *) usage ;;
esac
(($# >= 4)) || usage
run_root=$1
judge=$2
request_cap=$3
shift 3
models=("$@")
[[ $request_cap =~ ^[1-9][0-9]{0,8}$ ]] || usage
if [[ $mode == run-official ]]; then
  case $stage in calibration|heldout|private-holdout|reliability) ;; *) usage ;; esac
  runner=(node scripts/benchmark-release.ts run-stage "$stage" "$run_root")
  mode=run
fi
for model in "${models[@]}"; do
  if [[ -z $model || $model == -* ]]; then
    printf '%s\n' 'Candidate keys must be non-empty and cannot start with a dash.' >&2
    usage
  fi
done

golden=evaluation/datasets/golden
workflow_dataset=$golden/workflows.draft.jsonl
trials=1
dataset_args=()
case $stage in
  pilot) dataset_args=(--dataset evaluation/datasets/context-session.jsonl) ;;
  calibration) dataset_args=(--calibration) ;;
  development) dataset_args=(--dataset "$golden/development.jsonl") ;;
  workflows) dataset_args=(--dataset "$workflow_dataset") ;;
  heldout) dataset_args=(--dataset "$golden/heldout.jsonl") ;;
  private-holdout)
    [[ -n ${SONORA_PRIVATE_HOLDOUT_DATASET:-} && -f $SONORA_PRIVATE_HOLDOUT_DATASET ]] || usage
    private_dataset=$(realpath -- "$SONORA_PRIVATE_HOLDOUT_DATASET")
    if git ls-files --error-unmatch -- "$private_dataset" >/dev/null 2>&1; then
      printf '%s\n' 'Private holdout must be stored outside tracked Git files.' >&2
      exit 2
    fi
    dataset_args=(--dataset "$private_dataset")
    ;;
  reliability)
    dataset_args=(--dataset "$workflow_dataset" --category cross_source_accuracy robustness)
    trials=3
    ;;
  *) usage ;;
esac

registry=()
if [[ -n ${SONORA_MODEL_REGISTRY:-} ]]; then
  registry=(--registry "$SONORA_MODEL_REGISTRY")
fi
probe=()
meter=()
if [[ -n ${SONORA_SPEND_LEDGER:-} ]]; then
  meter=(--meter-spend)
fi
if [[ ${SONORA_PROBE_UNVERIFIED:-0} == 1 ]]; then
  [[ $stage == pilot ]] || usage
  probe=(--allow-unverified-tools)
fi

per_trial=$((request_cap / trials))
((per_trial > 0)) || usage
mkdir -p -- "$run_root"
comparisons=()
for ((trial = 1; trial <= trials; trial++)); do
  output="$run_root/$stage-$mode"
  if ((trials > 1)); then output+="-$trial"; fi
  "${runner[@]}" --live "${mode_args[@]}" "${registry[@]}" "${probe[@]}" "${meter[@]}" \
    "${dataset_args[@]}" --judge "$judge" \
    --max-requests "$per_trial" --output "$output" --models "${models[@]}"
  comparisons+=("$output/comparison.json")
done

if [[ $mode == run && $stage == reliability ]]; then
  reliability=$(node src/replay.ts reliability "${comparisons[@]}")
  printf '%s\n' "$reliability" | tee "$run_root/reliability.json"
fi
