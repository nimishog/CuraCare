from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    PROJECT_NAME: str = "CuraCare AI Engine"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"

    GROQ_API_KEY: str  # REQUIRED
    GEMINI_API_KEY: str  # REQUIRED

    # Shared secret the Express gateway sends as X-Internal-API-Key.
    # When empty, the check is disabled (local development only).
    INTERNAL_API_KEY: str = ""

    # Comma-separated browser origins allowed by CORS. The gateway calls this
    # service server-to-server, so browsers normally need no access at all.
    CORS_ORIGINS: str = ""

    # Model IDs (standard generateContent models, not Live API models)
    GEMINI_TEXT_MODEL: str = "gemini-3.6-flash"
    GEMINI_TRANSLATION_MODEL: str = "gemini-flash-lite-latest"
    GEMINI_VISION_MODEL: str = "gemini-3.6-flash"
    # Grounded Q&A over a handful of records: a lite model is fast and sufficient.
    GEMINI_RAG_MODEL: str = "gemini-flash-lite-latest"
    GROQ_TRANSCRIPTION_MODEL: str = "whisper-large-v3"
    # Tried in order when the primary model is overloaded (429/503) or too slow.
    GEMINI_FALLBACK_MODELS: str = "gemini-flash-lite-latest"
    # Per-attempt timeout; a slower call fails over to the next model.
    GEMINI_TIMEOUT_SECONDS: float = 12.0
    GEMINI_EMBEDDING_MODEL: str = "gemini-embedding-001"
    EMBEDDING_DIMENSIONS: int = 768  # must match vector(768) in the database

    # Lower reasoning effort = much faster answers. "low" | "high" for Gemini 3,
    # mapped to a small thinking budget for Gemini 2.5 models.
    GEMINI_THINKING_LEVEL: str = "low"

    # File limits
    MAX_AUDIO_SIZE_MB: int = 25
    MAX_IMAGE_SIZE_MB: int = 10


settings = Settings()
