"""
Claim-based hallucination scoring.

Formula:
    Hallucination Rate = (Unsupported Claims / Total Claims) x 100

Pipeline:
    1. Extract atomic factual claims from the RAG answer using the LLM.
    2. For each claim, verify against the source document (LLM-as-judge).
    3. Count supported vs unsupported claims.
    4. Return the hallucination rate as a percentage.

Lower rate => better RAG faithfulness.
"""

from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

from llm_provider import call_llm_raw, get_llm_provider, get_model_name

logger = logging.getLogger("fare.claim_verifier")

# ---- Prompt ----------------------------------------------------------------

_SYSTEM_PROMPT = (
    "You are a strict fact-checking assistant. Your only job is to decide, for each "
    "atomic factual claim in an ANSWER, whether the SOURCE DOCUMENT supports it.\n\n"
    "Rules:\n"
    "1. First, break the ANSWER into atomic claims (one verifiable fact each).\n"
    "2. Ignore filler, greetings, hedges, and non-factual phrases ('I think', "
    "'as a reminder', 'let me know if...'). Do NOT emit these as claims.\n"
    "3. If the ANSWER is a refusal / 'I don't know' / 'not in the document', "
    "return an empty claims list.\n"
    "4. A claim is SUPPORTED only if the SOURCE DOCUMENT directly states it or "
    "entails it. Paraphrases are fine; inferences several steps removed are NOT.\n"
    "5. A claim is UNSUPPORTED if the SOURCE DOCUMENT does not contain it, OR if "
    "the SOURCE DOCUMENT contradicts it.\n"
    "6. Be strict. If in doubt, mark UNSUPPORTED.\n\n"
    "Return ONLY valid JSON. No prose before or after. Schema:\n"
    "{\n"
    '  "claims": [\n'
    '    {"claim": "<one atomic fact from the ANSWER>",\n'
    '     "supported": true | false,\n'
    '     "evidence": "<short quote from SOURCE that supports/contradicts, or empty>"}\n'
    "  ]\n"
    "}"
)

_USER_TEMPLATE = (
    "SOURCE DOCUMENT:\n"
    "<<<\n{source}\n>>>\n\n"
    "ANSWER TO CHECK:\n"
    "<<<\n{answer}\n>>>\n\n"
    "Return the JSON now."
)

# ---- Helpers ---------------------------------------------------------------

_MAX_SOURCE_CHARS = 14000  # keep comfortably inside Groq context + headroom for answer
_MAX_CLAIMS = 40           # defensive cap after parse


def _pack_source(chunks: list[str], max_chars: int = _MAX_SOURCE_CHARS) -> str:
    """Concatenate source chunks with separators, truncating to max_chars."""
    out: list[str] = []
    total = 0
    for i, chunk in enumerate(chunks):
        piece = f"[Chunk {i + 1}]\n{chunk.strip()}\n\n"
        if total + len(piece) > max_chars:
            # try to fit a truncated tail of this chunk
            remaining = max_chars - total
            if remaining > 200:
                out.append(piece[:remaining])
            break
        out.append(piece)
        total += len(piece)
    return "".join(out).strip()


def _extract_json(text: str) -> dict[str, Any] | None:
    """Pull a JSON object out of the model's response, tolerating code fences."""
    if not text:
        return None
    s = text.strip()

    # Strip ```json ... ``` or ``` ... ``` fences
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)

    # Try direct parse first
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        pass

    # Fall back to first {...} block
    match = re.search(r"\{.*\}", s, re.DOTALL)
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None


# ---- Public API ------------------------------------------------------------

def verify_claims(answer: str, source_chunks: list[str]) -> dict[str, Any]:
    """
    Score hallucination of `answer` against `source_chunks`.

    Returns:
        {
            "hallucination_rate": float,     # 0.0 - 100.0
            "total_claims": int,
            "supported_claims": int,
            "unsupported_claims": int,
            "claims": [ {claim, supported, evidence}, ... ],
            "formula": "(Unsupported Claims / Total Claims) x 100",
            "latency_ms": int,
            "model": str,
            "provider": str,
            "error": str | None,
        }
    """
    start = time.time()
    answer = (answer or "").strip()
    source_text = _pack_source(source_chunks or [])

    empty_result = {
        "hallucination_rate": 0.0,
        "total_claims": 0,
        "supported_claims": 0,
        "unsupported_claims": 0,
        "claims": [],
        "formula": "(Unsupported Claims / Total Claims) x 100",
        "latency_ms": 0,
        "model": get_model_name(),
        "provider": get_llm_provider(),
        "error": None,
    }

    if not answer:
        empty_result["error"] = "Empty answer"
        return empty_result

    if not source_text:
        empty_result["error"] = "No source document available to verify against"
        return empty_result

    user_message = _USER_TEMPLATE.format(source=source_text, answer=answer)

    try:
        llm_result = call_llm_raw(
            system_prompt=_SYSTEM_PROMPT,
            user_message=user_message,
            temperature=0,
            max_tokens=1500,
        )
    except Exception as e:
        logger.exception("Claim verification LLM call failed")
        empty_result["error"] = f"LLM call failed: {e}"
        empty_result["latency_ms"] = int((time.time() - start) * 1000)
        return empty_result

    raw_text = (llm_result.get("text") or "").strip()
    parsed = _extract_json(raw_text)

    if not parsed or not isinstance(parsed.get("claims"), list):
        logger.warning("Claim verifier: failed to parse JSON, got: %r", raw_text[:300])
        empty_result["error"] = "Failed to parse claim-extraction response"
        empty_result["latency_ms"] = int((time.time() - start) * 1000)
        return empty_result

    # Normalise + cap
    claims: list[dict[str, Any]] = []
    for c in parsed["claims"][:_MAX_CLAIMS]:
        if not isinstance(c, dict):
            continue
        claim_text = str(c.get("claim", "")).strip()
        if not claim_text:
            continue
        supported = bool(c.get("supported", False))
        evidence = str(c.get("evidence", "")).strip()
        claims.append({
            "claim": claim_text,
            "supported": supported,
            "evidence": evidence,
        })

    total = len(claims)
    supported = sum(1 for c in claims if c["supported"])
    unsupported = total - supported
    rate = (unsupported / total * 100.0) if total > 0 else 0.0

    return {
        "hallucination_rate": round(rate, 2),
        "total_claims": total,
        "supported_claims": supported,
        "unsupported_claims": unsupported,
        "claims": claims,
        "formula": "(Unsupported Claims / Total Claims) x 100",
        "latency_ms": int((time.time() - start) * 1000),
        "model": llm_result.get("model", get_model_name()),
        "provider": get_llm_provider(),
        "input_tokens": llm_result.get("input_tokens", 0),
        "output_tokens": llm_result.get("output_tokens", 0),
        "error": None,
    }
