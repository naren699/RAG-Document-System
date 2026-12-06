#!/usr/bin/env python3
"""Phase 3 — Condition B: Full-document LLM baseline.

Sends the ENTIRE document text + question to the LLM at temperature=0.
No retrieval, no chunking, no reranking — just raw LLM + full context.

Usage:
    cd backend
    python -I ../eval/run_baseline_fulldoc.py

Requires:
    - LLM_PROVIDER and matching API key set in .env or environment
    - Test PDFs in eval/test_documents/
    - frozen_test_set.json in eval/

Output:
    eval/results/baseline_fulldoc_answers.json
"""

import json
import os
import sys
import time
from pathlib import Path

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
EVAL_DIR = Path(__file__).parent
REPO_ROOT = EVAL_DIR.parent
BACKEND_DIR = REPO_ROOT / "backend"
TEST_DOCS_DIR = EVAL_DIR / "test_documents"
FROZEN_SET = EVAL_DIR / "frozen_test_set.json"
RESULTS_DIR = EVAL_DIR / "results"

# Add backend to path so we can import llm_provider
sys.path.insert(0, str(BACKEND_DIR))

# Load .env if present
env_path = BACKEND_DIR / ".env"
if env_path.exists():
    from dotenv import load_dotenv
    load_dotenv(env_path)


def extract_pdf_text(pdf_path: Path) -> str:
    """Extract full text from a PDF using pdfplumber."""
    import pdfplumber
    pages = []
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            text = page.extract_text()
            if text:
                pages.append(text.strip())
    return "\n\n".join(pages)


def main():
    # Load frozen test set
    with open(FROZEN_SET, encoding="utf-8") as f:
        test_set = json.load(f)

    documents = test_set["documents"]
    questions = test_set["questions"]

    # Pre-extract all document texts
    doc_texts = {}
    for doc in documents:
        pdf_path = TEST_DOCS_DIR / doc["filename"]
        if not pdf_path.exists():
            print(f"WARNING: {pdf_path} not found, skipping")
            continue
        text = extract_pdf_text(pdf_path)
        doc_texts[doc["doc_id"]] = text
        print(f"Extracted {len(text)} chars from {doc['filename']}")

    # Import LLM provider (after sys.path and .env are set)
    from llm_provider import call_llm_raw, get_llm_provider, get_model_name

    provider = get_llm_provider()
    model = get_model_name()
    print(f"\nProvider: {provider}, Model: {model}")
    print(f"Running {len(questions)} questions against full documents...\n")

    SYSTEM_PROMPT = (
        "You are a document Q&A assistant. "
        "Answer the question using ONLY the document text provided below. "
        "If the answer is not in the document, respond ONLY with: "
        '"I couldn\'t find this in the uploaded documents." '
        "Be concise and factual. Do not guess or speculate."
    )

    answers = []
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    for i, q in enumerate(questions):
        qid = q["id"]
        question = q["question"]
        source_doc = q.get("source_doc", "")
        answerable = q.get("answerable", True)

        # For answerable questions, provide the source document
        # For unanswerable/out_of_scope, provide all documents
        if source_doc and source_doc in doc_texts:
            full_text = doc_texts[source_doc]
        else:
            # Concatenate all docs for cross-doc or out-of-scope questions
            full_text = "\n\n---\n\n".join(
                f"[Document: {did}]\n{text}" for did, text in doc_texts.items()
            )

        user_message = (
            f"DOCUMENT TEXT:\n{full_text}\n\n"
            f"QUESTION: {question}"
        )

        start = time.time()
        try:
            result = call_llm_raw(
                system_prompt=SYSTEM_PROMPT,
                user_message=user_message,
                temperature=0,
                max_tokens=1024,
            )
            answer_text = result["text"]
            input_tokens = result.get("input_tokens", 0)
            output_tokens = result.get("output_tokens", 0)
        except Exception as e:
            answer_text = f"ERROR: {e}"
            input_tokens = 0
            output_tokens = 0

        latency_ms = int((time.time() - start) * 1000)

        # Detect refusal
        refusal_phrases = [
            "i couldn't find", "not in the", "i don't have",
            "cannot find", "no information", "not mentioned",
            "i don't know", "cannot answer", "not found",
            "does not contain", "is not discussed",
        ]
        is_refusal = any(p in answer_text.lower() for p in refusal_phrases)

        answer_entry = {
            "question_id": qid,
            "answer_id": f"fulldoc_{qid}",
            "question": question,
            "answer_text": answer_text,
            "is_refusal": is_refusal,
            "source_doc": source_doc,
            "answerable": answerable,
            "gold_answer": q.get("gold_answer", ""),
            "category": q.get("category", ""),
            "condition": "B_full_document",
            "latency_ms": latency_ms,
            "tokens_used": {
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
            },
            "model": model,
            "provider": provider,
        }
        answers.append(answer_entry)

        status = "REFUSAL" if is_refusal else "ANSWERED"
        print(f"  [{i+1}/{len(questions)}] {qid}: {status} ({latency_ms}ms)")

    # Save results
    output_path = RESULTS_DIR / "baseline_fulldoc_answers.json"
    meta = {
        "condition": "B_full_document",
        "description": "Full document text sent to LLM with question, no retrieval",
        "model": model,
        "provider": provider,
        "temperature": 0,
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
