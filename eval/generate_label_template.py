#!/usr/bin/env python3
"""Phase 9 — Generate human labeling template CSV.

Creates a CSV that a human labeler fills in to judge whether each
answer is correct, faithful, and relevant. Two labelers fill the
same template independently for Cohen's kappa.

Usage:
    cd backend
    python -I ../eval/generate_label_template.py

Output:
    eval/results/human_labels_template.csv
"""

import csv
import json
import sys
from pathlib import Path

EVAL_DIR = Path(__file__).parent
RESULTS_DIR = EVAL_DIR / "results"
FROZEN_SET = EVAL_DIR / "frozen_test_set.json"


def main():
    with open(FROZEN_SET, encoding="utf-8") as f:
        test_set = json.load(f)
    questions = {q["id"]: q for q in test_set["questions"]}

    # Collect all answers from all conditions
    rows = []
    for filename, condition in [
        ("fare_answers.json", "A_fare"),
        ("baseline_fulldoc_answers.json", "B_fulldoc"),
        ("baseline_nodoc_answers.json", "C_nodoc"),
    ]:
        path = RESULTS_DIR / filename
        if not path.exists():
            print(f"WARNING: {path} not found, skipping")
            continue

        data = json.loads(path.read_text(encoding="utf-8"))
        for ans in data.get("answers", []):
            qid = ans["question_id"]
            q = questions.get(qid, {})
            rows.append({
                "condition": condition,
                "question_id": qid,
                "question": ans.get("question", q.get("question", "")),
                "gold_answer": q.get("gold_answer", ""),
                "answerable": q.get("answerable", True),
                "system_answer": ans.get("answer_text", "")[:500],
                "is_refusal": ans.get("is_refusal", False),
                "correct": "",       # Human fills: yes/no
                "faithful": "",      # Human fills: yes/no
                "answer_relevant": "",  # Human fills: yes/no
                "labeler": "",       # Human fills: name/initials
                "notes": "",         # Human fills: optional
            })

    output_path = RESULTS_DIR / "human_labels_template.csv"
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    with open(output_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=[
            "condition", "question_id", "question", "gold_answer",
            "answerable", "system_answer", "is_refusal",
            "correct", "faithful", "answer_relevant", "labeler", "notes",
        ])
        writer.writeheader()
        writer.writerows(rows)

    print(f"Template saved to {output_path}")
    print(f"Total rows: {len(rows)}")
    print(f"\nInstructions:")
    print(f"  1. Each labeler makes a copy of this CSV")
    print(f"  2. Fill 'correct' (yes/no), 'faithful' (yes/no), 'answer_relevant' (yes/no)")
    print(f"  3. Put your name/initials in 'labeler'")
    print(f"  4. Two labelers should fill independently for Cohen's kappa")
    print(f"  5. Merge both into eval/results/human_labels_merged.csv")
    print(f"  6. Run: cd backend && python -I ../eval/run_human_agreement.py")


if __name__ == "__main__":
    main()
