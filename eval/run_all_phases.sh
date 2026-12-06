#!/usr/bin/env bash
# Master evaluation runner — Phases 3 through 8
#
# Usage:
#   cd RAG-Document-System
#   bash eval/run_all_phases.sh
#
# Prerequisites:
#   - .env configured in backend/ with LLM_PROVIDER and API key
#   - Python dependencies installed (pdfplumber, chromadb, etc.)
#   - Test PDFs in eval/test_documents/
#   - frozen_test_set.json in eval/

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$REPO_ROOT/backend"

echo "============================================"
echo "FARE Evaluation Pipeline"
echo "Date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "============================================"

cd "$BACKEND_DIR"

echo ""
echo "=== Phase 3: Full-Document LLM Baseline (Condition B) ==="
python -I "$SCRIPT_DIR/run_baseline_fulldoc.py"

echo ""
echo "=== Phase 4: No-Document LLM Baseline (Condition C) ==="
python -I "$SCRIPT_DIR/run_baseline_nodoc.py"

echo ""
echo "=== Phase 5: FARE System Evaluation (Condition A) ==="
python -I "$SCRIPT_DIR/run_fare_eval.py"

echo ""
echo "=== Phase 6: Claim-Level Faithfulness Judging ==="
python -I "$SCRIPT_DIR/run_claim_judge.py"

echo ""
echo "=== Phase 7-8: Comparison + Metrics ==="
python -I "$SCRIPT_DIR/run_comparison.py"

echo ""
echo "============================================"
echo "All phases complete!"
echo "Results in: $SCRIPT_DIR/results/"
echo "============================================"
echo ""
echo "Next steps:"
echo "  Phase 9: Fill in eval/results/human_labels_template.csv"
echo "           then run: cd backend && python -I ../eval/run_human_agreement.py"
echo "  Phase 10: Run: cd backend && python -I ../eval/run_export.py"
