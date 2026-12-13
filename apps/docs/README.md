# Documentation

This directory contains the [Mintlify](https://www.mintlify.com/docs) documentation site for verticals-app.

## Local development

Use an LTS release of Node.js, such as Node.js 22 or 24. The Mintlify CLI does not support Node.js 25.

From the repository root:

```bash
pnpm install
pnpm run dev:docs
```

Open [http://localhost:3002](http://localhost:3002). The Mintlify CLI is installed as a workspace dependency.

`react` and `react-dom` are pinned to match the React version bundled by the Mintlify CLI.

## Writing documentation

- Edit `index.mdx` and `quickstart.mdx`, or add new `.mdx` pages with a `title` and `description` in their frontmatter.
- Add page paths to `navigation` in `docs.json`, relative to this directory and without the `.mdx` extension.
- Use root-relative links without file extensions, such as `/quickstart`.
- Configure the site name, theme, and colors in `docs.json`.

## Validation

From the repository root:

```bash
pnpm --filter docs build
pnpm --filter docs check-links
```

The build command runs `mint validate`. The repository's `pnpm run build` also validates the docs through Turborepo.

## Deployment

Connect this repository and the `main` branch in Mintlify's Git settings. Enable **docs.json is in a subdirectory** and set the path to `/apps/docs`, without a trailing slash. See [Mintlify's monorepo setup](https://www.mintlify.com/docs/deploy/monorepo).
