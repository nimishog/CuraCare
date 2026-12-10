import logging

from fastapi import APIRouter, HTTPException

from app.core.config import settings
from app.schemas.rag import EmbedRequest, EmbedResponse, RagAnswerRequest, RagAnswerResponse
from app.services.gemini_service import gemini_service

router = APIRouter()
logger = logging.getLogger(__name__)


@router.post("/embed", response_model=EmbedResponse, summary="Embed texts for pgvector retrieval")
async def embed(payload: EmbedRequest):
    texts = [t.strip()[:8000] for t in payload.texts]
    if not all(texts):
        raise HTTPException(status_code=400, detail="Texts cannot be empty.")
    try:
        vectors = await gemini_service.embed(texts, payload.task_type)
    except Exception:
        logger.exception("Embedding failed")
        raise HTTPException(status_code=502, detail="Embedding failed")
    return EmbedResponse(embeddings=vectors, dimensions=settings.EMBEDDING_DIMENSIONS)


@router.post("/answer", response_model=RagAnswerResponse, summary="Grounded answer from retrieved records")
async def answer(payload: RagAnswerRequest):
    try:
        result = await gemini_service.rag_answer(
            payload.question,
            [c.model_dump() for c in payload.contexts],
            [m.model_dump() for m in payload.history],
            payload.audience,
        )
    except Exception:
        logger.exception("RAG answer failed")
        raise HTTPException(status_code=502, detail="Answer generation failed")
    return RagAnswerResponse(**result)
