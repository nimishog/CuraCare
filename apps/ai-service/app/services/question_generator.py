from app.services.gemini_service import gemini_service
from app.schemas.intake import StructuredIntakeOutput
from app.schemas.common import QA, QuestionResponse, QuestionType


class QuestionGenerator:
    MAX_QUESTIONS = 20

    async def generate_next_question(
        self,
        structured_data: StructuredIntakeOutput,
        history: list[QA],
        count: int,
        response_language: str = "en",
    ) -> QuestionResponse | None:
        if count >= self.MAX_QUESTIONS:
            return None

        result = await gemini_service.generate_next_question(
            structured_data.model_dump(), [qa.model_dump() for qa in history], count, response_language
        )
        if not result or not result.get("question"):
            return None

        options = result.get("options") or []
        return QuestionResponse(
            question=result["question"],
            question_type=QuestionType.MULTIPLE_CHOICE if options else QuestionType.FREE_TEXT,
            options=options or None,
        )


question_generator = QuestionGenerator()
