# Sonora v1.0.0-rc.2 development results

The November 28, 2026 live run compared eight model routes on the same 55
fictional support sessions. It recorded all 464 turns with zero provider or
grader errors. GPT-6 Luna resolved 53 of 55 sessions. GPT-OSS 120B followed at
37 of 55.

The headline score is session resolution in the comparison report. The timing
and cost report also contains Promptfoo's original aggregate assertion counts.
GPT-6.1 Sol served only as the grader. The labels and judge still need
independent review, and this snapshot covers the development dataset.

- [Session comparison and category breakdown](comparison.md)
- [Timing, requests, and estimated costs](stats.md)
- [Release provenance](release.json) and [run metadata](metadata.json)
- [Compressed Promptfoo result](result.json.gz) and [resolved config](config.yaml)

Verify the copied artifacts with `sha256sum --check SHA256SUMS` from this
directory. Use `gzip -dc result.json.gz` to read the original Promptfoo JSON.
