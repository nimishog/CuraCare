import hmac

from fastapi import Header, HTTPException

from app.core.config import settings


async def require_internal_key(x_internal_api_key: str | None = Header(default=None)) -> None:
    """Rejects callers that don't present the shared gateway secret."""
    expected = settings.INTERNAL_API_KEY
    if not expected:
        return
    if not x_internal_api_key or not hmac.compare_digest(x_internal_api_key, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing internal API key")
