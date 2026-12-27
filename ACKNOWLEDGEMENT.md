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
