#!/usr/bin/env python3
"""Phase 7 — Three-way hallucination comparison with statistical tests.

Compares faithfulness scores across conditions A (FARE), B (full-doc),
C (no-doc) using McNemar's test and computes all 8+ metrics from
config/eval_targets.json.

Phase 8 — Compute and display metrics (combined here).

Usage:
    cd backend
    python -I ../eval/run_comparison.py

Requires:
    - Phase 6 claims results in eval/results/claims_*.json
    - Phase 3-5 answer results in eval/results/

Output:
    eval/results/comparison_report.json
    eval/results/metrics_report.json
"""

import json
import math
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
TARGETS_PATH = REPO_ROOT / "config" / "eval_targets.json"

sys.path.insert(0, str(BACKEND_DIR))


# ---------------------------------------------------------------------------
# Statistical tests
# ---------------------------------------------------------------------------

def mcnemar_test(a_correct: list[bool], b_correct: list[bool]) -> dict:
    """McNemar's test for paired binary outcomes.

    Compares whether two conditions have significantly different
    error rates on the same set of questions.

    Returns chi-squared statistic, p-value, and contingency table.
    """
    assert len(a_correct) == len(b_correct), "Lists must be same length"
    n = len(a_correct)

    # Contingency table
    # b=1,c=1 (both correct) | b=1,c=0 (only A correct)
    # b=0,c=1 (only B correct) | b=0,c=0 (both wrong)
    both_correct = sum(1 for a, b in zip(a_correct, b_correct) if a and b)
    only_a = sum(1 for a, b in zip(a_correct, b_correct) if a and not b)
    only_b = sum(1 for a, b in zip(a_correct, b_correct) if not a and b)
    both_wrong = sum(1 for a, b in zip(a_correct, b_correct) if not a and not b)

    # McNemar's chi-squared (with continuity correction)
    discordant = only_a + only_b
    if discordant == 0:
        chi2 = 0.0
        p_value = 1.0
    else:
        chi2 = (abs(only_a - only_b) - 1) ** 2 / discordant
        # Approximate p-value using chi-squared distribution with df=1
        # Using survival function approximation
        p_value = _chi2_sf(chi2, df=1)

    return {
        "chi2": round(chi2, 4),
        "p_value": round(p_value, 6),
        "significant_at_005": p_value < 0.05,
        "contingency": {
            "both_correct": both_correct,
            "only_first_correct": only_a,
            "only_second_correct": only_b,
            "both_wrong": both_wrong,
        },
        "n": n,
    }


def _chi2_sf(x: float, df: int = 1) -> float:
    """Survival function (1 - CDF) for chi-squared distribution.

    Uses the regularized incomplete gamma function approximation.
    For df=1, this simplifies to 1 - erf(sqrt(x/2)).
    """
    if x <= 0:
        return 1.0
    if df == 1:
        return math.erfc(math.sqrt(x / 2))
    # General case using series expansion (good enough for df <= 10)
    k = df / 2.0
    s = math.exp(-x / 2) * sum(
        (x / 2) ** i / math.gamma(i + 1) for i in range(int(k))
    ) if k == int(k) else math.erfc(math.sqrt(x / 2))
    return max(0.0, min(1.0, s))


def wilson_ci(p: float, n: int, z: float = 1.96) -> tuple[float, float]:
    """Wilson score confidence interval for a proportion."""
    if n == 0:
        return (0.0, 0.0)
    denom = 1 + z**2 / n
    center = (p + z**2 / (2 * n)) / denom
    spread = z * math.sqrt((p * (1 - p) + z**2 / (4 * n)) / n) / denom
    return (round(max(0, center - spread), 4), round(min(1, center + spread), 4))


def token_f1(prediction: str, gold: str) -> float:
    """Token-level F1 score."""
    pred_tokens = set(prediction.lower().split())
    gold_tokens = set(gold.lower().split())
    if not pred_tokens or not gold_tokens:
        return 0.0
    common = pred_tokens & gold_tokens
    if not common:
        return 0.0
    precision = len(common) / len(pred_tokens)
    recall = len(common) / len(gold_tokens)
    return 2 * precision * recall / (precision + recall)


def exact_match(prediction: str, gold: str) -> bool:
    """Exact match after normalization."""
    def normalize(s):
        import re
        s = s.lower().strip()
        s = re.sub(r'\s+', ' ', s)
        s = re.sub(r'[^\w\s]', '', s)
        return s
    return normalize(prediction) == normalize(gold)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def load_answers(filename: str) -> list[dict] | None:
    path = RESULTS_DIR / filename
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return data.get("answers", [])


def load_claims(filename: str) -> dict | None:
    path = RESULTS_DIR / filename
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def main():
    # Load frozen test set
    with open(FROZEN_SET, encoding="utf-8") as f:
        test_set = json.load(f)
    questions = {q["id"]: q for q in test_set["questions"]}

    # Load targets
    targets = {}
    if TARGETS_PATH.exists():
        t = json.loads(TARGETS_PATH.read_text(encoding="utf-8"))
        targets = t.get("targets", {})

    # Load all three conditions
    fare_answers = load_answers("fare_answers.json")
    fulldoc_answers = load_answers("baseline_fulldoc_answers.json")
    nodoc_answers = load_answers("baseline_nodoc_answers.json")

    fare_claims = load_claims("claims_A_fare.json")
    fulldoc_claims = load_claims("claims_B_fulldoc.json")
    nodoc_claims = load_claims("claims_C_nodoc.json")

    conditions = {}
    if fare_answers:
        conditions["A_fare"] = fare_answers
    if fulldoc_answers:
        conditions["B_fulldoc"] = fulldoc_answers
    if nodoc_answers:
        conditions["C_nodoc"] = nodoc_answers

    if not conditions:
        print("ERROR: No answer files found in eval/results/")
        sys.exit(1)

    claims_data = {}
    if fare_claims:
        claims_data["A_fare"] = fare_claims
    if fulldoc_claims:
        claims_data["B_fulldoc"] = fulldoc_claims
    if nodoc_claims:
        claims_data["C_nodoc"] = nodoc_claims

    print(f"Loaded conditions: {list(conditions.keys())}")
    print(f"Loaded claims: {list(claims_data.keys())}\n")

    # -----------------------------------------------------------------------
    # Phase 7: Hallucination comparison
    # -----------------------------------------------------------------------
    print("=" * 60)
    print("PHASE 7: Hallucination Comparison")
    print("=" * 60)

    comparison = {}

    # Build faithfulness vectors per condition
    faith_vectors = {}
    for cond, cdata in claims_data.items():
        results = cdata.get("results", [])
        vector = {}
        for r in results:
            qid = r["question_id"]
            if r["faithfulness_score"] is not None:
                vector[qid] = r["faithfulness_score"] >= 0.5  # Binary: faithful or not
        faith_vectors[cond] = vector

    # Pairwise McNemar tests
    cond_names = sorted(faith_vectors.keys())
    for i in range(len(cond_names)):
        for j in range(i + 1, len(cond_names)):
            c1, c2 = cond_names[i], cond_names[j]
            common_qids = sorted(set(faith_vectors[c1].keys()) &
                                 set(faith_vectors[c2].keys()))
            if not common_qids:
                continue

            a_correct = [faith_vectors[c1][q] for q in common_qids]
            b_correct = [faith_vectors[c2][q] for q in common_qids]

            result = mcnemar_test(a_correct, b_correct)
            comparison[f"{c1}_vs_{c2}"] = {
                "test": "McNemar (continuity-corrected)",
                **result,
                "summary": (
                    f"{c1} faithful: {sum(a_correct)}/{len(a_correct)}, "
                    f"{c2} faithful: {sum(b_correct)}/{len(b_correct)}"
                ),
            }
            sig = "YES" if result["significant_at_005"] else "no"
            print(f"  {c1} vs {c2}: chi2={result['chi2']}, "
                  f"p={result['p_value']}, significant={sig}")

    # -----------------------------------------------------------------------
    # Phase 8: Compute all metrics
    # -----------------------------------------------------------------------
    print(f"\n{'=' * 60}")
    print("PHASE 8: Metrics Report")
    print("=" * 60)

    metrics_per_condition = {}

    for cond, answers in conditions.items():
        print(f"\n--- {cond} ---")
        m = {}

        # 1. Faithfulness
        cdata = claims_data.get(cond)
        if cdata:
            scores = [r["faithfulness_score"] for r in cdata.get("results", [])
                      if r["faithfulness_score"] is not None]
            if scores:
                avg_f = sum(scores) / len(scores)
                m["faithfulness"] = round(avg_f, 4)
                m["faithfulness_ci"] = wilson_ci(avg_f, len(scores))
                print(f"  faithfulness = {avg_f:.4f} (n={len(scores)})")

        # 2. Accuracy (answerable correctness via token F1 threshold)
        correct = 0
        total_with_gold = 0
        for ans in answers:
            qid = ans["question_id"]
            q = questions.get(qid, {})
            gold = q.get("gold_answer") or ans.get("gold_answer", "")
            answerable = q.get("answerable", ans.get("answerable", True))

            if not answerable:
                # Unanswerable: correct if system refused
                total_with_gold += 1
                if ans.get("is_refusal"):
                    correct += 1
            elif gold:
                total_with_gold += 1
                if not ans.get("is_refusal"):
                    f1 = token_f1(ans.get("answer_text", ""), gold)
                    if f1 >= 0.3:  # Loose match threshold
                        correct += 1

        if total_with_gold:
            acc = correct / total_with_gold
            m["accuracy"] = round(acc, 4)
            m["accuracy_ci"] = wilson_ci(acc, total_with_gold)
            m["accuracy_n"] = total_with_gold
            print(f"  accuracy = {acc:.4f} ({correct}/{total_with_gold})")

        # 3. Answer relevance (from claims if available, else heuristic)
        # Use simple heuristic: non-refusal answers to answerable questions
        answered_answerable = 0
        total_answerable = 0
        for ans in answers:
            qid = ans["question_id"]
            q = questions.get(qid, {})
            answerable = q.get("answerable", ans.get("answerable", True))
            if answerable:
                total_answerable += 1
                if not ans.get("is_refusal"):
                    answered_answerable += 1
        if total_answerable:
            ar = answered_answerable / total_answerable
            m["answer_relevance"] = round(ar, 4)
            print(f"  answer_relevance = {ar:.4f} "
                  f"({answered_answerable}/{total_answerable})")

        # 4. Refusal precision and recall
        tp = fp = fn = tn = 0
        for ans in answers:
            qid = ans["question_id"]
            q = questions.get(qid, {})
            answerable = q.get("answerable", ans.get("answerable", True))
            is_refusal = ans.get("is_refusal", False)

            if is_refusal and not answerable:
                tp += 1
            elif is_refusal and answerable:
                fp += 1
            elif not is_refusal and not answerable:
                fn += 1
            else:
                tn += 1

        total_refusals = tp + fp
        total_unanswerable = tp + fn
        m["refusal_precision"] = round(tp / total_refusals, 4) if total_refusals else None
        m["refusal_recall"] = round(tp / total_unanswerable, 4) if total_unanswerable else None
        m["refusal_confusion"] = {"tp": tp, "fp": fp, "fn": fn, "tn": tn}
        print(f"  refusal_precision = {m['refusal_precision']}")
        print(f"  refusal_recall = {m['refusal_recall']}")

        # 5. Token F1 and Exact Match
        f1_scores = []
        em_scores = []
        for ans in answers:
            qid = ans["question_id"]
            q = questions.get(qid, {})
            gold = q.get("gold_answer") or ans.get("gold_answer", "")
            if not gold:
                continue
            pred = ans.get("answer_text", "")
            if ans.get("is_refusal"):
                pred = ""
            f1_scores.append(token_f1(pred, gold))
            em_scores.append(1.0 if exact_match(pred, gold) else 0.0)

        if f1_scores:
            avg_f1 = sum(f1_scores) / len(f1_scores)
            avg_em = sum(em_scores) / len(em_scores)
            m["token_f1"] = round(avg_f1, 4)
            m["exact_match"] = round(avg_em, 4)
            print(f"  token_f1 = {avg_f1:.4f} (n={len(f1_scores)})")
            print(f"  exact_match = {avg_em:.4f}")

        # 6. Latency
        latencies = [a.get("latency_ms", 0) for a in answers if a.get("latency_ms")]
        if latencies:
            m["avg_latency_ms"] = round(sum(latencies) / len(latencies), 1)
            m["p95_latency_ms"] = round(sorted(latencies)[int(len(latencies) * 0.95)], 1)
            print(f"  avg_latency = {m['avg_latency_ms']}ms, "
                  f"p95 = {m['p95_latency_ms']}ms")

        # 7. Hallucination rate (1 - faithfulness)
        if "faithfulness" in m:
            m["hallucination_rate"] = round(1 - m["faithfulness"], 4)
            print(f"  hallucination_rate = {m['hallucination_rate']}")

        metrics_per_condition[cond] = m

    # -----------------------------------------------------------------------
    # Compare metrics against targets
    # -----------------------------------------------------------------------
    print(f"\n{'=' * 60}")
    print("TARGET COMPARISON (from config/eval_targets.json)")
    print("=" * 60)

    target_results = {}
    fare_metrics = metrics_per_condition.get("A_fare", {})

    for metric_name, target_info in targets.items():
        threshold = target_info.get("threshold")
        if threshold is None:
            continue
        actual = fare_metrics.get(metric_name)
        if actual is None:
            status = "NOT_MEASURED"
        elif actual >= threshold:
            status = "PASS"
        else:
            status = "FAIL"

        target_results[metric_name] = {
            "target": threshold,
            "actual": actual,
            "status": status,
        }
        print(f"  {metric_name}: target={threshold}, actual={actual}, "
              f"status={status}")

    # -----------------------------------------------------------------------
    # Save reports
    # -----------------------------------------------------------------------
    comparison_report = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "phase_7_mcnemar_tests": comparison,
        "faithfulness_per_condition": {
            cond: {
                "avg": m.get("faithfulness"),
                "hallucination_rate": m.get("hallucination_rate"),
            }
            for cond, m in metrics_per_condition.items()
        },
    }

    comparison_path = RESULTS_DIR / "comparison_report.json"
    with open(comparison_path, "w", encoding="utf-8") as f:
        json.dump(comparison_report, f, indent=2)
    print(f"\nComparison report saved to {comparison_path}")

    metrics_report = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "metrics_per_condition": metrics_per_condition,
        "target_comparison": target_results,
        "targets_source": str(TARGETS_PATH),
    }

    metrics_path = RESULTS_DIR / "metrics_report.json"
    with open(metrics_path, "w", encoding="utf-8") as f:
        json.dump(metrics_report, f, indent=2)
    print(f"Metrics report saved to {metrics_path}")


if __name__ == "__main__":
    main()
