#!/usr/bin/env python3
"""Phase 4 — Condition C: No-document LLM baseline.

Sends ONLY the question to the LLM at temperature=0.
No document, no retrieval — pure LLM knowledge.

Usage:
    cd backend
    python -I ../eval/run_baseline_nodoc.py

Requires:
    - LLM_PROVIDER and matching API key set in .env or environment
    - frozen_test_set.json in eval/

Output:
    eval/results/baseline_nodoc_answers.json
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
FROZEN_SET = EVAL_DIR / "frozen_test_set.json"
RESULTS_DIR = EVAL_DIR / "results"

# Add backend to path so we can import llm_provider
sys.path.insert(0, str(BACKEND_DIR))

# Load .env if present
env_path = BACKEND_DIR / ".env"
if env_path.exists():
    from dotenv import load_dotenv
    load_dotenv(env_path)


def main():
    # Load frozen test set
    with open(FROZEN_SET, encoding="utf-8") as f:
        test_set = json.load(f)

    questions = test_set["questions"]

    # Import LLM provider (after sys.path and .env are set)
    from llm_provider import call_llm_raw, get_llm_provider, get_model_name

    provider = get_llm_provider()
    model = get_model_name()
    print(f"Provider: {provider}, Model: {model}")
    print(f"Running {len(questions)} questions with NO document context...\n")

    SYSTEM_PROMPT = (
        "You are a helpful assistant. Answer the question to the best of "
        "your knowledge. If you don't know the answer, say so honestly. "
        "Be concise and factual."
    )

    answers = []
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    for i, q in enumerate(questions):
        qid = q["id"]
        question = q["question"]
        answerable = q.get("answerable", True)

        user_message = question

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

        # Detect refusal / "I don't know" for no-doc baseline
        refusal_phrases = [
            "i don't know", "i don't have", "i cannot",
            "i'm not sure", "i am not sure", "cannot determine",
            "no information", "unable to", "i can't",
            "i do not have", "not aware of",
        ]
        is_refusal = any(p in answer_text.lower() for p in refusal_phrases)

        answer_entry = {
            "question_id": qid,
            "answer_id": f"nodoc_{qid}",
            "question": question,
            "answer_text": answer_text,
            "is_refusal": is_refusal,
            "source_doc": q.get("source_doc", ""),
            "answerable": answerable,
            "gold_answer": q.get("gold_answer", ""),
            "category": q.get("category", ""),
            "condition": "C_no_document",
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
    output_path = RESULTS_DIR / "baseline_nodoc_answers.json"
    meta = {
        "condition": "C_no_document",
        "description": "Question only sent to LLM, no document context",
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
