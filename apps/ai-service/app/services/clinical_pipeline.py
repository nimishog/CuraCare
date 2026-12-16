import logging

from app.core.logsafe import clean

from app.schemas.common import EmergencyResult, QuestionResponse, QuestionType
from app.schemas.intake import IntakeProcessRequest, IntakeProcessResponse, StructuredIntakeOutput
from app.services.clinical_engine import clinical_engine
from app.services.gemini_service import gemini_service
from app.services.question_generator import QuestionGenerator
from app.services.translation_service import translation_service

logger = logging.getLogger(__name__)


class ClinicalPipeline:
    async def process_intake(self, request: IntakeProcessRequest) -> IntakeProcessResponse:
        logger.info("Processing intake for session %s, question %s", clean(request.session_id), clean(request.question_count))

        # 1. Translate the latest answer to English for the clinical record
        english_text = await translation_service.translate_to_english(
            request.raw_transcript, request.source_language.value
        )

        # 2. Deterministic red-flag keywords: stop immediately, no LLM call needed
        emergency = clinical_engine.evaluate_emergency(english_text)
        if emergency.is_emergency:
            logger.warning("Emergency keywords for session %s: %s", clean(request.session_id), clean(emergency.flagged_reason))
            base = request.previous_structured_data
            return IntakeProcessResponse(
                session_id=request.session_id,
                structured_data=StructuredIntakeOutput(
                    symptoms=base.symptoms if base else [],
                    chief_complaint=(base.chief_complaint if base else english_text[:200]),
                    history_present_illness=english_text,
                    past_medical_history=base.past_medical_history if base else [],
                    medications=base.medications if base else [],
                    allergies=base.allergies if base else [],
                    red_flags=[emergency.flagged_reason] if emergency.flagged_reason else [],
                    clinical_summary="Emergency keywords detected. Requires immediate human assessment.",
                ),
                emergency=emergency,
                next_question=None,
                question_count=request.question_count,
                is_complete=True,
            )

        # 3. One combined Gemini call: update the record + choose the next question
        history = [qa.model_dump() for qa in request.conversation_history]
        previous = request.previous_structured_data.model_dump() if request.previous_structured_data else None
        result = await gemini_service.intake_turn(
            english_text,
            previous,
            history,
            request.question_count,
            QuestionGenerator.MAX_QUESTIONS,
            request.response_language.value,
        )

        try:
            structured = StructuredIntakeOutput(**(result.get("structured_data") or {}))
        except Exception as e:
            logger.error("Structured data validation failed for session %s: %s", clean(request.session_id), clean(e))
            structured = request.previous_structured_data or StructuredIntakeOutput(
                symptoms=[],
                chief_complaint="Automatic structuring failed - manual review needed",
                history_present_illness=english_text,
                clinical_summary="Automatic structuring failed; see the raw transcript.",
            )

        # 4. The model may recognise emergencies the keyword list misses
        model_emergency = result.get("emergency") or {}
        if model_emergency.get("is_emergency"):
            reason = model_emergency.get("reason") or "Possible emergency identified by AI triage"
            logger.warning("AI-flagged emergency for session %s: %s", clean(request.session_id), clean(reason))
            return IntakeProcessResponse(
                session_id=request.session_id,
                structured_data=structured,
                emergency=EmergencyResult(
                    is_emergency=True,
                    flagged_reason=f"AI triage: {reason}",
                    action="STOP automated intake, alert hospital staff, initiate human assessment.",
                ),
                next_question=None,
                question_count=request.question_count,
                is_complete=True,
            )

        next_q = None
        raw_q = result.get("next_question")
        if request.question_count < QuestionGenerator.MAX_QUESTIONS and isinstance(raw_q, dict) and raw_q.get("question"):
            options = [str(o) for o in (raw_q.get("options") or []) if str(o).strip()][:6]
            next_q = QuestionResponse(
                question=str(raw_q["question"]),
                question_type=QuestionType.MULTIPLE_CHOICE if options else QuestionType.FREE_TEXT,
                options=options or None,
            )

        return IntakeProcessResponse(
            session_id=request.session_id,
            structured_data=structured,
            emergency=emergency,
            next_question=next_q,
            question_count=request.question_count + (1 if next_q else 0),
            is_complete=next_q is None,
        )


clinical_pipeline = ClinicalPipeline()
