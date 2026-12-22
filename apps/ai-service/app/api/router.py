from fastapi import APIRouter, Depends

from app.api import audio_routes, intake_routes, rag_routes, vision_routes
from app.core.security import require_internal_key

# Every /api/v1 route requires the shared gateway secret (when configured).
api_router = APIRouter(dependencies=[Depends(require_internal_key)])

api_router.include_router(audio_routes.router, prefix="/audio", tags=["Audio (Gemini)"])
api_router.include_router(vision_routes.router, prefix="/vision", tags=["Vision / OCR (Gemini)"])
api_router.include_router(intake_routes.router, prefix="/intake", tags=["NLP Structuring (Gemini)"])
api_router.include_router(rag_routes.router, prefix="/rag", tags=["RAG (Gemini + pgvector)"])
