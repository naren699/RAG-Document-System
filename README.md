# FARE Document Q&A

FARE (Faithful Abstaining RAG Evaluator) is a RAG-based document question answering system. Upload PDF documents and ask natural language questions — the system retrieves relevant passages using hybrid search, reranks them with a cross-encoder, and generates cited answers via an LLM.

Key features: hybrid retrieval (dense + BM25 with RRF fusion), cross-encoder reranking, heading-aware chunking, page classification (text vs visual), optional ColPali visual page embeddings, SSE streaming answers with inline citations, grounding score verification, conversation history, and thumbs up/down feedback. Supports Gemini, Claude, and OpenRouter as LLM backends.

## Team

- **NARENDHIRAN P**
- **LAKSHMIDHAR N**
- **DAKSHINA MOORTHY N D**

## Architecture

```
Ingestion:
  Upload PDF --> Classify Pages --> Extract Text --> Chunk (heading-aware, default 300 tokens; .env.example ships 500)
            --> Embed (all-MiniLM-L6-v2, 384-dim) --> ChromaDB (cosine)
            --> BM25 Index

Query:
  Query --> Embed --> Dense Search (ChromaDB) + BM25 Keyword Search
        --> RRF Merge (k=60) --> Cross-Encoder Rerank (ms-marco-MiniLM-L-6-v2, sigmoid-normalized scores)
        --> Score Threshold Filter --> Format Context --> LLM (streaming) --> Grounding Check --> SSE Response

Optional Visual Path (ColPali):
  Visual Pages --> Render as Image --> ColPali Embed --> Visual Collection
  Query --> ColPali Query Embed --> Visual Search --> Merge with Text Results
```

## Tech Stack

| Layer | Tool |
|---|---|
| Frontend | React 19 + Vite 8 + Tailwind CSS 4 |
| Backend | FastAPI + Uvicorn |
| Vector DB | ChromaDB (cosine metric) |
| Embeddings | sentence-transformers (all-MiniLM-L6-v2, 384-dim) |
| Reranker | cross-encoder/ms-marco-MiniLM-L-6-v2 |
| Keyword Search | BM25 (rank-bm25, BM25Okapi) |
| Visual Pages | ColPali v1.2 (optional, GPU recommended) |
| LLM | Gemini / Claude / OpenRouter (configurable) |
| Tokenizer | tiktoken (cl100k_base) |
| PDF Extraction | pdfplumber |

## Quick Start

Prerequisites: Python 3.12+, Node 18+

```bash
# Backend
cd backend
python -m venv venv
source venv/bin/activate    # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env        # Edit with your API keys
uvicorn app:app --reload --host 0.0.0.0 --port 8000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 in your browser.

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `LLM_PROVIDER` | `gemini` | LLM backend: `gemini`, `claude`, or `openrouter` |
| `GEMINI_API_KEY` | | Google Gemini API key |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Gemini model ID |
| `ANTHROPIC_API_KEY` | | Anthropic API key (for Claude provider) |
| `CLAUDE_MODEL` | `claude-sonnet-4-20250514` | Claude model ID |
| `OPENROUTER_API_KEY` | | OpenRouter API key |
| `OPENROUTER_MODEL` | `google/gemini-3.8-flash` | OpenRouter model ID |
| `COLPALI_ENABLED` | `false` | Enable ColPali visual page embeddings (requires GPU) |
| `COLPALI_MODEL` | `vidore/colpali-v1.2` | ColPali model identifier |
| `CHROMA_DB_PATH` | `./chroma_db` | ChromaDB persistent storage path |
| `SCORE_THRESHOLD` | `None` (no filtering) | Minimum sigmoid-normalized reranker score (0–1) to keep a chunk. `.env.example` ships `-2.0`. |
| `CHUNK_SIZE` | `300` | Token count per chunk. `.env.example` ships `500`. |
| `CHUNK_OVERLAP` | `50` | Token overlap between consecutive chunks |
| `EMBEDDING_MODEL` | `all-MiniLM-L6-v2` | Sentence-transformer model for text embeddings |

## API Reference

### Core Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check |
| POST | `/api/ingest` | Upload and process a PDF (multipart form) |
| GET | `/api/documents` | List all ingested documents |
| DELETE | `/api/documents/{doc_id}` | Delete a specific document |
| POST | `/api/documents/{doc_id}/rechunk` | Re-chunk a document with new settings |
| GET | `/api/documents/{doc_id}/chunks` | List chunks for a document |
| POST | `/api/query` | Query documents (non-streaming) |
| POST | `/api/query/stream` | Query documents (SSE streaming) |
| POST | `/api/retrieve` | Retrieve chunks without LLM generation |
| POST | `/api/feedback` | Submit thumbs up/down feedback |
| DELETE | `/api/clear` | Delete all documents and reset |
| GET | `/api/stats` | ChromaDB collection statistics |
| GET | `/api/debug` | Debug info (provider, model, config) |
| GET | `/api/debug/retrieve` | Debug retrieval pipeline |

### Evaluation Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/eval/quick` | Run quick evaluation with built-in test cases |
| POST | `/api/eval/run` | Run a full evaluation |
| GET | `/api/eval/runs` | List all evaluation runs |
| GET | `/api/eval/runs/{run_id}` | Get details of a specific run |
| GET | `/api/eval/runs/{run_id}/faithfulness` | Faithfulness scores for a run |
| GET | `/api/eval/runs/{run_id}/claims` | Claim-level breakdown for a run |
| GET | `/api/eval/runs/{run_id}/relevance` | Answer relevance scores |
| GET | `/api/eval/runs/{run_id}/retrieval` | Retrieval quality metrics |
| GET | `/api/eval/runs/{run_id}/accuracy` | Accuracy scores |
| GET | `/api/eval/runs/{run_id}/refusal` | Refusal precision/recall |
| GET | `/api/eval/runs/{run_id}/em-f1` | Exact match and token F1 |
| GET | `/api/eval/runs/{run_id}/agreement` | Inter-annotator agreement |
| GET | `/api/eval/runs/{run_id}/metrics` | All metrics summary |
| GET | `/api/eval/runs/{run_id}/export/csv` | Export run results as CSV |
| GET | `/api/eval/runs/{run_id}/export/json` | Export run results as JSON |
| GET | `/api/eval/runs/{run_id}/report` | Generate evaluation report |
| POST | `/api/eval/dataset/validate` | Validate evaluation dataset format |
| POST | `/api/eval/consistency` | Check consistency across runs |

## Running Tests

```bash
cd backend
python -m pytest tests/ -v
```

## Evaluation

```bash
cd backend

# Run all evaluation scripts
python -I eval_all.py

# Generate metrics dashboard
python -I eval_dashboard.py

# Evaluate page classifier accuracy
python -I eval_classifier.py

# Manual labeling of test results
python -I eval_manual_labels.py

# Visual retrieval evaluation (requires COLPALI_ENABLED=true)
python -I eval_visual.py
```

Results are written to `docs/`.

## Project Structure

```
backend/
  app.py                  # FastAPI application, all endpoints
  llm_provider.py         # LLM routing (Gemini/Claude/OpenRouter), streaming
  retriever.py            # Hybrid retrieval (dense + BM25 + RRF + rerank)
  reranker.py             # Cross-encoder reranking with sigmoid normalization
  vector_store.py         # ChromaDB text + visual collections
  bm25_retriever.py       # BM25 keyword search (BM25Okapi)
  embedder.py             # Sentence-transformer embeddings
  chunker.py              # Heading-aware token chunking (tiktoken cl100k_base)
  pdf_extractor.py        # PDF text extraction via pdfplumber
  page_classifier.py      # Text vs visual page classification
  colpali_processor.py    # ColPali visual page embeddings
  grounding.py            # Answer grounding/faithfulness check (claim decomposition, 30% token overlap threshold)
  eval_all.py             # Master evaluation runner
  eval_dashboard.py       # Metrics report generator
  eval_classifier.py      # Page classifier accuracy evaluation
  tests/                  # pytest test suite

frontend/
  src/
    App.jsx               # Main application component
    components/
      UploadSection.jsx   # PDF upload with drag-and-drop
      DocumentList.jsx    # Document management, re-chunking
      QuerySection.jsx    # Search input with elapsed timer
      ResultsSection.jsx  # Answer display, sources, score breakdown
      SettingsPanel.jsx   # Retrieval settings (K, method, threshold)
      ChunkModal.jsx      # Expanded chunk viewer
      HighlightedText.jsx # Query keyword highlighting

config/
  eval_targets.json       # Pre-registered evaluation targets

docs/
  test-queries.csv        # 50 test queries across categories
```

## Limitations and Known Issues

- **Temperature not enforced in main generation path.** The `query_with_gemini`, `query_with_claude`, and `query_with_openrouter` functions in `llm_provider.py` do not explicitly set `temperature=0`. The `call_llm_raw()` utility defaults to temperature 0, but the main streaming generation functions do not use it. Evaluation runs must enforce temperature=0 separately.
- **Grounding score is heuristic.** `grounding.py` uses token-overlap (≥30% of claim tokens appearing in cited chunks) rather than semantic entailment. This is fast but can miss paraphrased support and can falsely ground claims that share vocabulary without sharing meaning.
- **ColPali dimension not guaranteed.** The README previously claimed 128-dim ColPali embeddings. The actual dimension depends on the ColPali model version and is not hardcoded.
- **No authentication.** The API has no auth layer. It is intended for local/academic use.
- **Single-user concurrency.** ChromaDB and the BM25 index are not designed for concurrent multi-user writes.
- **Frontend versions unverified.** React 19, Vite 8, and Tailwind CSS 4 versions are stated but not verified in this audit (frontend source not in scope).

## Privacy and Data Flow

- Uploaded PDFs are processed locally. Text is extracted, chunked, and embedded on the backend server.
- Chunks are stored in a local ChromaDB instance (default `./chroma_db`).
- When a query is answered, the retrieved chunks are sent to the configured LLM provider (Gemini, Claude, or OpenRouter) as context. **Document content leaves the server when sent to the LLM API.**
- No telemetry or analytics are collected by FARE itself.
- API keys are read from environment variables and must not be committed to version control. `.env` is in `.gitignore`.

## Reproducibility

- All evaluation targets are pre-registered in `config/eval_targets.json` with the date they were set.
- Evaluation runs must use `temperature=0` for all generation and judge calls.
- Thresholds, prompts, and settings must not be tuned on the test set.
- The frozen test set, once created, must not be modified after seeing results.
- Every reported number must trace to an output file from an actual run.

## License

Private — academic project.
