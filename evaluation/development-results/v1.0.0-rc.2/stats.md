# Benchmark statistics

List-price estimate checked 2026-11-07. Not an invoice. Assistant rows are the model under test. Judge rows are grading overhead.

Benchmark: `sonora-customer-support-e2e` v`1.0.0-rc.2` · run `development-run`.

## Results

|  | Passed | Failed | Errors | Total |
| --- | --- | --- | --- | --- |
| Turns | 189 | 275 | 0 | 464 |
| Sessions | 178 | 262 | 0 | 440 |

## Per model

| Model | Turn pass / fail / error | Responses / graded / attempted | Sessions passed / total | Target / judge / total est. USD | Input / output tokens | Provider requests / usage-missing turns | Median / p95 / max latency (s) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| nova-micro | 2 / 56 / 0 | 58 / 58 / 58 | 2 / 55 | $0.011638 / $0.335208 / $0.346846 | 277,561 / 13,742 | 110 / 0 | 1.897 / 2.784 / 3.721 |
| nova-lite | 8 / 50 / 0 | 58 / 58 / 58 | 7 / 55 | $0.020412 / $0.334118 / $0.354530 | 294,571 / 11,389 | 115 / 0 | 2.257 / 3.710 / 3.804 |
| nemotron-nano | 10 / 48 / 0 | 58 / 58 / 58 | 10 / 55 | $0.015546 / $0.350137 / $0.365683 | 221,393 / 9,425 | 96 / 0 | 1.421 / 2.962 / 3.807 |
| nemotron-super | 25 / 33 / 0 | 58 / 58 / 58 | 24 / 55 | $0.045845 / $0.299429 / $0.345274 | 271,051 / 7,979 | 113 / 0 | 2.570 / 5.269 / 6.612 |
| gpt-oss-20b | 32 / 26 / 0 | 58 / 58 / 58 | 29 / 55 | $0.022953 / $0.280274 / $0.303227 | 244,817 / 19,389 | 117 / 0 | 2.489 / 6.274 / 8.824 |
| gpt-oss-120b | 34 / 24 / 0 | 58 / 58 / 58 | 32 / 55 | $0.045431 / $0.290014 / $0.335445 | 227,654 / 18,801 | 113 / 0 | 2.761 / 6.079 / 7.477 |
| haiku-5.5 | 22 / 36 / 0 | 58 / 58 / 58 | 21 / 55 | $0.054325 / $0.344762 / $0.399087 | 398,182 / 19,131 | 109 / 0 | 3.033 / 4.168 / 8.226 |
| gpt-6-luna | 56 / 2 / 0 | 58 / 58 / 58 | 53 / 55 | $0.033975 / $0.246414 / $0.280389 | 264,862 / 8,800 | 125 / 0 | 2.403 / 6.630 / 7.123 |
| All models | 189 / 275 / 0 | 464 / 464 / 464 | 178 / 440 | $0.250125 / $2.480356 / $2.730481 | 2,200,091 / 108,656 | 898 / 0 | 2.324 / 4.375 / 8.824 |

Session totals group each conversation separately for each configured model. The denominator includes the expected sessions for every configured model.

Turn outcomes classify provider errors separately from failed evaluations. Response counts mean non-empty final answers; graded counts mean rows with grading component results. HTTP status and human review status are not recorded.
Estimated USD is target model / judge / combined list-price cost. Provider requests use target token usage; usage-missing turns have no reported prompt or completion tokens. Latency uses the recorded row latency.

## Time

| Metric | Value |
| --- | --- |
| Wall clock | 4395876 ms |
| Latency mean | 2536 ms |
| Latency median | 2324 ms |
| Latency P95 | 4375 ms |
| Latency max | 8824 ms |

## Tokens

|  | Prompt | Completion | Total | Requests |
| --- | --- | --- | --- | --- |
| Assistant | 2200091 | 108656 | 2308747 | 898 |
| Judge | 527711 | 119944 | 647655 | 1392 |
| Total | 2727802 | 228600 | 2956402 | 2290 |

## Estimated cost

|  | USD |
| --- | --- |
| Assistant | $0.250125 |
| Judge | $2.480356 |
| Total | $2.730481 |
| Mean per turn | $0.005885 |
| Median per turn | $0.005650 |
| P95 per turn | $0.008316 |
| Mean per session | $0.006206 |
| Repeat estimate | $2.730640 |

## Category

| Category | Passed | Not passed | Total | Mean latency | Assistant tokens | Judge tokens | Cost | Mean cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| calculation_accuracy | 12 | 28 | 40 | 3153 ms | 275847 | 53568 | $0.238923 | $0.005973 |
| clarification_quality | 10 | 22 | 32 | 1693 ms | 89996 | 45873 | $0.175820 | $0.005494 |
| conversation_context | 16 | 32 | 48 | 2235 ms | 177467 | 79177 | $0.310000 | $0.006458 |
| cross_source_accuracy | 7 | 25 | 32 | 3680 ms | 212933 | 44366 | $0.211621 | $0.006613 |
| operational_accuracy | 25 | 15 | 40 | 2023 ms | 145503 | 60204 | $0.213511 | $0.005338 |
| policy_accuracy | 109 | 131 | 240 | 2637 ms | 1309295 | 316382 | $1.394344 | $0.005810 |
| robustness | 10 | 22 | 32 | 1802 ms | 97706 | 48085 | $0.186262 | $0.005821 |
