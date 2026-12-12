# BuddhiAI Contributor's Guide

Below is our guidance for reporting issues, proposing new features, and submitting contributions via Pull Requests (PRs) to `buddhi-ai`.

## Open Development Workflow

Development for `buddhi-ai` happens in the open on GitHub. Maintainers and contributors conduct issues, feature proposals, and PR reviews publicly so the community has full visibility into design decisions, tradeoffs, and quality standards.

Maintainers triage new issues and PRs regularly using labels to categorize and track work. If you open an issue or PR, please keep an eye on your GitHub notifications so you can respond to follow-up questions or review feedback.

---

## Reporting Security Issues

**Please do not report security vulnerabilities through public GitHub issues.** Instead, report them privately following the instructions in [`SECURITY.md`](./SECURITY.md).

## Before you start, file an issue

Please follow this rule to avoid duplicate effort and keep everyone's time well spent:

> If you have a question, find a bug, or want a new feature, search or file an issue **BEFORE** starting work.

### Search existing issues first

Before filing a new issue, search existing open and closed issues. Someone else may have already reported the problem or started working on a fix.

### File a new issue

* Found a bug or unexpected behavior? File a bug report.
* Got an idea for a new feature or improvement? File a feature request.
* Unsure how something works or want to discuss an approach? Open an issue or discussion.
* Found an existing issue that matches yours? React with 👍 and add any new reproduction details or context.

### Complete the issue details

Provide as much relevant detail as possible when opening an issue:

* Environment details: Node.js version, `pnpm` version, OS, and browser version
* AI backend details (when relevant): Chrome Built-in AI or LiteRT-LM (WebGPU / WebAssembly)
* Clear, step-by-step reproduction instructions
* Exact error messages or console logs (prefer copied text over screenshots)
* **If you intend to implement the fix or feature yourself, say so** in the issue so maintainers can coordinate with you

### DO NOT post "+1" comments

> Do not post "+1", "me too", or similar comments on issues.

Use GitHub emoji reactions (such as 👍) on the original issue description instead. This keeps discussion threads focused and actionable.

---

## Contributing fixes / features

### Discuss larger changes first

Small bug fixes and straightforward tasks can move straight to implementation once a maintainer approves the issue.

Discuss larger features or architectural changes in an issue before writing code. This includes changes to local AI inference, `PGlite` + `pgvector` storage, or UI design tokens. Agreeing on the approach early leads to simpler code and faster reviews.

### Help Wanted

Maintainers label issues ready for community contribution with `help wanted` or `good first issue` in the [issue tracker](https://github.com/Buddhilive/buddhi-ai/issues).

---

## Development

### Getting Started

Before contributing, please read and follow our [Code of Conduct](./CODE_OF_CONDUCT.md).

### Fork, Clone, Branch, and Create your PR

1. Fork the [repository](https://github.com/Buddhilive/buddhi-ai) to your GitHub account.
2. Clone your fork locally:

   ```bash
   git clone https://github.com/Buddhilive/buddhi-ai.git
   cd buddhi-ai
   ```

3. Create a feature branch for your bug fix or feature:

   ```bash
   git checkout -b feature-branch
   ```

4. Install dependencies and start the local dev server (see [`README.md`](./README.md) for prerequisites):

   ```bash
   pnpm install
   pnpm dev
   ```

5. Make your changes, verify builds and tests, and commit them:

   ```bash
   git add .
   git commit -m "Description of your changes"
   ```

6. Push your branch to your fork and open a [Draft Pull Request](https://github.blog/2019-02-14-introducing-draft-pull-requests/) (or a regular PR if ready).

### Testing and Validation

Before marking a PR ready for review, verify your changes locally:

* Production build passes: `pnpm run build`
* Unit tests pass (Vitest): `pnpm test --watch=false`
* Code formatting matches `.prettierrc`
* UI changes follow [`DESIGN.md`](./DESIGN.md) and accessibility decisions in [`A11Y-DECISIONS.md`](./A11Y-DECISIONS.md)
* Changes preserve `buddhi-ai`'s 100% client-side, privacy-first behavior (no unexpected server calls or telemetry)

### Code Review

When your changes are ready for feedback, mark your Draft PR as **Ready for Review**. Maintainers will review the PR for correctness, test coverage, accessibility, and adherence to project conventions.

### Merge

Once a maintainer approves your PR and all validation steps pass, the maintainer merges it into `main`.

---

## Thank you

Thank you for helping improve `buddhi-ai`!
