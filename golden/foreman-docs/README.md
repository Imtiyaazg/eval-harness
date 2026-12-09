# Golden set: foreman-docs

Questions for the rag-bot service over the Foreman docs in `rag-bot/corpus/foreman-docs/`.

- Date: 2026-12-09
- Foreman commit the docs were copied from: `e56e99a` (`git -C ~/Documents/Imti/code/foreman rev-parse --short HEAD`)

## Cases

`cases.jsonl` has 40 cases, one JSON object per line.

| Category | Count | Notes |
| --- | --- | --- |
| `single-doc` | 20 | One file in `expectedSources` |
| `multi-doc` | 8 | Two files in `expectedSources` |
| `unanswerable` | 8 | `expectedSources: []`, `referenceAnswer: null`, `shouldAbstain: true` |
| `tricky` | 4 | Vague, ambiguous, or false-premise questions |

## Fields

| Field | Meaning |
| --- | --- |
| `id` | Stable id: `sd-`, `md-`, `un-`, or `tr-` plus a number |
| `category` | One of the four categories above |
| `question` | The question, as a user would ask it |
| `expectedSources` | Corpus file names that must be retrieved and cited |
| `referenceAnswer` | Answer written from the docs, or `null` when unanswerable |
| `shouldAbstain` | `true` when the bot should say the docs don't cover it |

## Maintenance

Reference answers are tied to the copied docs. When the corpus is refreshed, re-check every case and update the commit above.
