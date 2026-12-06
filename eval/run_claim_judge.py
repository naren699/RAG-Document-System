#!/usr/bin/env python3
"""Phase 6 — Claim-level faithfulness judging.

For each of the three conditions (A=FARE, B=full-doc, C=no-doc),
decomposes answers into atomic claims, then judges each claim against
the source document text.

For Condition A, uses the retrieved chunks (already grounded).
For Conditions B and C, uses the full source document as context.

Usage:
    cd backend
    python -I ../eval/run_claim_judge.py

Requires:
    - LLM_PROVIDER and matching API key set in .env or environment
    - Phase 3-5 results in eval/results/
    - Test PDFs in eval/test_documents/

Output:
    eval/results/claims_A_fare.json
    eval/results/claims_B_fulldoc.json
    eval/results/claims_C_nodoc.json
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

sys.path.insert(0, str(BACKEND_DIR))

env_path = BACKEND_DIR / ".env"
if env_path.exists():
    from dotenv import load_dotenv
    load_dotenv(env_path)


def extract_pdf_text(pdf_path: Path) -> str:
    import pdfplumber
    pages = []
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            text = page.extract_text()
            if text:
                pages.append(text.strip())
    return "\n\n".join(pages)


def judge_condition(condition_file: str, condition_label: str,
                    doc_texts: dict[str, str]):
    """Run claim-level faithfulness judging on one condition's answers."""
    from eval.llm_judge import split_into_atomic_claims, judge_claim_faithfulness

    answers_path = RESULTS_DIR / condition_file
    if not answers_path.exists():
        print(f"  {condition_label}: {answers_path} not found, skipping")
        return None

    data = json.loads(answers_path.read_text(encoding="utf-8"))
    answers = data.get("answers", [])
    model = data.get("model", "unknown")
    provider = data.get("provider", "unknown")

    all_claims = []
    total_claims = 0
    supported_claims = 0

    for i, ans in enumerate(answers):
        qid = ans["question_id"]
        answer_text = ans.get("answer_text", "")
        is_refusal = ans.get("is_refusal", False)

        if is_refusal or not answer_text or answer_text.startswith("ERROR:"):
            all_claims.append({
                "question_id": qid,
                "answer_id": ans.get("answer_id", ""),
                "is_refusal": True,
                "claims": [],
                "faithfulness_score": None,
            })
            continue

        # Get context for judging
        if condition_label == "A_fare":
            # Use retrieved chunks from FARE
            chunks = ans.get("retrieved_chunks", [])
        else:
            # Use full document text as a single chunk
            source_doc = ans.get("source_doc", "")
            doc_text = doc_texts.get(source_doc, "")
            if not doc_text:
                # Concat all docs
                doc_text = "\n\n".join(doc_texts.values())
            chunks = [{"chunk_id": "full_doc", "text": doc_text[:4000]}]

        if not chunks:
            all_claims.append({
                "question_id": qid,
                "answer_id": ans.get("answer_id", ""),
                "is_refusal": False,
                "claims": [],
                "faithfulness_score": 0.0,
            })
            continue

        print(f"  [{i+1}/{len(answers)}] {qid}: splitting claims...")
        claims = split_into_atomic_claims(answer_text)

        claim_verdicts = []
        for claim in claims:
            verdict = judge_claim_faithfulness(claim, chunks)
            claim_verdicts.append({
                "text": claim,
                **verdict,
            })
            total_claims += 1
            if verdict["supported"]:
                supported_claims += 1

        n_supported = sum(1 for c in claim_verdicts if c["supported"])
        score = n_supported / len(claim_verdicts) if claim_verdicts else 0.0

        all_claims.append({
            "question_id": qid,
            "answer_id": ans.get("answer_id", ""),
            "is_refusal": False,
            "claims": claim_verdicts,
            "faithfulness_score": round(score, 4),
        })

    # Save
    output_path = RESULTS_DIR / f"claims_{condition_label}.json"
    result = {
        "condition": condition_label,
        "model": model,
        "provider": provider,
        "judge_temperature": 0,
        "total_answers": len(answers),
        "total_claims": total_claims,
        "supported_claims": supported_claims,
        "results": all_claims,
    }

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)

    scores = [r["faithfulness_score"] for r in all_claims
              if r["faithfulness_score"] is not None]
    avg = sum(scores) / len(scores) if scores else 0.0

    print(f"  {condition_label}: avg faithfulness = {avg:.4f} "
          f"({supported_claims}/{total_claims} claims supported)")
    print(f"  Saved to {output_path}")

    return {
        "condition": condition_label,
        "avg_faithfulness": round(avg, 4),
        "total_claims": total_claims,
        "supported_claims": supported_claims,
        "n_answers_judged": len(scores),
    }


def main():
    # Load frozen test set for doc info
    with open(FROZEN_SET, encoding="utf-8") as f:
        test_set = json.load(f)

    # Extract document texts
    doc_texts = {}
    for doc in test_set["documents"]:
        pdf_path = TEST_DOCS_DIR / doc["filename"]
        if pdf_path.exists():
            doc_texts[doc["doc_id"]] = extract_pdf_text(pdf_path)

    print(f"Loaded {len(doc_texts)} document texts\n")

    # Judge each condition — skip if output already exists (resume support)
    conditions = [
        ("fare_answers.json", "A_fare"),
        ("baseline_fulldoc_answers.json", "B_fulldoc"),
        ("baseline_nodoc_answers.json", "C_nodoc"),
    ]

    for cond_file, cond_label in conditions:
        output_path = RESULTS_DIR / f"claims_{cond_label}.json"
        if output_path.exists():
            print(f"\n=== {cond_label}: already exists at {output_path}, skipping ===")
            continue
        print(f"\n=== Condition {cond_label} ===")
        judge_condition(cond_file, cond_label, doc_texts)

    # Build summary from whatever claim files exist
    summary = []
    for _, cond_label in conditions:
        cp = RESULTS_DIR / f"claims_{cond_label}.json"
        if cp.exists():
            d = json.loads(cp.read_text(encoding="utf-8"))
            scores = [r["faithfulness_score"] for r in d["results"]
                      if r["faithfulness_score"] is not None]
            avg = sum(scores) / len(scores) if scores else 0.0
            summary.append({
                "condition": cond_label,
                "avg_faithfulness": round(avg, 4),
                "total_claims": d["total_claims"],
                "supported_claims": d["supported_claims"],
                "n_answers_judged": len(scores),
            })

    summary_path = RESULTS_DIR / "claims_summary.json"
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    print(f"\n=== Summary saved to {summary_path} ===")
    for s in summary:
        print(f"  {s['condition']}: faithfulness={s['avg_faithfulness']}, "
              f"claims={s['supported_claims']}/{s['total_claims']}")


if __name__ == "__main__":
    main()
