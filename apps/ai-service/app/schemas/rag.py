from typing import List, Literal

from pydantic import BaseModel, Field


class EmbedRequest(BaseModel):
    texts: List[str] = Field(min_length=1, max_length=32)
    task_type: Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"] = "RETRIEVAL_DOCUMENT"


class EmbedResponse(BaseModel):
    embeddings: List[List[float]]
    dimensions: int


class RagContext(BaseModel):
    id: str = Field(max_length=100)
    date: str = Field(default="", max_length=20)
    text: str = Field(max_length=6000)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class RagAnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    contexts: List[RagContext] = Field(default=[], max_length=12)
    history: List[ChatMessage] = Field(default=[], max_length=20)
    audience: Literal["patient", "clinician"] = "patient"


class RagAnswerResponse(BaseModel):
    answer: str
    citations: List[str]
