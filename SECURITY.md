## Security

BuddhiAI takes the security and privacy of `buddhi-ai` seriously. `buddhi-ai` runs AI inference, in-browser RAG (`PGlite` + `pgvector`), and document processing locally on your device. We treat vulnerabilities affecting client-side execution or data isolation as high priority.

If you find a security vulnerability in `buddhi-ai`, please report it to us as described below.

## Reporting Security Issues

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately using GitHub's [Private Vulnerability Reporting](https://github.com/Buddhilive/buddhi-ai/security/advisories/new) for this repository.

If you prefer to report via email, send your findings to [info@buddhilive.com](mailto:info@buddhilive.com).

You should expect to receive an initial response within 48 hours. If you do not receive a reply, please follow up via email to confirm that we received your report.

Please include as much of the following information as possible to help us triage the issue quickly:

* Type of issue (e.g., cross-site scripting, CSP bypass, local storage/IndexedDB data exposure, or dependency vulnerability)
* Full paths of source file(s) related to the issue
* Location of the affected source code (tag, branch, commit, or direct URL)
* Any special configuration or browser environment required to reproduce the issue (for example, Chrome Built-in AI flags or WebGPU/WASM settings)
* Step-by-step instructions to reproduce the issue
* Proof-of-concept or exploit code (if possible)
* Potential impact of the issue, including how an attacker might exploit it

## Preferred Languages

We prefer all communications to be in English.

## Policy

`buddhi-ai` follows the principle of Coordinated Vulnerability Disclosure. Please allow maintainers reasonable time to investigate and release a fix before disclosing the issue publicly.
