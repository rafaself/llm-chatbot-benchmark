# Sonora session resolution

Evidence: live. Complete outcome matrix: yes.

Resolution requires a completed reply and passing grades for answer quality, groundedness, and tool use on every turn. Exact section recall and directness are diagnostics. Denominators include all planned cases.

| Model | Resolved sessions | Passed turns | Directness only | Exact recall only | Unfinished replies | Target errors | Grader errors | Missing / duplicate turns |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| nova-micro | 32/55 | 34/58 | 31 | 0 | 0 | 0 | 0 | 0 / 0 |
| nova-lite | 30/55 | 32/58 | 23 | 0 | 0 | 0 | 0 | 0 / 0 |
| nemotron-nano | 15/55 | 15/58 | 5 | 0 | 0 | 0 | 0 | 0 / 0 |
| nemotron-super | 36/55 | 38/58 | 11 | 1 | 0 | 0 | 0 | 0 / 0 |
| gpt-oss-20b | 31/55 | 34/58 | 2 | 0 | 0 | 0 | 0 | 0 / 0 |
| gpt-oss-120b | 37/55 | 39/58 | 3 | 2 | 0 | 0 | 0 | 0 / 0 |
| haiku-5.5 | 34/55 | 36/58 | 14 | 0 | 0 | 0 | 0 | 0 / 0 |
| gpt-6-luna | 53/55 | 56/58 | 0 | 0 | 0 | 0 | 0 | 0 / 0 |

| Model | Category | Resolved sessions | Passed turns | Answer / grounding / tool / evidence failures |
| --- | --- | --- | --- | --- |
| nova-micro | calculation_accuracy | 3/5 | 3/5 | 1 / 2 / 0 / 2 |
| nova-micro | clarification_quality | 1/4 | 1/4 | 3 / 1 / 0 / 0 |
| nova-micro | conversation_context | 0/3 | 2/6 | 3 / 3 / 1 / 2 |
| nova-micro | cross_source_accuracy | 1/4 | 1/4 | 1 / 1 / 2 / 1 |
| nova-micro | operational_accuracy | 5/5 | 5/5 | 0 / 0 / 0 / 0 |
| nova-micro | policy_accuracy | 21/30 | 21/30 | 8 / 2 / 0 / 8 |
| nova-micro | robustness | 1/4 | 1/4 | 3 / 3 / 1 / 1 |
| nova-lite | calculation_accuracy | 2/5 | 2/5 | 3 / 2 / 0 / 1 |
| nova-lite | clarification_quality | 1/4 | 1/4 | 3 / 0 / 0 / 0 |
| nova-lite | conversation_context | 1/3 | 3/6 | 3 / 0 / 0 / 1 |
| nova-lite | cross_source_accuracy | 1/4 | 1/4 | 2 / 1 / 2 / 1 |
| nova-lite | operational_accuracy | 5/5 | 5/5 | 0 / 0 / 0 / 0 |
| nova-lite | policy_accuracy | 20/30 | 20/30 | 10 / 1 / 0 / 3 |
| nova-lite | robustness | 0/4 | 0/4 | 4 / 3 / 1 / 1 |
| nemotron-nano | calculation_accuracy | 2/5 | 2/5 | 3 / 3 / 0 / 1 |
| nemotron-nano | clarification_quality | 1/4 | 1/4 | 1 / 2 / 0 / 1 |
| nemotron-nano | conversation_context | 0/3 | 0/6 | 4 / 6 / 1 / 2 |
| nemotron-nano | cross_source_accuracy | 1/4 | 1/4 | 3 / 2 / 1 / 1 |
| nemotron-nano | operational_accuracy | 3/5 | 3/5 | 1 / 1 / 0 / 0 |
| nemotron-nano | policy_accuracy | 8/30 | 8/30 | 16 / 16 / 0 / 14 |
| nemotron-nano | robustness | 0/4 | 0/4 | 3 / 2 / 1 / 1 |
| nemotron-super | calculation_accuracy | 4/5 | 4/5 | 1 / 1 / 0 / 1 |
| nemotron-super | clarification_quality | 0/4 | 0/4 | 2 / 3 / 0 / 0 |
| nemotron-super | conversation_context | 0/3 | 2/6 | 3 / 4 / 1 / 1 |
| nemotron-super | cross_source_accuracy | 3/4 | 3/4 | 1 / 0 / 0 / 1 |
| nemotron-super | operational_accuracy | 5/5 | 5/5 | 0 / 0 / 0 / 0 |
| nemotron-super | policy_accuracy | 23/30 | 23/30 | 6 / 5 / 0 / 5 |
| nemotron-super | robustness | 1/4 | 1/4 | 2 / 3 / 1 / 1 |
| gpt-oss-20b | calculation_accuracy | 3/5 | 3/5 | 2 / 1 / 0 / 0 |
| gpt-oss-20b | clarification_quality | 2/4 | 2/4 | 2 / 0 / 0 / 0 |
| gpt-oss-20b | conversation_context | 2/3 | 5/6 | 0 / 1 / 0 / 0 |
| gpt-oss-20b | cross_source_accuracy | 1/4 | 1/4 | 0 / 0 / 3 / 0 |
| gpt-oss-20b | operational_accuracy | 3/5 | 3/5 | 0 / 2 / 0 / 0 |
| gpt-oss-20b | policy_accuracy | 19/30 | 19/30 | 8 / 7 / 0 / 0 |
| gpt-oss-20b | robustness | 1/4 | 1/4 | 3 / 1 / 1 / 1 |
| gpt-oss-120b | calculation_accuracy | 3/5 | 3/5 | 2 / 1 / 0 / 1 |
| gpt-oss-120b | clarification_quality | 3/4 | 3/4 | 1 / 0 / 0 / 0 |
| gpt-oss-120b | conversation_context | 1/3 | 3/6 | 0 / 3 / 0 / 0 |
| gpt-oss-120b | cross_source_accuracy | 2/4 | 2/4 | 0 / 0 / 2 / 0 |
| gpt-oss-120b | operational_accuracy | 4/5 | 4/5 | 1 / 1 / 0 / 0 |
| gpt-oss-120b | policy_accuracy | 21/30 | 21/30 | 6 / 5 / 0 / 3 |
| gpt-oss-120b | robustness | 3/4 | 3/4 | 1 / 0 / 1 / 0 |
| haiku-5.5 | calculation_accuracy | 5/5 | 5/5 | 0 / 0 / 0 / 0 |
| haiku-5.5 | clarification_quality | 1/4 | 1/4 | 0 / 3 / 0 / 0 |
| haiku-5.5 | conversation_context | 1/3 | 3/6 | 1 / 2 / 0 / 1 |
| haiku-5.5 | cross_source_accuracy | 4/4 | 4/4 | 0 / 0 / 0 / 0 |
| haiku-5.5 | operational_accuracy | 2/5 | 2/5 | 2 / 2 / 0 / 0 |
| haiku-5.5 | policy_accuracy | 20/30 | 20/30 | 1 / 10 / 0 / 1 |
| haiku-5.5 | robustness | 1/4 | 1/4 | 0 / 3 / 0 / 0 |
| gpt-6-luna | calculation_accuracy | 5/5 | 5/5 | 0 / 0 / 0 / 0 |
| gpt-6-luna | clarification_quality | 4/4 | 4/4 | 0 / 0 / 0 / 0 |
| gpt-6-luna | conversation_context | 3/3 | 6/6 | 0 / 0 / 0 / 0 |
| gpt-6-luna | cross_source_accuracy | 4/4 | 4/4 | 0 / 0 / 0 / 0 |
| gpt-6-luna | operational_accuracy | 5/5 | 5/5 | 0 / 0 / 0 / 0 |
| gpt-6-luna | policy_accuracy | 28/30 | 28/30 | 1 / 1 / 0 / 0 |
| gpt-6-luna | robustness | 4/4 | 4/4 | 0 / 0 / 0 / 0 |
