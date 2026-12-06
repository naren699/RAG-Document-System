import logging
import os
import time

from embedder import embed_query
from vector_store import query_dense, query_visual
from bm25_retriever import query_bm25

logger = logging.getLogger(__name__)

COLPALI_ENABLED = os.getenv("COLPALI_ENABLED", "false").lower() == "true"
DEFAULT_K = 5
DEFAULT_SCORE_THRESHOLD: float | None = None
_env_threshold = os.getenv("SCORE_THRESHOLD")
if _env_threshold is not None:
    DEFAULT_SCORE_THRESHOLD = float(_env_threshold)


def _retrieve_visual(query: str, k: int = 3, doc_id: str | None = None) -> list[dict]:
    """ColPali page-level retrieval.

    For each visual page returned by ColPali, enrich it with the OCR/Vision
    text that was stored for the same (doc_id, page_num) in the main
    collection — this way the LLM gets readable text (not just a placeholder)
    when a visual page is retrieved.
    """
    if not COLPALI_ENABLED:
        return []
    try:
        from colpali_processor import embed_query_colpali
        from vector_store import get_collection
        start = time.time()
        q_emb = embed_query_colpali(query)
        results = query_visual(q_emb, k=k, doc_id=doc_id)

        # Enrich with OCR text from the main collection so the LLM gets real content
        if results:
            collection = get_collection()
            for v in results:
                v["retrieval_source"] = "colpali"
                v["visual_score"] = v.get("score", 0)
                try:
                    where_clause = {
                        "$and": [
                            {"doc_id": v["doc_id"]},
                            {"page_num": v["page_num"]},
                        ]
                    }
                    matches = collection.get(
                        where=where_clause,
                        include=["documents", "metadatas"],
                    )
                    if matches and matches["ids"]:
                        # Use longest matching chunk's text as the readable content
                        texts = matches["documents"]
                        longest = max(range(len(texts)), key=lambda i: len(texts[i] or ""))
                        v["text"] = texts[longest]
                        meta = matches["metadatas"][longest] or {}
                        if meta.get("extraction_method"):
                            v["extraction_method"] = meta["extraction_method"]
                        if meta.get("image_path") and not v.get("image_path"):
                            v["image_path"] = meta["image_path"]
                except Exception as enrich_err:
                    logger.debug(f"Could not enrich visual result: {enrich_err}")

        elapsed = int((time.time() - start) * 1000)
        logger.info(f"Visual (ColPali) retrieval: {len(results)} results in {elapsed}ms")
        return results
    except Exception as e:
        logger.warning(f"Visual retrieval failed: {e}")
        return []


def retrieve_hybrid(query: str, k: int = DEFAULT_K, doc_id: str | None = None,
                    score_threshold: float | None = DEFAULT_SCORE_THRESHOLD) -> tuple[list[dict], dict]:
    """Hybrid retrieval: dense + BM25 via RRF, then cross-encoder reranking.

    Returns (chunks, timings_dict).
    """
    from reranker import rerank

    timings = {}

    start = time.time()
    query_embedding = embed_query(query)
    timings["embed_query_ms"] = int((time.time() - start) * 1000)

    start = time.time()
    dense_results = query_dense(query_embedding, k=k * 2, doc_id=doc_id)
    timings["dense_search_ms"] = int((time.time() - start) * 1000)

    start = time.time()
    bm25_results = query_bm25(query, k=k * 2, doc_id=doc_id)
    timings["bm25_search_ms"] = int((time.time() - start) * 1000)

    start = time.time()
    rrf_scores = {}
    chunk_data = {}
    rrf_k = 60

    for rank, chunk in enumerate(dense_results):
        cid = chunk["chunk_id"]
        rrf_scores[cid] = rrf_scores.get(cid, 0) + 1 / (rrf_k + rank + 1)
        chunk_data[cid] = chunk
        chunk_data[cid]["dense_score"] = chunk.get("score", 0)
        chunk_data[cid]["dense_rank"] = rank + 1

    for rank, chunk in enumerate(bm25_results):
        cid = chunk["chunk_id"]
        rrf_scores[cid] = rrf_scores.get(cid, 0) + 1 / (rrf_k + rank + 1)
        if cid not in chunk_data:
            chunk_data[cid] = chunk
        chunk_data[cid]["bm25_score"] = chunk.get("score", 0)
        chunk_data[cid]["bm25_rank"] = rank + 1

    sorted_ids = sorted(rrf_scores, key=lambda x: rrf_scores[x], reverse=True)

    candidates = []
    for cid in sorted_ids[:k * 2]:
        chunk = chunk_data[cid]
        chunk["rrf_score"] = round(rrf_scores[cid], 6)
        candidates.append(chunk)
    timings["rrf_fusion_ms"] = int((time.time() - start) * 1000)

    reranked, rerank_ms, rerank_counts, decisions = rerank(query, candidates, top_k=k, score_threshold=score_threshold)
    timings["rerank_ms"] = rerank_ms

    for chunk in reranked:
        chunk["score"] = chunk["rerank_score"]

    # ─── Visual (ColPali) fusion ───
    # Strategy:
    #   1. If a ColPali page matches a (doc_id, page_num) already in `reranked`,
    #      add its visual_score to that chunk so it gets ranked higher.
    #   2. If a ColPali page matches a page NOT in reranked, add the enriched
    #      visual chunk (with OCR text) to the result set.
    #   3. Re-sort by combined score and return top (k + up to 2 visual-only).
    visual_start = time.time()
    visual_results = _retrieve_visual(query, k=3, doc_id=doc_id)
    timings["visual_retrieval_ms"] = int((time.time() - visual_start) * 1000)

    if visual_results:
        # Build a map of (doc_id, page_num) → chunk for quick lookup
        page_index = {}
        for c in reranked:
            key = (c.get("doc_id"), c.get("page_num"))
            page_index.setdefault(key, []).append(c)

        # ColPali scores are cosine similarity (0..1); rerank scores are logits.
        # Use a modest multiplicative boost so visual signal matters but doesn't dominate.
        VISUAL_BOOST = 0.5

        new_visual_chunks = []
        for vc in visual_results:
            key = (vc.get("doc_id"), vc.get("page_num"))
            v_score = float(vc.get("visual_score", 0))
            if key in page_index:
                # Boost existing text chunks on the same page
                for existing in page_index[key]:
                    existing["visual_score"] = v_score
                    existing["retrieval_source"] = "text+visual"
                    existing["score"] = existing.get("score", 0) + VISUAL_BOOST * v_score
            else:
                # Page not found via text retrieval — add visual chunk as fallback
                if vc["chunk_id"] not in {c["chunk_id"] for c in reranked}:
                    # For comparability with rerank logits, use visual score directly
                    vc["score"] = v_score
                    new_visual_chunks.append(vc)

        # Add up to 2 visual-only chunks and re-sort
        reranked.extend(new_visual_chunks[:2])
        reranked.sort(key=lambda c: c.get("score", 0), reverse=True)
        reranked = reranked[:k + 2]  # cap at k + 2

    timings["counts"] = {
        "retrieved": rerank_counts["scored"],
        "passed_threshold": rerank_counts["passed_threshold"],
        "sent_to_model": len(reranked),
        "visual_merged": len(visual_results),
    }
    timings["decisions"] = decisions

    logger.info(
        f"Hybrid retrieval for '{query[:50]}...': "
        f"{len(dense_results)} dense, {len(bm25_results)} BM25, "
        f"{len(visual_results)} visual, {len(reranked)} final"
    )
    return reranked, timings


def retrieve_dense_only(query: str, k: int = DEFAULT_K, doc_id: str | None = None,
                        score_threshold: float | None = DEFAULT_SCORE_THRESHOLD) -> tuple[list[dict], dict]:
    """Retrieve top-k chunks using dense (embedding) similarity only, with reranking."""
    from reranker import rerank

    timings = {}

    start = time.time()
    query_embedding = embed_query(query)
    timings["embed_query_ms"] = int((time.time() - start) * 1000)

    start = time.time()
    results = query_dense(query_embedding, k=k * 2, doc_id=doc_id)
    timings["dense_search_ms"] = int((time.time() - start) * 1000)

    for chunk in results:
        chunk["dense_score"] = chunk.get("score", 0)

    reranked, rerank_ms, rerank_counts, decisions = rerank(query, results, top_k=k, score_threshold=score_threshold)
    timings["rerank_ms"] = rerank_ms
    timings["counts"] = {**rerank_counts, "sent_to_model": len(reranked)}
    timings["decisions"] = decisions

    for chunk in reranked:
        chunk["score"] = chunk["rerank_score"]

    return reranked, timings


def retrieve_bm25_only(query: str, k: int = DEFAULT_K, doc_id: str | None = None,
                       score_threshold: float | None = DEFAULT_SCORE_THRESHOLD) -> tuple[list[dict], dict]:
    """Retrieve top-k chunks using BM25 keyword matching only, with reranking."""
    from reranker import rerank

    timings = {}

    start = time.time()
    results = query_bm25(query, k=k * 2, doc_id=doc_id)
    timings["bm25_search_ms"] = int((time.time() - start) * 1000)

    for chunk in results:
        chunk["bm25_score_raw"] = chunk.get("score", 0)

    reranked, rerank_ms, rerank_counts, decisions = rerank(query, results, top_k=k, score_threshold=score_threshold)
    timings["rerank_ms"] = rerank_ms
    timings["counts"] = {**rerank_counts, "sent_to_model": len(reranked)}
    timings["decisions"] = decisions

    for chunk in reranked:
        chunk["score"] = chunk["rerank_score"]

    return reranked, timings
