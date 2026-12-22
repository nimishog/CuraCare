import importlib

import pytest
from httpx import AsyncClient

from app.services.audio_service import audio_mime_type

audio_module = importlib.import_module("app.services.audio_service")

# speech_en.webm / speech_hi.wav: short synthetic clips (Gemini text-to-speech).
# The English one was re-recorded through Chromium's MediaRecorder, so it is the
# WebM/Opus a browser actually uploads.


class TestAudioMimeType:
    @pytest.mark.parametrize("filename,content_type,expected", [
        ("answer.webm", "audio/webm;codecs=opus", "audio/webm"),
        ("answer.mp4", "audio/mp4", "audio/mp4"),
        ("answer.m4a", "application/octet-stream", "audio/mp4"),
        ("answer.wav", None, "audio/wav"),
        ("answer.bin", "audio/ogg", "audio/ogg"),
        ("notes.txt", "text/plain", None),
        (None, None, None),
    ])
    def test_maps_browser_and_file_types(self, filename, content_type, expected):
        assert audio_mime_type(filename, content_type) == expected


class TestAudioEndpoint:
    @pytest.mark.asyncio
    async def test_sends_audio_type_and_language_to_gemini(self, test_client: AsyncClient, monkeypatch):
        seen = {}

        async def fake_transcribe(audio_bytes, mime_type, language):
            seen.update(size=len(audio_bytes), mime=mime_type, language=language)
            return "मुझे बुखार है"

        monkeypatch.setattr(audio_module.gemini_service, "transcribe_audio", fake_transcribe)
        r = await test_client.post(
            "/api/v1/audio/transcribe",
            files={"file": ("answer.webm", b"\x1aE\xdf\xa3fake-webm", "audio/webm;codecs=opus")},
            data={"language": "hi"},
        )
        assert r.status_code == 200
        assert r.json()["raw_transcript"] == "मुझे बुखार है"
        assert seen == {"size": 13, "mime": "audio/webm", "language": "hi"}

    @pytest.mark.asyncio
    async def test_gemini_failure_is_a_502(self, test_client: AsyncClient, monkeypatch):
        async def boom(*_):
            raise RuntimeError("down")

        monkeypatch.setattr(audio_module.gemini_service, "transcribe_audio", boom)
        r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("a.webm", b"x", "audio/webm")})
        assert r.status_code == 502

    @pytest.mark.asyncio
    async def test_invalid_format_rejected(self, test_client: AsyncClient):
        r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("test.txt", b"not audio", "text/plain")})
        assert r.status_code == 400

    @pytest.mark.asyncio
    async def test_empty_recording_rejected(self, test_client: AsyncClient):
        r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("a.webm", b"", "audio/webm")})
        assert r.status_code == 400

    @pytest.mark.asyncio
    async def test_unknown_language_rejected(self, test_client: AsyncClient):
        r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("a.webm", b"x", "audio/webm")}, data={"language": "fr"})
        assert r.status_code == 422

    @pytest.mark.asyncio
    async def test_missing_file_rejected(self, test_client: AsyncClient):
        r = await test_client.post("/api/v1/audio/transcribe")
        assert r.status_code == 422


@pytest.mark.live
class TestLiveTranscription:
    """Real Gemini calls (costs tokens): pytest -m live."""

    @pytest.mark.asyncio
    async def test_english_webm_from_a_browser(self, test_client: AsyncClient):
        with open("tests/fixtures/speech_en.webm", "rb") as f:
            r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("answer.webm", f, "audio/webm;codecs=opus")})
        assert r.status_code == 200, r.text
        text = r.json()["raw_transcript"].lower()
        assert "headache" in text and "fever" in text and "chest pain" in text

    @pytest.mark.asyncio
    async def test_hindi_stays_in_hindi(self, test_client: AsyncClient):
        with open("tests/fixtures/speech_hi.wav", "rb") as f:
            r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("answer.wav", f, "audio/wav")}, data={"language": "hi"})
        assert r.status_code == 200, r.text
        assert "बुखार" in r.json()["raw_transcript"]  # "fever", in Devanagari, not translated

    @pytest.mark.asyncio
    async def test_silence_is_empty(self, test_client: AsyncClient, test_audio_file: str):
        with open(test_audio_file, "rb") as f:
            r = await test_client.post("/api/v1/audio/transcribe", files={"file": ("silence.wav", f, "audio/wav")})
        assert r.status_code == 200, r.text
        assert r.json()["raw_transcript"].strip() == ""


class TestTranscriptParsing:
    """gemini_service.transcribe_audio turns Gemini's JSON into the transcript."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("reply,expected", [
        ('{"speech": true, "text": "  I have a fever  "}', "I have a fever"),
        ('{"speech": false, "text": "I feel much better."}', ""),  # no speech wins over invented text
        ('{"speech": true, "text": ""}', ""),
        ("00:00:03,130 --> 00:00:04,500 Nothing.", ""),  # not JSON: treated as no speech
    ])
    async def test_reply_to_transcript(self, monkeypatch, reply, expected):
        from app.services.gemini_service import gemini_service

        class Reply:
            text = reply

        async def fake_generate(**_):
            return Reply()

        monkeypatch.setattr(gemini_service, "_generate_with_retry", fake_generate)
        assert await gemini_service.transcribe_audio(b"x", "audio/webm", "en") == expected
