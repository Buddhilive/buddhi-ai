# BuddhiAI Web App

[![Deploy to GitHub Pages](https://github.com/Buddhilive/buddhi-ai/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/Buddhilive/buddhi-ai/actions/workflows/deploy-pages.yml)
[![Live App](https://img.shields.io/badge/Live-ai.buddhilive.com-d97757?style=flat&logo=googlechrome&logoColor=white)](https://ai.buddhilive.com/)
[![GitHub tag](https://img.shields.io/github/v/tag/Buddhilive/buddhi-ai?label=version&sort=semver)](https://github.com/Buddhilive/buddhi-ai/tags)
[![GitHub last commit](https://img.shields.io/github/last-commit/Buddhilive/buddhi-ai)](https://github.com/Buddhilive/buddhi-ai/commits/main)
[![GitHub commit activity](https://img.shields.io/github/commit-activity/m/Buddhilive/buddhi-ai)](https://github.com/Buddhilive/buddhi-ai/graphs/commit-activity)

[![LiteRT-LM](https://img.shields.io/badge/LiteRT--LM-WebAssembly%20%26%20WebGPU-4285F4?logo=google&logoColor=white)](https://ai.google.dev/edge/litert)
[![Chrome Built-in AI](https://img.shields.io/badge/Chrome-Built--in%20AI-34A853?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/ai/built-in)
[![Angular](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)](https://angular.dev/)
[![PGlite](https://img.shields.io/badge/RAG-PGlite%20%2B%20pgvector-336791?logo=postgresql&logoColor=white)](https://pglite.dev/)

`buddhi-ai` is the Angular frontend for BuddhiAI. It provides a privacy-first AI chat workspace, local model management, in-browser RAG (`PGlite` + `pgvector`), source-traced citations, and prose humanization running entirely on your device.

## Tech Stack

| | Technology | Role |
| :---: | :--- | :--- |
| <img src="./public/assets/vendors/angular.png" alt="Angular" width="32" /> | **Angular** | Client-side web framework |
| <img src="./public/assets/vendors/chrome.png" alt="Chrome Built-in AI" width="32" /> | **Chrome Built-in AI** | On-device browser AI APIs |
| <img src="./public/assets/vendors/gemma.png" alt="Gemma" width="32" /> | **Gemma** | Local open-weights language model |
| <img src="./public/assets/vendors/litert.png" alt="LiteRT LM" width="32" /> | **LiteRT LM** | WebAssembly and WebGPU inference runtime |
| <img src="./public/assets/vendors/pglite.png" alt="PGlite" width="32" /> | **PGlite** | In-browser PostgreSQL and `pgvector` storage |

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

> See [`package.json`](./package.json) for all available scripts.

## Documentation

View related documentation and guides at [`https://www.buddhilive.com/docs/`](https://www.buddhilive.com/docs/).

## Community & License

- [Contributing Guide](./CONTRIBUTING.md)
- [Code of Conduct](./CODE_OF_CONDUCT.md)
- [Security Policy](./SECURITY.md)
- [MIT License](./LICENSE)
