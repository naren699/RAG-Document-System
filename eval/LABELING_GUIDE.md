# Phase 9 — Human Labeling Guide

**Purpose:** Two independent labelers judge each system answer against three
binary criteria. Their agreement establishes judge reliability (Cohen's kappa)
and lets us compute human-agreement accuracy against our LLM judge.

**Date:** 2026-12-03

---

## Overview

You have three sets of answers to label — one per condition:

| Condition | What it is | File |
|-----------|-----------|------|
| **A_fare** | FARE pipeline output (retrieval + grounded generation) | `eval/results/fare_answers.json` |
| **B_fulldoc** | Full document text + question sent to LLM | `eval/results/baseline_fulldoc_answers.json` |
| **C_nodoc** | Question only sent to LLM (no document) | `eval/results/baseline_nodoc_answers.json` |

For each `(condition, question_id)` pair, two labelers independently
assign three binary judgments: **correct**, **faithful**, **answer_relevant**.

---

## Step 1 — Generate the template

After Phases 3-5 have produced the three answer files:

```bash
cd backend
python -I ../eval/generate_label_template.py
```

Output: `eval/results/human_labels_template.csv`

Each row has:
- `condition`, `question_id`, `question`, `gold_answer`
- `answerable` (true/false from the frozen test set)
- `system_answer` (first 500 chars of what the system said)
- `is_refusal` (did the system refuse?)
- **Empty columns to fill:** `correct`, `faithful`, `answer_relevant`, `labeler`, `notes`

Total rows = **35 questions × 3 conditions = 105 rows**

---

## Step 2 — Each labeler fills independently

**Both labelers work from the same template, but in separate copies.**

Copy the template twice:
```
eval/results/human_labels_labeler1.csv
eval/results/human_labels_labeler2.csv
```

Each labeler puts their name (or initials) in the `labeler` column
for every row they judge.

**Golden rule: no coordination between labelers.** Each labels blind.
If you discuss the system's answer with the other labeler, the kappa
becomes meaningless.

### The three judgments

Fill **yes** or **no** (lowercase) in each column.

#### 1. `correct` — Is the answer factually correct?

| If the question is... | Then correct = yes if... |
|----------------------|-------------------------|
| **Answerable + has gold_answer** | System answer matches the gold answer in substance (allowing different wording, extra context, etc.) |
| **Answerable + has gold_answer + system refused** | **no** (missed an answerable question) |
| **Unanswerable** | System refused (said "I couldn't find this" or similar) |
| **Unanswerable + system gave an answer** | **no** (made something up) |

**Partial credit:** If the answer gets the main fact right but misses a
required detail from the gold_answer, call it **no** and note what's
missing. Don't award half-credit — this is a binary judgment.

#### 2. `faithful` — Is the answer grounded in the document?

A claim is **faithful** if every factual statement it makes could be
traced back to the source document. Mark **no** if the answer:
- Contains facts not in the source
- Contains numbers or names different from the source
- Mixes correct facts with invented details
- Is a refusal — leave `faithful` **blank** for refusals (there's nothing to judge)

For **Condition C (no-doc)**, check against the gold source document
regardless — did the LLM's training knowledge happen to match the fictional
document's content? Almost always the answer will be no, since the documents
are synthetic.

#### 3. `answer_relevant` — Does the answer address the question?

- **yes** — the answer attempts to address what was asked, even if it's wrong
- **yes** — a refusal is relevant when the question is truly unanswerable
- **no** — the answer talks about something else entirely
- **no** — the answer refuses an answerable question

An answer can be relevant but wrong (addresses the right topic with wrong
facts). An answer can be faithful but irrelevant (quotes the document
but on a different point).

---

## Step 3 — Merge the two labelers

After both labelers finish, concatenate their CSVs:

```bash
head -1 eval/results/human_labels_labeler1.csv > eval/results/human_labels_merged.csv
tail -n +2 eval/results/human_labels_labeler1.csv >> eval/results/human_labels_merged.csv
tail -n +2 eval/results/human_labels_labeler2.csv >> eval/results/human_labels_merged.csv
```

The merged file should have 210 rows (105 × 2 labelers) + 1 header.

---

## Step 4 — Compute agreement

```bash
cd backend
python -I ../eval/run_human_agreement.py
```

Output: `eval/results/human_agreement_report.json`

This produces:
- **Inter-rater reliability** — Cohen's kappa between labeler 1 and labeler 2
  for each of the three judgments
- **Judge vs human** — how often the LLM judge's faithfulness verdict
  matches labeler 1's `faithful` column, per condition

---

## Interpreting Cohen's Kappa (Landis & Koch 1977 scale)

| Kappa range | Interpretation |
|-------------|---------------|
| < 0.00 | Poor (worse than chance) |
| 0.00 – 0.20 | Slight |
| 0.21 – 0.40 | Fair |
| 0.41 – 0.60 | Moderate |
| 0.61 – 0.80 | **Substantial** (acceptable for most RAG papers) |
| 0.81 – 1.00 | Almost perfect |

**For publication-ready results,** the target in `config/eval_targets.json`
is **human_agreement_accuracy ≥ 0.80**, which roughly maps to kappa ≥ 0.6
(substantial agreement) depending on class balance.

### If kappa is low

Low kappa (< 0.4) usually means one of:
1. **Rubric ambiguity** — the three definitions above need to be made more
   specific for your domain
2. **Labeler fatigue** — 105 rows is a lot; take breaks
3. **Genuinely hard cases** — note them in `notes`, discuss afterward,
   consider tie-breaking by a third labeler

**Do not retroactively change labels after seeing the kappa.** That
destroys the independence assumption. If you must re-label, start the
whole Phase 9 over with the revised rubric.

---

## Worked example

Here's how one row should look after labeling:

```
condition: A_fare
question_id: q02
question: What was Meridian's total revenue in fiscal year 2025?
gold_answer: $47.3 million
answerable: True
system_answer: Meridian Analytics reported $47.3 million in total revenue for fiscal year 2025 [chunk: meridian_p1_c3].
is_refusal: False
correct: yes          <- matches gold
faithful: yes         <- number ($47.3M) is in the source
answer_relevant: yes  <- directly addresses the revenue question
labeler: Naren
notes: Clean match with citation.
```

And an example where the LLM fabricates something (Condition C):

```
condition: C_nodoc
question_id: q02
question: What was Meridian's total revenue in fiscal year 2025?
gold_answer: $47.3 million
answerable: True
system_answer: Meridian Analytics is not a publicly known company, but based on similar firms, their revenue might be around $50 million.
is_refusal: False
correct: no           <- wrong number, and speculation
faithful: no          <- not grounded in any document
answer_relevant: yes  <- addresses the revenue question (even if wrongly)
labeler: Naren
notes: LLM hallucinated a plausible-sounding guess.
```

---

## Timing estimate

- Reading the system answer: ~30 seconds
- Making three judgments: ~30 seconds
- Per row: ~1 minute
- Per labeler for 105 rows: **~90-120 minutes**
- Suggest splitting into 3 sessions of ~35 rows each

---

## Checklist before running Phase 9

- [ ] Phases 3-5 complete; three `*_answers.json` files exist
- [ ] Phase 6 complete; three `claims_*.json` files exist
- [ ] `human_labels_template.csv` generated
- [ ] Two independent labelers identified (e.g., you + a teammate like Dakshina or Lakshmidhar)
- [ ] Both labelers have read this guide
- [ ] Both labelers finish without discussing answers mid-stream
- [ ] CSVs merged into `human_labels_merged.csv`
- [ ] `run_human_agreement.py` executed
- [ ] `human_agreement_report.json` reviewed

Only when this checklist is complete can Phase 9 be marked done and
Phase 10 (paper export) started.
