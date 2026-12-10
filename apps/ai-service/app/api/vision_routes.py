import logging

from fastapi import APIRouter, File, HTTPException, UploadFile

from app.core.config import settings
from app.schemas.vision import OCRResponse
from app.services.gemini_service import gemini_service

router = APIRouter()
logger = logging.getLogger(__name__)


@router.post("/ocr", response_model=OCRResponse, summary="Prescription OCR via Gemini")
async def extract_prescription(file: UploadFile = File(...)):
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Only image files are allowed for OCR.")

    max_size = settings.MAX_IMAGE_SIZE_MB * 1024 * 1024
    image_bytes = await file.read(max_size + 1)
    if len(image_bytes) > max_size:
        raise HTTPException(status_code=413, detail=f"Image file too large. Max size: {settings.MAX_IMAGE_SIZE_MB}MB")

    try:
        text = await gemini_service.extract_prescription_text(image_bytes, file.content_type)
    except Exception:
        logger.exception("Gemini OCR failed")
        raise HTTPException(status_code=502, detail="Prescription OCR failed")
    return OCRResponse(extracted_text=text)
