# Eval results 2026-11-17

Model: sonnet. Tasks: pricing-page, settings-page, invoice-list, salon-booking. Arms: A, B, C. Runs per task and arm: 1. Max turns: 40.

## By arm

| Arm | Runs | Builds | Typechecks | Hidden test pass | pass@k | First-try pass | Check violations | Visual checks yes | Turns | Tokens | USD | Wall time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 4 | 100% | 100% | 100% | 100% | 100% | n/a | 63% | 5.5 | 233k | $0.19 | 29s |
| B | 4 | 100% | 100% | 100% | 100% | 100% | 2.5 | 94% | 9.5 | 305k | $0.20 | 35s |
| C | 4 | 100% | 100% | 100% | 100% | 100% | 0.8 | 88% | 9.8 | 412k | $0.21 | 50s |

Rates count every run, failed runs included. Check violations, visual checks, turns, tokens, USD and wall time are averages per run; the By task table adds the lowest and highest run. A run passes when it built, typechecked and passed the hidden test. pass@k means at least one of the k runs of a task passed (k is the runs per task and arm); in the By arm table it is the share of tasks where that holds. First-try pass means the app built, typechecked and passed the hidden test after one agent session that ended on its own. Visual checks yes is the share of the yes/no checks in evals/rubric.md the judge answered yes; the judge's own cost is not counted.

## By task

| Task | Arm | Result per run | Hidden test pass | pass@k | Visual checks yes, mean (min–max) | Check violations, mean (min–max) | USD, mean (min–max) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pricing-page | A | run 1: pass | 100% | yes | 68% | n/a | $0.19 |
| pricing-page | B | run 1: pass | 100% | yes | 95% | 3 | $0.15 |
| pricing-page | C | run 1: pass | 100% | yes | 95% | 1 | $0.16 |
| settings-page | A | run 1: pass | 100% | yes | 63% | n/a | $0.20 |
| settings-page | B | run 1: pass | 100% | yes | 95% | 3 | $0.23 |
| settings-page | C | run 1: pass | 100% | yes | 84% | 2 | $0.20 |
| invoice-list | A | run 1: pass | 100% | yes | 53% | n/a | $0.18 |
| invoice-list | B | run 1: pass | 100% | yes | 89% | 2 | $0.21 |
| invoice-list | C | run 1: pass | 100% | yes | 89% | 0 | $0.25 |
| salon-booking | A | run 1: pass | 100% | yes | 68% | n/a | $0.19 |
| salon-booking | B | run 1: pass | 100% | yes | 95% | 2 | $0.20 |
| salon-booking | C | run 1: pass | 100% | yes | 84% | 0 | $0.24 |

## C vs B vs A

| Metric | B vs A | C vs B | C vs A |
| --- | --- | --- | --- |
| Hidden test pass | 0 pts | 0 pts | 0 pts |
| First-try pass | 0 pts | 0 pts | 0 pts |
| Visual checks yes | +31 pts | −6 pts | +25 pts |
| Check violations | n/a | −1.8 | n/a |
| Turns | +4 | +0.3 | +4.3 |
| Tokens | +72k | +107k | +179k |
| USD | +$0.01 | +$0.01 | +$0.02 |
| Wall time | +6s | +15s | +21s |

A positive number means the first arm of the pair scored higher. For USD, turns, tokens and wall time lower is better.

## Blind pairwise wins

| Pair | Judged | First arm wins | Second arm wins | Ties | First arm win rate |
| --- | --- | --- | --- | --- | --- |
| C vs B | 4 | 0 | 4 | 0 | 0% |
| B vs A | 4 | 4 | 0 | 0 | 100% |
| C vs A | 4 | 4 | 0 | 0 | 100% |

A judge saw one screenshot from each of two arms for the same task and run, labelled X and Y in random order with no arm named, and picked one or called a tie. The win rate is the first arm's wins over all judged pairs.

## Signet tool use

| Arm | Runs | Runs with a tool log | Runs with no Signet call | cli:add | cli:check | get_component | get_export | list_components |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 4 | 4 | 4 | 0/4 runs, 0 calls | 0/4 runs, 0 calls | 0/4 runs, 0 calls | 0/4 runs, 0 calls | 0/4 runs, 0 calls |
| B | 4 | 4 | 1 | 0/4 runs, 0 calls | 0/4 runs, 0 calls | 3/4 runs, 4 calls | 1/4 runs, 1 calls | 2/4 runs, 2 calls |
| C | 4 | 4 | 0 | 1/4 runs, 2 calls | 4/4 runs, 6 calls | 0/4 runs, 0 calls | 0/4 runs, 0 calls | 0/4 runs, 0 calls |

No arm C run went without a Signet call.

Counts come from the tool calls in the agent's JSON output: Signet MCP tools by name, and `cli:check`, `cli:add` and `cli:describe` from Bash commands.

## Spot-check

Look at these runs yourself, about one in ten. Screenshots are 390 and 1440 wide, light and dark. Steps are in scripts/qa/REVIEW.md and evals/rubric.md.

- pricing-page C run 1: [390 light](runs/pricing-page__C__1/shots/pricing__390__light.png) / [390 dark](runs/pricing-page__C__1/shots/pricing__390__dark.png) / [1440 light](runs/pricing-page__C__1/shots/pricing__1440__light.png) / [1440 dark](runs/pricing-page__C__1/shots/pricing__1440__dark.png) Sheet: [contact sheet](runs/pricing-page__C__1/sheet.png).
- settings-page B run 1: [390 light](runs/settings-page__B__1/shots/home__390__light.png) / [390 dark](runs/settings-page__B__1/shots/home__390__dark.png) / [1440 light](runs/settings-page__B__1/shots/home__1440__light.png) / [1440 dark](runs/settings-page__B__1/shots/home__1440__dark.png) Sheet: [contact sheet](runs/settings-page__B__1/sheet.png).
