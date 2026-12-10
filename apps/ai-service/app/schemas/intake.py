from pydantic import BaseModel, Field, field_validator
from typing import List, Optional, Literal
from .common import QA, QuestionResponse, EmergencyResult, LanguageCode


class Symptom(BaseModel):
    name: str
    duration: str = ""
    severity: Optional[Literal["mild", "moderate", "severe"]] = None
    body_location: Optional[str] = None

    @field_validator("duration", mode="before")
    @classmethod
    def _duration(cls, v):
        return "" if v is None else str(v)

    @field_validator("severity", mode="before")
    @classmethod
    def _severity(cls, v):
        # LLMs return "Moderate", "7/10", "unknown"...; keep the valid ones.
        if isinstance(v, str) and v.strip().lower() in ("mild", "moderate", "severe"):
            return v.strip().lower()
        return None


class StructuredIntakeOutput(BaseModel):
    symptoms: List[Symptom] = []
    chief_complaint: str
    history_present_illness: str = ""
    past_medical_history: List[str] = []
    medications: List[str] = []
    allergies: List[str] = []
    red_flags: List[str] = []
    clinical_summary: str = ""
    suggested_specialty: Optional[str] = None


class IntakeProcessRequest(BaseModel):
    session_id: str
    raw_transcript: str = Field(max_length=8000)
    source_language: LanguageCode
    # Language for the generated follow-up question; defaults to English.
    response_language: LanguageCode = LanguageCode.EN
    conversation_history: List[QA] = Field(default=[], max_length=50)
    question_count: int = Field(default=0, ge=0)
    previous_structured_data: Optional[StructuredIntakeOutput] = None


class IntakeProcessResponse(BaseModel):
    session_id: str
    structured_data: StructuredIntakeOutput
    emergency: EmergencyResult
    next_question: Optional[QuestionResponse] = None
    question_count: int
    is_complete: bool


# Legacy request/response for backward compatibility
class IntakeRequest(BaseModel):
    raw_transcript: str = Field(max_length=8000)


class IntakeResponse(BaseModel):
    status: str = "success"
    structured_data: dict
