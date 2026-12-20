import pytest
from app.services.clinical_engine import clinical_engine
from app.schemas.common import EmergencyResult


class TestClinicalEngine:
    def test_chest_pain_triggers_emergency(self):
        result = clinical_engine.evaluate_emergency("I have severe chest pain")
        assert isinstance(result, EmergencyResult)
        assert result.is_emergency is True
        assert "chest pain" in result.flagged_reason.lower()

    def test_difficulty_breathing_triggers_emergency(self):
        result = clinical_engine.evaluate_emergency("Patient reports difficulty breathing")
        assert result.is_emergency is True
        assert "breathing" in result.flagged_reason.lower()

    def test_unconscious_triggers_emergency(self):
        result = clinical_engine.evaluate_emergency("Patient is unconscious")
        assert result.is_emergency is True

    def test_suicidal_triggers_emergency(self):
        result = clinical_engine.evaluate_emergency("Patient expresses suicidal thoughts")
        assert result.is_emergency is True

    def test_normal_symptoms_no_emergency(self):
        result = clinical_engine.evaluate_emergency("I have a headache and mild fever")
        assert result.is_emergency is False
        assert result.flagged_reason is None

    def test_multiple_keywords_detected(self):
        result = clinical_engine.evaluate_emergency("Chest pain and difficulty breathing")
        assert result.is_emergency is True
        assert "chest pain" in result.flagged_reason.lower()
        assert "breathing" in result.flagged_reason.lower()

    def test_case_insensitive(self):
        result = clinical_engine.evaluate_emergency("CHEST PAIN")
        assert result.is_emergency is True

    def test_partial_word_not_triggered(self):
        result = clinical_engine.evaluate_emergency("I have chestnut allergy")
        assert result.is_emergency is False

# Phrasings a patient might use for each red flag. Transcripts come from speech
# and translation, so some have no punctuation or apostrophes.
FLAGGED = [
    ("there is pain in my chest", "chest pain"),
    ("my chest feels tight", "chest pain"),
    ("crushing chest pressure since morning", "chest pain"),
    ("I can't breathe", "difficulty breathing"),
    ("i cant breathe properly", "difficulty breathing"),
    ("she is not able to breathe", "difficulty breathing"),
    ("he is unable to catch his breath", "difficulty breathing"),
    ("I feel short of breath when walking", "difficulty breathing"),
    ("my father passed out in the bathroom", "loss of consciousness"),
    ("he is not responding when we call him", "loss of consciousness"),
    ("the cut is bleeding heavily", "severe bleeding"),
    ("bleeding that won't stop", "severe bleeding"),
    ("her face is drooping and she has slurred speech", "stroke symptoms"),
    ("I can't move my left arm", "stroke symptoms"),
    ("I want to end my life", "suicidal thoughts"),
    ("sometimes I want to kill myself", "suicidal thoughts"),
    ("he had a seizure an hour ago", "seizure"),
    ("my throat is swelling after eating peanuts", "severe allergic reaction"),
    ("I have been coughing up blood", "coughing blood"),
    ("she threw up blood twice", "vomiting blood"),
    ("unbearable stomach pain", "severe abdominal pain"),
    ("high fever with a rash on the legs", "high fever with rash"),
]

# Negated or unrelated mentions that must not stop the intake.
NOT_FLAGGED = [
    "no chest pain",
    "I don't have any chest pain",
    "I dont have chest pain or shortness of breath",
    "denies shortness of breath",
    "patient denies chest pain, breathlessness or fainting",
    "never had a seizure",
    "no history of heart attack",
    "without any difficulty breathing",
    "it's not chest pain, it is heartburn",
    "the fever is not responding to the medicine",
    "my chest is fine",
    "mild cough and a runny nose for three days",
]


class TestPhrasingsAndNegation:
    @pytest.mark.parametrize("text,label", FLAGGED)
    def test_phrasings_are_flagged(self, text, label):
        assert label in clinical_engine.find_red_flags(text)

    @pytest.mark.parametrize("text", NOT_FLAGGED)
    def test_negated_or_unrelated_mentions_are_not_flagged(self, text):
        result = clinical_engine.evaluate_emergency(text)
        assert result.is_emergency is False, clinical_engine.find_red_flags(text)

    def test_negation_ends_at_the_clause(self):
        assert clinical_engine.find_red_flags("no fever but I have chest pain") == ["chest pain"]
        assert clinical_engine.find_red_flags("no chest pain, but i cant breathe") == ["difficulty breathing"]

    def test_negation_ends_at_a_new_subject_in_unpunctuated_speech(self):
        assert clinical_engine.find_red_flags("not feeling well i have chest pain") == ["chest pain"]

    def test_negation_far_from_the_symptom_does_not_count(self):
        text = "not eating much for the last few days of the week chest pain started"
        assert clinical_engine.find_red_flags(text) == ["chest pain"]

    def test_pseudo_negations_do_not_negate(self):
        assert clinical_engine.find_red_flags("not sure but maybe chest pain") == ["chest pain"]
        assert clinical_engine.find_red_flags("I can't stop vomiting blood") == ["vomiting blood"]
        assert clinical_engine.find_red_flags("no relief from the chest pain") == ["chest pain"]

    def test_never_like_this_is_a_symptom(self):
        assert clinical_engine.find_red_flags("I have never had chest pain like this") == ["chest pain"]

    def test_one_negated_and_one_reported_mention(self):
        text = "no chest pain yesterday. today chest pain is back"
        assert clinical_engine.find_red_flags(text) == ["chest pain"]

    def test_curly_apostrophes(self):
        assert clinical_engine.find_red_flags("I can\u2019t breathe") == ["difficulty breathing"]
        assert clinical_engine.find_red_flags("I don\u2019t have chest pain") == []

    def test_labels_are_listed_once_in_order(self):
        result = clinical_engine.evaluate_emergency("chest pain, chest tightness and I can't breathe")
        assert result.flagged_reason == "Critical symptoms detected: chest pain, difficulty breathing"

    def test_comma_ends_a_negation_unless_the_list_uses_or(self):
        assert clinical_engine.find_red_flags("no fever, chest pain since morning") == ["chest pain"]
        assert clinical_engine.find_red_flags("no fever, cough or chest pain") == []
