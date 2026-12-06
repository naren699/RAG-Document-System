#!/usr/bin/env python3
"""Phase 9 — Compute human labeling agreement and judge reliability.

Reads the merged human labels CSV and computes:
- Inter-rater reliability (Cohen's kappa) between two labelers
- Judge-vs-human agreement rates
- Disagreement analysis

Usage:
    cd backend
    python -I ../eval/run_human_agreement.py

Requires:
    - eval/results/human_labels_merged.csv (two labelers' judgments)
    - Phase 6 claims results for judge comparison

Output:
    eval/results/human_agreement_report.json
"""

import csv
import json
import sys
from pathlib import Path

EVAL_DIR = Path(__file__).parent
REPO_ROOT = EVAL_DIR.parent
BACKEND_DIR = REPO_ROOT / "backend"
RESULTS_DIR = EVAL_DIR / "results"

sys.path.insert(0, str(BACKEND_DIR))


def cohens_kappa(labels_a: list[bool], labels_b: list[bool]) -> float:
    """Cohen's kappa for two binary label lists."""
    if len(labels_a) != len(labels_b) or not labels_a:
        return 0.0
    n = len(labels_a)
    agree = sum(1 for a, b in zip(labels_a, labels_b) if a == b)
    p_observed = agree / n
    a_pos = sum(labels_a)
    b_pos = sum(labels_b)
    p_expected = ((a_pos * b_pos) + ((n - a_pos) * (n - b_pos))) / (n * n)
    if p_expected == 1.0:
        return 1.0 if p_observed == 1.0 else 0.0
    return round((p_observed - p_expected) / (1 - p_expected), 4)


def main():
    # Optional custom path via CLI arg (useful for dry-run testing)
    if len(sys.argv) > 1:
        labels_path = Path(sys.argv[1])
    else:
        labels_path = RESULTS_DIR / "human_labels_merged.csv"

    if not labels_path.exists():
        print(f"ERROR: {labels_path} not found")
        print("Fill in the template first, then merge both labelers' CSVs.")
        print("Usage: python -I ../eval/run_human_agreement.py [path/to/labels.csv]")
        sys.exit(1)

    print(f"Reading labels from: {labels_path}\n")

    # Parse labels grouped by (condition, question_id, labeler)
    rows = []
    with open(labels_path, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            rows.append(row)

    # Group by labeler
    labelers = sorted(set(r.get("labeler", "").strip() for r in rows if r.get("labeler", "").strip()))
    if len(labelers) < 2:
        print(f"WARNING: Found {len(labelers)} labeler(s): {labelers}")
        print("Need at least 2 labelers for Cohen's kappa.")

    print(f"Labelers found: {labelers}")
    print(f"Total rows: {len(rows)}\n")

    # Build per-labeler lookup: {(condition, qid): {correct, faithful, relevant}}
    labeler_data = {}
    for row in rows:
        labeler = row.get("labeler", "").strip()
        if not labeler:
            continue
        condition = row.get("condition", "")
        qid = row.get("question_id", "")
        key = (condition, qid)
        if labeler not in labeler_data:
            labeler_data[labeler] = {}
        labeler_data[labeler][key] = {
            "correct": row.get("correct", "").strip().lower() == "yes",
            "faithful": row.get("faithful", "").strip().lower() == "yes",
            "answer_relevant": row.get("answer_relevant", "").strip().lower() == "yes",
        }

    # Inter-rater agreement
    inter_rater = {}
    if len(labelers) >= 2:
        l1, l2 = labelers[0], labelers[1]
        common_keys = sorted(
            set(labeler_data.get(l1, {}).keys()) &
            set(labeler_data.get(l2, {}).keys())
        )

        for metric in ["correct", "faithful", "answer_relevant"]:
            l1_vals = [labeler_data[l1][k][metric] for k in common_keys]
            l2_vals = [labeler_data[l2][k][metric] for k in common_keys]

            if l1_vals:
                kappa = cohens_kappa(l1_vals, l2_vals)
                agree = sum(1 for a, b in zip(l1_vals, l2_vals) if a == b)
                inter_rater[metric] = {
                    "kappa": kappa,
                    "agreement_rate": round(agree / len(l1_vals), 4),
                    "n": len(l1_vals),
                    "labelers": [l1, l2],
                }
                print(f"  {metric}: kappa={kappa}, "
                      f"agreement={agree}/{len(l1_vals)} "
                      f"({agree/len(l1_vals)*100:.1f}%)")

    # Judge vs human comparison (using first labeler as reference)
    judge_vs_human = {}
    if labelers:
        ref_labeler = labelers[0]
        ref_data = labeler_data.get(ref_labeler, {})

        # Load judge faithfulness claims
        for cond_label, claims_file in [
            ("A_fare", "claims_A_fare.json"),
            ("B_fulldoc", "claims_B_fulldoc.json"),
            ("C_nodoc", "claims_C_nodoc.json"),
        ]:
            claims_path = RESULTS_DIR / claims_file
            if not claims_path.exists():
                continue

            claims_data = json.loads(claims_path.read_text(encoding="utf-8"))
            judge_faithful = {}
            for r in claims_data.get("results", []):
                if r.get("faithfulness_score") is not None:
                    judge_faithful[r["question_id"]] = r["faithfulness_score"] >= 0.5

            # Compare
            matched = 0
            total = 0
            disagreements = []
            for qid, j_val in judge_faithful.items():
                key = (cond_label, qid)
                h_data = ref_data.get(key)
                if h_data is None:
                    continue
                h_val = h_data["faithful"]
                total += 1
                if j_val == h_val:
                    matched += 1
                else:
                    disagreements.append({
                        "question_id": qid,
                        "judge_faithful": j_val,
                        "human_faithful": h_val,
                    })

            if total:
                agreement = matched / total
                judge_vs_human[cond_label] = {
                    "agreement_rate": round(agreement, 4),
                    "n": total,
                    "disagreements": disagreements,
                }
                print(f"\n  Judge vs human ({cond_label}): "
                      f"agreement={matched}/{total} ({agreement*100:.1f}%)")

    # Save report
    report = {
        "labelers": labelers,
        "total_rows": len(rows),
        "inter_rater_reliability": inter_rater,
        "judge_vs_human": judge_vs_human,
    }

    output_path = RESULTS_DIR / "human_agreement_report.json"
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"\nReport saved to {output_path}")


if __name__ == "__main__":
    main()
