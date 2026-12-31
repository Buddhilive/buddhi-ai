# BuddhiAI Web App

[![CI/CD](https://github.com/Buddhilive/buddhi-ai/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/Buddhilive/buddhi-ai/actions/workflows/deploy-pages.yml)
[![Live App](https://img.shields.io/badge/Live-ai.buddhilive.com-d97757?style=flat&logo=googlechrome&logoColor=white)](https://ai.buddhilive.com/)
[![GitHub tag](https://img.shields.io/github/v/tag/Buddhilive/buddhi-ai?label=version&sort=semver)](https://github.com/Buddhilive/buddhi-ai/tags)
[![GitHub last commit](https://img.shields.io/github/last-commit/Buddhilive/buddhi-ai)](https://github.com/Buddhilive/buddhi-ai/commits/main)
[![GitHub commit activity](https://img.shields.io/github/commit-activity/m/Buddhilive/buddhi-ai)](https://github.com/Buddhilive/buddhi-ai/graphs/commit-activity)

[![LiteRT-LM](https://img.shields.io/badge/LiteRT--LM-WebAssembly%20%26%20WebGPU-4285F4?logo=google&logoColor=white)](https://ai.google.dev/edge/litert)
[![Chrome Built-in AI](https://img.shields.io/badge/Chrome-Built--in%20AI-34A853?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/ai/built-in)
[![Angular](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)](https://angular.dev/)
[![PGlite](https://img.shields.io/badge/RAG-PGlite%20%2B%20pgvector-336791?logo=postgresql&logoColor=white)](https://pglite.dev/)

`buddhi-ai` is the Angular frontend for BuddhiAI. It provides a privacy-first AI chat workspace, **LitLLM-inspired literature review (`Research` mode)** backed by OpenAlex, local model management, in-browser Hybrid RAG (`PGlite` + `pgvector`), tiered long-term memory (`MemGPT` / `Mem0`), source-traced citations, and prose humanization running entirely on your device.

## Key Features

- **LitLLM Literature Review (`Research` mode):** Toggle any new conversation between **Chat** and **Research** to run a 4-stage in-browser pipeline — query extraction, multi-query OpenAlex retrieval (with optional year range & arXiv-only filters), hybrid `EmbeddingGemma` + LLM re-ranking, and plan-based synthesis — in **Auto** or **Guided** (editable outline & paper-selection checkpoint) mode with **Copy BibTeX** and **Export Markdown**.
- **OpenAlex Research Search:** Built-in academic search with optional API key configuration in Settings, `search_openalex` tool calling, abstract reconstruction, and disambiguated author-year citation keys.
- **In-Browser Hybrid RAG:** Structure-aware document ingestion (`edgeparse-wasm`) stored in `PGlite` + `pgvector` with source-traced inline citations.
- **Long-Term Memory (`MemGPT` / `Mem0`):** Selectable memory modes (`Off | MemGPT | Mem0 | Hybrid`) providing tiered Core/Recall/Archival memory and a bi-temporal knowledge graph inside the local database.
- **On-Device AI Engines:** Runs locally via Chrome Built-in AI (`Gemini Nano`) and `@litert-lm/core` (WebAssembly & WebGPU), with optional local Hugging Face mirror support.
- **NanoDiffuser Local Image Generation:** Generates private 512×512 text-to-image outputs with `utkucoban/NanoDiffuser` on WebGPU, with synchronized ONNX model management and a persistent browser-local Gallery.
- **Observability & Portability:** Full execution trace panel for chat, memory, RAG, and research pipeline spans, plus local Backup & Restore.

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

- [Acknowledgements](./ACKNOWLEDGEMENTS.md)
- [Changelog](./CHANGELOG.md)
- [Contributing Guide](./CONTRIBUTING.md)
- [Code of Conduct](./CODE_OF_CONDUCT.md)
- [Security Policy](./SECURITY.md)
- [MIT License](./LICENSE)
