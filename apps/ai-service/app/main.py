import logging
import re
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.router import api_router
from app.core.config import settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

REQUEST_ID_RE = re.compile(r"^[\w-]{1,64}$")

if not settings.INTERNAL_API_KEY:
    logger.warning("INTERNAL_API_KEY is empty: /api/v1 endpoints accept unauthenticated requests (dev only).")

app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Stateless AI microservice for the CuraCare intake pipeline.",
    version=settings.VERSION,
)


@app.middleware("http")
async def add_request_id(request: Request, call_next):
    incoming = request.headers.get("X-Request-ID", "")
    request_id = incoming if REQUEST_ID_RE.match(incoming) else str(uuid.uuid4())
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    return response


cors_origins = [o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()]
if cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "X-Request-ID", "X-Internal-API-Key"],
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Logs unhandled errors and returns a generic 500 without internal details."""
    request_id = getattr(request.state, "request_id", "unknown")
    logger.error(f"[{request_id}] Unhandled error on {request.method} {request.url.path}", exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={"error": "Internal AI Pipeline Error", "request_id": request_id},
    )


app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/health", tags=["System"])
async def health_check():
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "models": {
            "text": settings.GEMINI_TEXT_MODEL,
            "translation": settings.GEMINI_TRANSLATION_MODEL,
            "vision": settings.GEMINI_VISION_MODEL,
            "transcription": settings.GEMINI_TRANSCRIPTION_MODEL,
            "rag": settings.GEMINI_RAG_MODEL,
            "fallback": settings.GEMINI_FALLBACK_MODELS,
        },
        "auth_required": bool(settings.INTERNAL_API_KEY),
    }
