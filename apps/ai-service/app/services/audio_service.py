import io
import logging

from fastapi import HTTPException, UploadFile
from groq import AsyncGroq

from app.core.config import settings

logger = logging.getLogger(__name__)

ALLOWED_AUDIO_EXTENSIONS = (".mp3", ".wav", ".m4a", ".webm", ".ogg")


class AudioService:
    def __init__(self):
        self.client = AsyncGroq(api_key=settings.GROQ_API_KEY)
        self.max_size_bytes = settings.MAX_AUDIO_SIZE_MB * 1024 * 1024

    async def transcribe_audio(self, file: UploadFile) -> str:
        """Sends patient audio to Groq Whisper for speech-to-text."""
        if not file.filename or not file.filename.lower().endswith(ALLOWED_AUDIO_EXTENSIONS):
            raise HTTPException(status_code=400, detail="Invalid audio file format. Supported: mp3, wav, m4a, webm, ogg")

        # Read at most one byte past the limit so huge uploads aren't fully buffered.
        audio_bytes = await file.read(self.max_size_bytes + 1)
        if len(audio_bytes) > self.max_size_bytes:
            raise HTTPException(status_code=413, detail=f"Audio file too large. Max size: {settings.MAX_AUDIO_SIZE_MB}MB")

        try:
            completion = await self.client.audio.transcriptions.create(
                file=(file.filename, io.BytesIO(audio_bytes)),
                model=settings.GROQ_TRANSCRIPTION_MODEL,
                response_format="json",
            )
        except Exception:
            logger.exception("Groq transcription failed")
            raise HTTPException(status_code=502, detail="Transcription service failed")

        return completion.text


audio_service = AudioService()
