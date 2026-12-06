#!/usr/bin/env python3
"""Phase 10 — Paper-ready results package.

Collects all evaluation outputs and produces a single consolidated
report suitable for an academic paper appendix.

Usage:
    cd backend
    python -I ../eval/run_export.py

Output:
    eval/results/paper_results.json
    eval/results/paper_results.md (Markdown summary)
"""

import json
import time
from pathlib import Path

EVAL_DIR = Path(__file__).parent
RESULTS_DIR = EVAL_DIR / "results"
REPO_ROOT = EVAL_DIR.parent
TARGETS_PATH = REPO_ROOT / "config" / "eval_targets.json"
FROZEN_SET = EVAL_DIR / "frozen_test_set.json"


def load_json(filename: str) -> dict | None:
    path = RESULTS_DIR / filename
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return None


def main():
    # Collect all results
    metrics = load_json("metrics_report.json")
    comparison = load_json("comparison_report.json")
    claims_summary = load_json("claims_summary.json")
    agreement = load_json("human_agreement_report.json")
    targets = {}
    if TARGETS_PATH.exists():
        t = json.loads(TARGETS_PATH.read_text(encoding="utf-8"))
        targets = t.get("targets", {})

    test_set = json.loads(FROZEN_SET.read_text(encoding="utf-8"))

    # Build paper-ready package
    package = {
        "title": "FARE Evaluation Results",
        "subtitle": "Faithful Abstaining RAG Evaluator — Three-Way Comparison",
        "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "test_set": {
            "frozen_on": test_set.get("created_on"),
            "n_questions": len(test_set.get("questions", [])),
            "n_documents": len(test_set.get("documents", [])),
            "categories": {},
        },
        "conditions": {
            "A_fare": "Full FARE pipeline (hybrid retrieval + reranking + grounded generation)",
            "B_fulldoc": "Full document text sent to LLM with question (no retrieval)",
            "C_nodoc": "Question only sent to LLM (no document context)",
        },
        "metrics": metrics.get("metrics_per_condition", {}) if metrics else {},
        "targets": metrics.get("target_comparison", {}) if metrics else {},
        "statistical_tests": comparison.get("phase_7_mcnemar_tests", {}) if comparison else {},
        "faithfulness_summary": claims_summary if claims_summary else [],
        "human_agreement": agreement if agreement else {},
    }

    # Count categories
    for q in test_set.get("questions", []):
        cat = q.get("category", "unknown")
        package["test_set"]["categories"][cat] = \
            package["test_set"]["categories"].get(cat, 0) + 1

    # Save JSON
    json_path = RESULTS_DIR / "paper_results.json"
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(package, f, indent=2, ensure_ascii=False)

    # Generate Markdown summary
    md_lines = [
        "# FARE Evaluation Results",
        "",
        f"**Generated:** {package['generated']}",
        "",
        "## Test Set",
        "",
        f"- **Questions:** {package['test_set']['n_questions']}",
        f"- **Documents:** {package['test_set']['n_documents']}",
        f"- **Frozen on:** {package['test_set']['frozen_on']}",
        f"- **Categories:** {json.dumps(package['test_set']['categories'])}",
        "",
        "## Conditions",
        "",
        "| Condition | Description |",
        "|-----------|-------------|",
    ]
    for cond, desc in package["conditions"].items():
        md_lines.append(f"| {cond} | {desc} |")

    md_lines.extend(["", "## Metrics Comparison", ""])

    # Build metrics table
    all_metrics = set()
    for cond_metrics in package["metrics"].values():
        all_metrics.update(cond_metrics.keys())

    # Filter to core metrics only
    core_metrics = [
        "accuracy", "faithfulness", "hallucination_rate",
        "answer_relevance", "token_f1", "exact_match",
        "refusal_precision", "refusal_recall",
        "avg_latency_ms",
    ]
    display_metrics = [m for m in core_metrics if m in all_metrics]

    if display_metrics and package["metrics"]:
        conds = sorted(package["metrics"].keys())
        header = "| Metric | " + " | ".join(conds) + " | Target |"
        sep = "|--------|" + "|--------|" * len(conds) + "--------|"
        md_lines.append(header)
        md_lines.append(sep)

        for m in display_metrics:
            target_info = package["targets"].get(m, {})
            target_val = target_info.get("target", "-")
            row = f"| {m} |"
            for cond in conds:
                val = package["metrics"].get(cond, {}).get(m)
                if val is not None:
                    if isinstance(val, float):
                        row += f" {val:.4f} |"
                    else:
                        row += f" {val} |"
                else:
                    row += " - |"
            if target_val != "-":
                status = target_info.get("status", "")
                row += f" {target_val} ({status}) |"
            else:
                row += " - |"
            md_lines.append(row)

    # Statistical tests
    md_lines.extend(["", "## Statistical Tests (McNemar's)", ""])
    if package["statistical_tests"]:
        md_lines.append("| Comparison | chi2 | p-value | Significant (p<0.05) |")
        md_lines.append("|------------|------|---------|---------------------|")
        for name, result in package["statistical_tests"].items():
            sig = "Yes" if result.get("significant_at_005") else "No"
            md_lines.append(
                f"| {name} | {result.get('chi2', '-')} | "
                f"{result.get('p_value', '-')} | {sig} |"
            )
    else:
        md_lines.append("*No statistical test results available.*")

    # Faithfulness summary
    md_lines.extend(["", "## Faithfulness (Claim-Level)", ""])
    if package["faithfulness_summary"]:
        md_lines.append("| Condition | Avg Faithfulness | Supported/Total Claims |")
        md_lines.append("|-----------|-----------------|----------------------|")
        for s in package["faithfulness_summary"]:
            md_lines.append(
                f"| {s['condition']} | {s.get('avg_faithfulness', '-')} | "
                f"{s.get('supported_claims', 0)}/{s.get('total_claims', 0)} |"
            )

    # Human agreement
    md_lines.extend(["", "## Human Agreement (Phase 9)", ""])
    if package["human_agreement"] and package["human_agreement"].get("inter_rater_reliability"):
        irr = package["human_agreement"]["inter_rater_reliability"]
        md_lines.append("| Metric | Cohen's Kappa | Agreement Rate | n |")
        md_lines.append("|--------|---------------|----------------|---|")
        for metric, data in irr.items():
            md_lines.append(
                f"| {metric} | {data.get('kappa', '-')} | "
                f"{data.get('agreement_rate', '-')} | {data.get('n', '-')} |"
            )
    else:
        md_lines.append("*Human labeling not yet completed.*")

    # Target pass/fail summary
    md_lines.extend(["", "## Target Pass/Fail Summary", ""])
    if package["targets"]:
        passed = sum(1 for t in package["targets"].values() if t.get("status") == "PASS")
        failed = sum(1 for t in package["targets"].values() if t.get("status") == "FAIL")
        total = len(package["targets"])
        md_lines.append(f"**{passed}/{total} targets passed, {failed} failed**")
    else:
        md_lines.append("*No target comparison available.*")

    md_lines.append("")

    md_path = RESULTS_DIR / "paper_results.md"
    md_path.write_text("\n".join(md_lines), encoding="utf-8")

    print(f"Paper-ready JSON: {json_path}")
    print(f"Paper-ready Markdown: {md_path}")
    print(f"\nPackage contains:")
    print(f"  - {len(package.get('metrics', {}))} conditions with metrics")
    print(f"  - {len(package.get('statistical_tests', {}))} statistical tests")
    print(f"  - {len(package.get('faithfulness_summary', []))} faithfulness summaries")
    print(f"  - {len(package.get('targets', {}))} target comparisons")


if __name__ == "__main__":
    main()
