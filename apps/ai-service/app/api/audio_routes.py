from fastapi import APIRouter, File, Form, UploadFile

from app.schemas.audio import TranscriptionResponse
from app.schemas.common import LanguageCode
from app.services.audio_service import audio_service

router = APIRouter()


@router.post("/transcribe", response_model=TranscriptionResponse, summary="Patient speech to text (Gemini)")
async def transcribe_patient_speech(file: UploadFile = File(...), language: LanguageCode = Form(LanguageCode.EN)):
    transcript = await audio_service.transcribe_audio(file, language.value)
    return TranscriptionResponse(raw_transcript=transcript)
