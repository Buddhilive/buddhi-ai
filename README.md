# BuddhiAI Web App

`buddhi-ai` is the Angular frontend for BuddhiAI. It provides a privacy-first AI chat workspace, local model management, in-browser RAG (`PGlite` + `pgvector`), source-traced citations, and prose humanization running entirely on your device.

## Local setup

### Prerequisites

- Node.js (LTS)
- `pnpm` (`12.26.0` or compatible)

### Install and start

```bash
pnpm install
pnpm dev
```

Open `http://localhost:3000/` in your browser.

### Build and test

- Production build: `pnpm run build`
- Unit tests (Vitest): `pnpm test --watch=false`

See [`package.json`](./package.json) for all available scripts.
