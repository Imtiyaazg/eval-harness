# eval-harness

A CLI for evaluating LLM-backed systems against a versioned golden set. The first planned target is the rag-bot HTTP
service. Evaluation capabilities are not implemented yet.

Use Node 24 and pnpm, then run:

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm test
```

`pnpm build` compiles the CLI to `dist/cli.js`.
