# Verticals

Verticals splits a tokenized stock into the businesses inside it, so you can buy only the part you believe in. This repository holds the Verticals web app at [verticals.trade](https://verticals.trade), which runs on Solana devnet.

## Layout

| Path              | What it holds                                                                   |
| ----------------- | ------------------------------------------------------------------------------- |
| `apps/web`        | The Next.js web app: the landing page, the trading app and the Season 0 signup. |
| `apps/docs`       | The Mintlify documentation site.                                                |
| `packages/ui`     | Shared shadcn/ui components and styles.                                         |
| `packages/brand`  | Logos, backgrounds and the exported brand kit.                                  |
| `packages/config` | Shared TypeScript configuration.                                                |
| `CONTEXT.md`      | The glossary the app and its copy share.                                        |

The workspace uses pnpm and Turborepo.

## Development

```bash
pnpm install
pnpm dev:web      # the web app on http://localhost:3001
pnpm dev:docs     # the docs on http://localhost:3002
pnpm check-types  # type checks across the workspace
```

The web app reads its settings from environment variables declared in `apps/web/.env.schema`. It depends on the Verticals API client from a separate repository, so `pnpm install` needs read access to it.
