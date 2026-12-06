#!/usr/bin/env python3
"""Phase 5 — Condition A: Run FARE system on frozen test set.

Ingests the test documents (if not already), then runs each question
through the full FARE pipeline (chunking -> hybrid retrieval ->
reranking -> LLM generation -> grounding verification). Temperature=0.

Usage:
    cd backend
    python -I ../eval/run_fare_eval.py

Output:
    eval/results/fare_answers.json
"""

import json
import os
import sys
import time
from pathlib import Path

EVAL_DIR = Path(__file__).parent
REPO_ROOT = EVAL_DIR.parent
BACKEND_DIR = REPO_ROOT / "backend"
TEST_DOCS_DIR = EVAL_DIR / "test_documents"
FROZEN_SET = EVAL_DIR / "frozen_test_set.json"
RESULTS_DIR = EVAL_DIR / "results"

sys.path.insert(0, str(BACKEND_DIR))

env_path = BACKEND_DIR / ".env"
if env_path.exists():
    from dotenv import load_dotenv
    load_dotenv(env_path)


def ingest_test_documents(documents: list[dict]):
    """Ingest each test PDF into the FARE system (chunking + embedding)."""
    from pdf_extractor import extract_text_from_pdf
    from chunker import chunk_document
    from embedder import embed_texts
    from vector_store import add_chunks, get_collection, list_documents

    existing = {d["doc_id"] for d in list_documents()}
    print("Ingesting test documents into FARE...")

    for doc in documents:
        pdf_path = TEST_DOCS_DIR / doc["filename"]
        if not pdf_path.exists():
            print(f"  WARNING: {pdf_path} not found, skipping")
            continue

        doc_id = doc["doc_id"]

        if doc_id in existing:
            print(f"  {doc_id}: already ingested, skipping")
            continue

        pages = extract_text_from_pdf(str(pdf_path))
        # pdf_extractor returns list of page dicts; add source filename
        for p in pages:
            p["source"] = doc["filename"]

        print(f"  {doc_id}: extracted {len(pages)} pages")

        chunks = chunk_document(pages, doc_id=doc_id)
        print(f"  {doc_id}: created {len(chunks)} chunks")

        if chunks:
            embeddings = embed_texts([c["text"] for c in chunks])
            add_chunks(chunks, embeddings)
            print(f"  {doc_id}: stored {len(chunks)} chunks in ChromaDB")


def main():
    with open(FROZEN_SET, encoding="utf-8") as f:
        test_set = json.load(f)

    documents = test_set["documents"]
    questions = test_set["questions"]

    ingest_test_documents(documents)

    # Build BM25 index from ChromaDB so hybrid retrieval uses both dense + BM25
    from bm25_retriever import rebuild_from_chromadb
    rebuild_from_chromadb()
    print("BM25 index built from ChromaDB.")

    from retriever import retrieve_hybrid
    from llm_provider import generate_answer, get_llm_provider, get_model_name
    from grounding import compute_grounding_score
    from eval.runner import is_abstention

    provider = get_llm_provider()
    model = get_model_name()
    print(f"\nProvider: {provider}, Model: {model}")
    print(f"Running {len(questions)} questions through FARE pipeline...\n")

    answers = []
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    for i, q in enumerate(questions):
        qid = q["id"]
        question = q["question"]
        source_doc = q.get("source_doc", "")
        answerable = q.get("answerable", True)

        start = time.time()

        try:
            chunks, timings = retrieve_hybrid(question, k=5, doc_id=None,
                                              score_threshold=None)

            if not chunks:
                answer_text = "I couldn't find this in the uploaded documents."
                is_refusal = True
                grounding = {"score": 0.0, "grounded_claims": 0,
                             "total_claims": 0, "claims": []}
                result_meta = {"input_tokens": 0, "output_tokens": 0,
                               "model": "none", "provider": "none"}
            else:
                result = generate_answer(question, chunks)
                answer_text = result.get("answer", "")
                is_refusal = is_abstention(answer_text) or not chunks
                grounding = compute_grounding_score(answer_text, chunks)
                result_meta = {
                    "input_tokens": result.get("input_tokens", 0),
                    "output_tokens": result.get("output_tokens", 0),
                    "model": result.get("model", model),
                    "provider": result.get("provider", provider),
                }

        except Exception as e:
            answer_text = f"ERROR: {e}"
            is_refusal = True
            chunks = []
            grounding = {"score": 0.0, "grounded_claims": 0,
                         "total_claims": 0, "claims": []}
            result_meta = {"input_tokens": 0, "output_tokens": 0,
                           "model": model, "provider": provider}
            timings = {}

        latency_ms = int((time.time() - start) * 1000)

        answer_entry = {
            "question_id": qid,
            "answer_id": f"fare_{qid}",
            "question": question,
            "answer_text": answer_text,
            "is_refusal": is_refusal,
            "source_doc": source_doc,
            "answerable": answerable,
            "gold_answer": q.get("gold_answer", ""),
            "category": q.get("category", ""),
            "condition": "A_fare",
            "latency_ms": latency_ms,
            "tokens_used": {
                "input_tokens": result_meta.get("input_tokens", 0),
                "output_tokens": result_meta.get("output_tokens", 0),
            },
            "grounding": grounding,
            "retrieved_chunk_ids": [c.get("chunk_id", "") for c in chunks],
            "retrieved_chunks": [
                {
                    "chunk_id": c.get("chunk_id", ""),
                    "text": c.get("text", "")[:500],
                    "score": c.get("score", 0),
                    "source": c.get("source", ""),
                    "page_num": c.get("page_num"),
                }
                for c in chunks
            ],
            "retrieval_timings": timings if isinstance(timings, dict) else {},
            "model": result_meta.get("model", model),
            "provider": result_meta.get("provider", provider),
        }
        answers.append(answer_entry)

        status = "REFUSAL" if is_refusal else "ANSWERED"
        gscore = grounding.get("score", 0) if isinstance(grounding, dict) else 0
        print(f"  [{i+1}/{len(questions)}] {qid}: {status} "
              f"(grounding={gscore:.2f}, {latency_ms}ms, "
              f"{len(chunks)} chunks)")

    output_path = RESULTS_DIR / "fare_answers.json"
    meta = {
        "condition": "A_fare",
        "description": "Full FARE pipeline: hybrid retrieval + reranking + grounded generation",
        "model": model,
        "provider": provider,
        "temperature": 0,
        "retrieval_method": "hybrid",
        "k": 5,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total_questions": len(questions),
        "total_answered": sum(1 for a in answers if not a["is_refusal"]),
        "total_refusals": sum(1 for a in answers if a["is_refusal"]),
        "answers": answers,
    }

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)

    print(f"\nResults saved to {output_path}")
    print(f"Answered: {meta['total_answered']}, Refusals: {meta['total_refusals']}")


if __name__ == "__main__":
    main()
