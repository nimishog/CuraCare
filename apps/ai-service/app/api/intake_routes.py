import logging

from app.core.logsafe import clean

from fastapi import APIRouter, HTTPException

from app.schemas.intake import IntakeProcessRequest, IntakeProcessResponse, IntakeRequest, IntakeResponse
from app.services.clinical_engine import clinical_engine
from app.services.clinical_pipeline import clinical_pipeline
from app.services.gemini_service import gemini_service

router = APIRouter()
logger = logging.getLogger(__name__)


@router.post("/process", response_model=IntakeProcessResponse, summary="Full Intake Pipeline (Translation + Structure + Next Question)")
async def process_intake(payload: IntakeProcessRequest):
    """
    Main intake endpoint:
    1. Translation (if non-English)
    2. Emergency detection
    3. Clinical structuring (merged with previous_structured_data on follow-ups)
    4. Next question generation (up to 20 questions)
    """
    if not payload.raw_transcript.strip():
        raise HTTPException(status_code=400, detail="Raw transcript cannot be empty.")

    try:
        return await clinical_pipeline.process_intake(payload)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Intake processing failed for session %s", clean(payload.session_id))
        raise HTTPException(status_code=502, detail="Intake processing failed")


# Legacy endpoint - kept for backward compatibility
@router.post("/structure", response_model=IntakeResponse, summary="Legacy: Structure Patient Transcript Only")
async def structure_intake(payload: IntakeRequest):
    """Only structures the transcript. Does NOT translate or generate questions."""
    if not payload.raw_transcript.strip():
        raise HTTPException(status_code=400, detail="Raw transcript cannot be empty.")

    emergency = clinical_engine.evaluate_emergency(payload.raw_transcript)
    if emergency.is_emergency:
        raise HTTPException(
            status_code=409,
            detail={"error": "Emergency detected", "emergency": emergency.model_dump()},
        )

    try:
        structured_data = await gemini_service.structure_patient_intake(payload.raw_transcript)
    except Exception:
        logger.exception("Gemini structuring failed")
        raise HTTPException(status_code=502, detail="Structuring failed")
    return IntakeResponse(structured_data=structured_data)
