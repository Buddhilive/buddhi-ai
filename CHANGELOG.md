# Changelog

All notable changes to `buddhi-ai` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.2.0] - 2026-12-31

### Added

- **NanoDiffuser local text-to-image generation:** Added the `utkucoban/NanoDiffuser` SDXS-512 ONNX model to a dedicated ONNX model catalog, WebGPU compatibility checks, model download/cache management, and a worker-based 1-step generation engine.
- **Images and Gallery workspaces:** Added `/app/images` for private 512×512 text-to-image generation and `/app/gallery` for persistent browser-local generated-image history, reuse, download, and deletion.
- **ONNX Model Manager:** Added an ONNX tab to Model Manager with synchronized NanoDiffuser download, progress, error, availability, and delete states shared with the Images workspace.

### Changed

- Added Images and Gallery links to the primary sidebar and synchronized model state across Model Manager and Images.

### Fixed

- Fixed NanoDiffuser WebGPU execution-provider initialization.
- Fixed Angular route configuration errors introduced during workspace routing changes.
- Fixed Software Factory workflow loops, blocked-task reload/resume behavior, TDD flow, preview, and agent task failures.

## [3.1.0] - 2026-12-28

### Added

- **MemGPT hierarchical memory** (`src/app/services/memory/`): Opt-in tiered memory with Core, Recall, and Archival tables in PGlite + `pgvector` (hybrid RRF with FTS fallback), context budgeting & FIFO eviction, adaptive `<mem_call>` execution loop, and Trace panel spans (`memory_load`, `heartbeat`, `memory_tool`, `memory_evict`).
- **Mem0 / Mem0g long-term memory**: Bi-temporal relational knowledge graph (`mem_entities`, `mem_relations`, `mem_memory_history`), 2-pass `rawMode` consolidation pipeline (`ADD`, `UPDATE`, `DELETE`, `NOOP`), preemptible batch scheduling, and selectable memory modes (`Off | MemGPT | Mem0 | Hybrid`).
- **OpenAlex Research Search**: Academic paper search service (`OpenAlexSearchService`) with optional API key configuration and key testing in Settings, `search_openalex` chat tool integration, publication year range and arXiv-only filters, abstract reconstruction, and disambiguated author-year citation keys.
- **LitLLM Literature Review (`Research` mode)**: In-chat **Chat | Research** mode toggle (with locked OpenAlex, Reasoning, and KB toggles when active), 4-stage in-browser LitLLM pipeline (keyword extraction, multi-query OpenAlex retrieval + optional KB, hybrid `EmbeddingGemma` + LLM re-ranking, and plan-based synthesis), **Auto | Guided** execution with interactive paper-selection & editable-outline checkpoint card, `rawMode` grounded review generation without persona preamble, context-aware follow-up turns, Trace spans (`research_keywords`, `research_rerank`, `research_plan`), and one-click **Copy BibTeX** / **Export Markdown** actions.
- PGlite `chats` schema migration for `mode` and `research_state`, plus Research thread indicators in the sidebar and Chat History page.

### Changed

- Renamed the primary sidebar **New Chat** button to **New** (and updated the History page CTA to match).
- Hidden Agent Lab UI entry points (sidebar link, Settings compute card) and redirected `/app/lab*` routes to `/app/chat` while keeping the underlying implementation dormant as a stub for future use.
- Updated `ACKNOWLEDGEMENTS.md` with the LitLLM paper and adaptation notes.

## [3.0.2] - 2026-12-13

### Added

- Local Hugging Face mirror setting for model downloads.
- GitHub Sponsors links in the workspace header and homepage, plus `.github/FUNDING.yml`.

### Changed

- Replaced homepage footer navigation links with a `Powered by BuddhiAI` notice and dynamic year.

### Fixed

- Knowledge Base document deletion and UTF-8 ingestion error handling.

## [3.0.1] - 2026-12-12

### Fixed

- Production WebAssembly loading error.

## [3.0.0] - 2026-12-12

### Added

- Complete Angular v22 frontend architecture with `angular.lk` UI components, `@lucide/angular` icons, and a theme mode toggle.
- On-device AI engines for Chrome Built-in AI (with Gemma 4 support) and `@litert-lm/core` (WebAssembly & WebGPU), alongside WebLLM model management.
- Browser Hardware Profiler Engine and Model Usage Analytics UI.
- Multi-modal AI Chat UI (including audio input), chat trace, Chat Compaction Service, and Buddhi Agent Persona Architecture.
- Structure-aware Hybrid RAG powered by `@electric-sql/pglite`, `@electric-sql/pglite-pgvector`, `edgeparse-wasm`, and the EmbeddingGemma Multi-Modal Service.
- Backup and Restore feature (`/backup` page, `BackupService`, and validation utilities) to export and restore PGlite data, knowledge base, settings, and theme preferences.
- Progressive Web App (PWA) support via `@angular/service-worker`, `ngsw-config.json`, `manifest.webmanifest`, app icons/splash assets, and `PwaUpdateService`.
- Build-time version synchronization (`scripts/sync-version.mjs` via `prebuild`) and GitHub Pages deployment workflow.
- Project governance and documentation files (`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `LICENSE`), SEO configuration, and updated homepage and `README.md`.

### Changed

- Replaced the Next.js / React codebase with the Angular v22 application.
- Migrated chat history and vector storage to in-browser `PGlite` with `pgvector`.

### Fixed

- Thinking mode behavior, Chrome Built-in AI audio parsing, inline citation and RAG snippet formatting, and user popup menu active state.

## [2.1.0] - 2026-10-05

### Added

- OPFS Recursive AI Architecture integration.
- Chat Modes, Single-Paper Grounding, and Research Gap Analysis Chat mode.
- Gemma Text Humanizer Studio.

## [2.0.0] - 2026-09-28

### Added

- `@litert-lm/core` inference runtime integration.
- New embeddings and chunking pipelines.
- Inline citations in the Chat UI for RAG responses.
- Recursive Language Models (RLM) and Automatic Chat Compression.
- Tabular document list with pagination and search in the Library view.

### Changed

- Upgraded framework stack to Next.js `16.3.4` and React `19.2.8`.
- Refactored platform architecture away from MediaPipe, Cytoscape, and MiniSearch.
- Refactored library navigation and updated v2 documentation and website content.

## [1.3.0] - 2026-08-16

### Added

- Open Knowledge Format (OKF) support using `gray-matter` and `minisearch`.
- Knowledge Graph visualization powered by `cytoscape`.

## [1.2.0] - 2026-07-06

### Added

- Prompt Template Selector.

### Changed

- Modularized the Chat Interface and updated the home page, `README.md`, and metadata.

### Fixed

- `ModelSelector` system prompt handling.

## [1.1.0] - 2026-04-15

### Added

- Browser-based `ChatTransport` layer and LiteRT / MediaPipe migration.
- Thinking mode, Naive RAG system, `MessageActions`, and memory system.

### Changed

- Rebuilt the Next.js project from scratch with refreshed UI components and base layout.
- Migrated Model Manager, Chat Manager, Document Manager, and Chat History.

### Removed

- Temporarily removed media attachments for Gemma 4 compatibility.

## [1.0.0] - 2026-03-27

### Added

- Model Manager and new knowledge store.

### Changed

- Updated chat history and documentation.

### Fixed

- Embeddings pipeline and RAG template issues.

## [0.4.1] - 2025-12-12

### Fixed

- Turbopack build issue.

### Security

- Patched React2Shell security vulnerability.

## [0.4.0] - 2025-12-05

### Added

- Text embeddings worker/provider and LlamaIndex provider with MediaPipe embeddings and PGlite vector store.
- Document Management System and RAG for document-based chat.

## [0.3.0] - 2025-11-24

### Added

- Multimodal image prompting with Gemma 3n E2B.
- Privacy Policy and Terms pages.

### Changed

- Migrated local inference from WebLLM to MediaPipe Web Worker and Zustand store.

## [0.1.0] - 2025-11-16

### Added

- Vercel AI Elements and WebLLM integration (`useWebLLMStore`) with loading state, progress tracking, and retry handling.
- IndexedDB chat history persistence, chat manager, delete, and prompt regeneration.

### Changed

- Updated branding, icons, and web app manifest.

### Removed

- Legacy Buddhi AI language model references.

## [0.1.0-beta.1] - 2025-11-06

### Added

- Dashboard page, sidebar navigation, dynamic breadcrumbs, theme provider, and enhanced homepage.
- Chrome Built-in AI Summarizer and Writer pages with language detection, translation, settings dialogs, and API availability/installation checks.
- Web Search integration, branding, manifest, SEO (`robots`/`sitemap`), and Google Analytics.

### Removed

- Initial embeddings experiment.

## [0.1.0-alpha.2] - 2025-10-25

### Added

- Vercel AI SDK custom provider for Chrome Built-in AI.
- Library page and file uploader UI.
- Initial chunking, vectorizing, and sentence splitter utilities.

## [0.1.0-alpha.1] - 2025-10-19

### Added

- Initial Next.js application layout and chat UI.
- Chrome Built-in Prompt API integration and Origin Trials token.
- Intent classification, web search function, tool calling, and React Markdown rendering.

[3.0.0]: https://github.com/Buddhilive/buddhi-ai/compare/2.1.0...3.0.0
[2.1.0]: https://github.com/Buddhilive/buddhi-ai/compare/2.0.0...2.1.0
[2.0.0]: https://github.com/Buddhilive/buddhi-ai/compare/1.3.0...2.0.0
[1.3.0]: https://github.com/Buddhilive/buddhi-ai/compare/1.2.0...1.3.0
[1.2.0]: https://github.com/Buddhilive/buddhi-ai/compare/1.1.0...1.2.0
[1.1.0]: https://github.com/Buddhilive/buddhi-ai/compare/1.0.0...1.1.0
[1.0.0]: https://github.com/Buddhilive/buddhi-ai/compare/0.1.0...1.0.0
[0.1.0]: https://github.com/Buddhilive/buddhi-ai/compare/0.1.0-beta.1...0.1.0
[0.1.0-beta.1]: https://github.com/Buddhilive/buddhi-ai/compare/0.1.0-alpha.2...0.1.0-beta.1
[0.1.0-alpha.2]: https://github.com/Buddhilive/buddhi-ai/compare/0.1.0-alpha.1...0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/Buddhilive/buddhi-ai/releases/tag/0.1.0-alpha.1
