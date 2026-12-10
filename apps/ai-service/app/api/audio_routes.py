from fastapi import APIRouter, File, UploadFile

from app.schemas.audio import TranscriptionResponse
from app.services.audio_service import audio_service

router = APIRouter()


@router.post("/transcribe", response_model=TranscriptionResponse, summary="Patient Speech to Text via Groq")
async def transcribe_patient_speech(file: UploadFile = File(...)):
    transcript = await audio_service.transcribe_audio(file)
    return TranscriptionResponse(raw_transcript=transcript)
