# Acknowledgements

BuddhiAI builds upon and adapts ideas from open research and engineering work. We gratefully acknowledge the following:

## MemGPT — Towards LLMs as Operating Systems

BuddhiAI's opt-in hierarchical context management (`src/app/services/memory/`) is inspired by and adapted from the **MemGPT** paper:

- **Paper:** *MemGPT: Towards LLMs as Operating Systems*
- **Authors:** Charles Packer, Sarah Wooders, Kevin Lin, Vivian Fang, Shishir G. Patil, Ion Stoica, and Joseph E. Gonzalez (UC Berkeley)
- **arXiv:** [arXiv:2310.08560v2](https://arxiv.org/html/2310.08560v2)

### Citation

```bibtex
@misc{packer2023memgpt,
  title={MemGPT: Towards LLMs as Operating Systems},
  author={Charles Packer and Sarah Wooders and Kevin Lin and Vivian Fang and Shishir G. Patil and Ion Stoica and Joseph E. Gonzalez},
  year={2023},
  eprint={2310.08560},
  archivePrefix={arXiv},
  primaryClass={cs.AI},
  url={https://arxiv.org/abs/2310.08560}
}
```

### How BuddhiAI Adapts MemGPT

- **Tiered Memory (PGlite + `pgvector`):** Implements Core Memory (`mem_core_blocks`), per-conversation Recall Memory (`mem_recall_messages`), and cross-conversation Archival Memory (`mem_archival_entries`) inside the existing in-browser PostgreSQL Web Worker (`idb://buddhi-ai-kb-db`) with hybrid RRF (vector + FTS) and automatic FTS fallback when no embedding model is loaded.
- **Context Budgeting & FIFO Eviction:** Partitions the on-device context window (20% System + Core, 15% Recursive Summary, 15% Retrieved RAG/Memory, 50% FIFO queue) with 70% warning and 85% hard-evict thresholds.
- **Adaptive Execution Loop:** Uses structured `<mem_call>` action blocks with a bounded heartbeat cap (`maxHeartbeats = 3`) for capable models, and deterministic system-managed pre-turn retrieval with heuristic post-turn fact extraction for small on-device models.
- **Observability:** Traces every MemGPT step (`memory_load`, `heartbeat`, `memory_tool`, `memory_evict`) as nested spans inside BuddhiAI's Traces panel.

## Mem0 — Building Production-Ready AI Agents with Scalable Long-Term Memory

BuddhiAI's long-term fact extraction, lifecycle reconciliation, and bi-temporal knowledge graph modes (`mem0` and `hybrid` in `src/app/services/memory/`) are inspired by and adapted from the **Mem0 / Mem0g** paper:

- **Paper:** *Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory*
- **Authors:** Prateek Chhikara, Dev Khant, Saket Aryan, Taranjeet Singh, and Deshraj Yadav
- **arXiv:** [arXiv:2504.19413v1](https://arxiv.org/html/2504.19413v1)

### Citation

```bibtex
@misc{chhikara2025mem0buildingproductionreadyaiagents,
  title={Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory},
  author={Prateek Chhikara and Dev Khant and Saket Aryan and Taranjeet Singh and Deshraj Yadav},
  year={2025},
  eprint={2504.19413},
  archivePrefix={arXiv},
  primaryClass={cs.CL},
  url={https://arxiv.org/abs/2504.19413}
}
```

### How BuddhiAI Adapts Mem0 & Mem0g

- **Bi-Temporal Relational Graph in PGlite (`Mem0g`):** Evolves `mem_archival_entries` in place with `scope`, `persona_id`, `valid_from`, `valid_to`, and `superseded_by` columns, alongside `mem_entities`, `mem_relations`, and `mem_memory_history` tables. Uses bounded 2-hop recursive CTE traversal over active edges with `pgvector` entity matching and automatic FTS/name fallback when no embedding model is loaded.
- **On-Device 2-Pass Consolidation Pipeline:** Consolidates the paper's extraction and conflict-resolution stages into two stateless (`rawMode`) JSON passes—Pass 1 extracts atomic facts and `(subject, relation, object)` triplets with 3-tier scoping (`user`, `persona`, `thread`), and Pass 2 reconciles `ADD`, `UPDATE`, `DELETE`, and `NOOP` operations against retrieved neighbors—using Chrome Prompt API `responseConstraint` when available and resilient JSON parsing/repair with safe `NOOP` fallback.
- **Batch & Preemptible Scheduling:** Runs consolidation every `N` turns (default `5`), on chat compaction, or on manual request via **Consolidate now**, optionally preferring Chrome Built-in AI to avoid LiteRT-LM KV-cache churn and immediately aborting in-flight runs when the user sends a new message.
- **Selectable Memory Modes (`Off | MemGPT | Mem0 | Hybrid`):** Lets users run pure MemGPT, pure Mem0g, or Hybrid mode (where MemGPT manages Core Memory, Recall, and context budgeting while Mem0g owns scoped Archival facts and the knowledge graph).
