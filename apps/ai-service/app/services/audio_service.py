import logging

from fastapi import HTTPException, UploadFile

from app.core.config import settings
from app.services.gemini_service import gemini_service

logger = logging.getLogger(__name__)

# What browsers record (Chrome/Android: WebM/Opus; Safari/iPhone: MP4/AAC) plus
# common audio files. Gemini accepts each of these on its stable API.
MIME_BY_EXTENSION = {
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".mp4": "audio/mp4",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".flac": "audio/flac",
}
ALLOWED_MIME_TYPES = set(MIME_BY_EXTENSION.values()) | {"audio/x-wav", "audio/wave", "audio/mp3", "audio/x-m4a"}


def audio_mime_type(filename: str | None, content_type: str | None) -> str | None:
    """The audio type to send Gemini, from the upload's type or file name; None if unsupported."""
    base = (content_type or "").split(";")[0].strip().lower()
    if base in ALLOWED_MIME_TYPES:
        return base
    name = (filename or "").lower()
    for extension, mime in MIME_BY_EXTENSION.items():
        if name.endswith(extension):
            return mime
    return None


class AudioService:
    def __init__(self):
        self.max_size_bytes = settings.MAX_AUDIO_SIZE_MB * 1024 * 1024

    async def transcribe_audio(self, file: UploadFile, language: str = "en") -> str:
        """A patient's recorded answer as text, via Gemini."""
        mime_type = audio_mime_type(file.filename, file.content_type)
        if not mime_type:
            raise HTTPException(status_code=400, detail="Unsupported audio format. Supported: webm, ogg, mp4/m4a, aac, mp3, wav, flac")

        # Read at most one byte past the limit so huge uploads aren't fully buffered.
        audio_bytes = await file.read(self.max_size_bytes + 1)
        if len(audio_bytes) > self.max_size_bytes:
            raise HTTPException(status_code=413, detail=f"Audio file too large. Max size: {settings.MAX_AUDIO_SIZE_MB}MB")
        if not audio_bytes:
            raise HTTPException(status_code=400, detail="The recording is empty")

        try:
            return await gemini_service.transcribe_audio(audio_bytes, mime_type, language)
        except Exception:
            logger.exception("Transcription failed")
            raise HTTPException(status_code=502, detail="Transcription service failed")


audio_service = AudioService()
