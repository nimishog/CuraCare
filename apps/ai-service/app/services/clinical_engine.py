"""Deterministic red-flag screen that runs before any LLM call.

Each red flag is a set of phrasings ("chest pain", "pain in my chest", "can't
breathe", "passed out", ...). A phrase that is negated in its own clause
("no chest pain", "denies shortness of breath") is ignored. The screen leans
towards flagging: when it is unsure, the check-in goes to a human. That means
"no fever and chest pain" is flagged, because "and" starts a new clause.
"""

import logging
import re

from app.schemas.common import EmergencyResult

logger = logging.getLogger(__name__)

_NT = r"n'?t"  # don't / dont, can't / cant (speech transcripts drop apostrophes)
_POSSESSIVE = r"(?:my|his|her|their|the)"

# Label -> phrasings. Labels appear in the flagged reason shown to doctors.
RED_FLAGS: dict[str, list[str]] = {
    "chest pain": [
        r"chest (?:pain|tightness|pressure|discomfort)",
        rf"(?:pain|pressure|tightness) in {_POSSESSIVE} chest",
        r"(?:tight|heavy|crushing|squeezing) (?:feeling in (?:my|the) )?chest",
        r"chest (?:feels|is|was) (?:tight|heavy|crushed)",
    ],
    "difficulty breathing": [
        r"(?:difficulty|trouble|problems?|hard|struggling|struggle) (?:in |with )?breathing",
        r"struggling to breathe",
        r"short(?:ness)? of breath",
        r"breathless(?:ness)?",
        rf"(?:ca{_NT}|cannot|can not|could{_NT}|could not|unable to|not able to) (?:breathe|catch {_POSSESSIVE} breath)",
        r"gasping(?: for (?:air|breath))?",
    ],
    "loss of consciousness": [
        r"unconscious",
        r"unresponsive",
        r"not responding(?! to (?:the )?(?:treatment|medications?|medicines?|antibiotics|tablets|drugs))",
        r"passed out",
        r"fainted",
        r"lost consciousness",
        r"collapsed",
    ],
    "severe bleeding": [
        r"(?:severe|heavy|uncontrolled|massive|a lot of|lots of) bleeding",
        r"bleeding (?:heavily|a lot|profusely)",
        rf"bleeding (?:that )?(?:wo{_NT}|will not|does{_NT}|does not|is{_NT}|is not) stop",
        rf"(?:ca|wo){_NT} stop (?:the )?bleeding",
    ],
    "stroke symptoms": [
        r"stroke",
        r"(?:face|mouth) (?:is )?droop(?:ing|s|ed|y)?",
        r"drooping (?:face|mouth)",
        r"slurred speech",
        r"slurring (?:my |his |her )?words",
        r"sudden (?:weakness|numbness|paralysis|confusion|loss of vision)",
        r"paraly(?:sis|sed|zed)",
        rf"(?:ca{_NT}|cannot|unable to) move (?:{_POSSESSIVE} )?(?:(?:left|right|one) )?(?:arm|leg|hand|side)",
    ],
    "suicidal thoughts": [
        r"suicid(?:e|al)",
        r"kill (?:my|him|her)sel(?:f|ves)",
        r"end (?:my|his|her) (?:own )?life",
        r"(?:want|wants|wanted) to die",
        r"self[- ]harm",
        r"hurt(?:ing)? (?:my|him|her)self",
    ],
    "heart attack": [r"heart attack", r"myocardial infarction"],
    "cardiac arrest": [r"cardiac arrest", r"heart (?:has )?stopped", r"no pulse"],
    "seizure": [r"seizures?", r"convuls(?:ion|ions|ing)", r"fitting"],
    "severe allergic reaction": [
        r"anaphyla(?:xis|ctic)",
        r"severe allergic reaction",
        rf"{_POSSESSIVE} (?:throat|tongue|lips?|face) (?:is |are |has |have )?(?:swelling|swollen|swelled|closing)",
        r"(?:throat|tongue|lips?) (?:is |are )?(?:swelling|swollen|closing)",
        rf"swelling (?:of|in) {_POSSESSIVE} (?:throat|tongue|lips?|face)",
    ],
    "coughing blood": [
        r"cough(?:ing|ed|s)? (?:up )?blood",
        r"blood (?:when|while) (?:i )?cough",
        r"haemoptysis|hemoptysis",
    ],
    "vomiting blood": [
        r"(?:vomit(?:ing|ed|s)?|throw(?:ing)? up|threw up) (?:up )?blood",
        r"blood in (?:my |his |her |the )?vomit",
        r"haematemesis|hematemesis",
    ],
    "severe abdominal pain": [
        r"(?:severe|extreme|unbearable|excruciating|worst) (?:abdominal|stomach|belly|tummy) pain",
        r"(?:abdominal|stomach|belly|tummy) pain (?:is )?(?:severe|unbearable|excruciating)",
    ],
    "high fever with rash": [
        r"high fever (?:and|with) (?:a )?rash",
        r"rash (?:and|with) (?:a )?high fever",
    ],
}

_PATTERNS = [
    (label, re.compile(rf"\b(?:{'|'.join(phrases)})\b"))
    for label, phrases in RED_FLAGS.items()
]

# Words that negate a symptom that follows them in the same clause.
_NEGATION = re.compile(
    rf"\b(?:no|not|never|without|nor|deny|denies|denied|denying|negative for|free of|ruled out|"
    rf"(?:do|does|did|have|has|had|is|was|are|were|ca|could|would|wo){_NT}|cannot)\b"
)

# Phrases that contain a negation word but do not negate the symptom:
# "not sure if it's chest pain", "can't stop vomiting blood", "no relief".
_PSEUDO_NEGATION = re.compile(
    rf"\b(?:not sure|not certain|no idea|do{_NT} know|do not know|not only|not just|no doubt|ca{_NT} tell|"
    rf"(?:ca|could|wo|does|did){_NT} stop|cannot stop|will not stop|does not stop|not stopping|"
    rf"(?:wo|does){_NT} go away|not going away|not getting better|not improving|not helping|"
    rf"(?:does|did){_NT} help|no relief|not relieved)\b"
)

# A negation reaches only as far as its clause. A new subject ("i", "he") or
# a conjunction starts a new clause, which matters for unpunctuated speech:
# "not feeling well i have chest pain".
_CLAUSE_BREAK = re.compile(
    r"[.;:!?\n]|\b(?:and|but|however|although|though|except|yet|now|so|"
    r"i|i'm|im|he|she|they|we|you|it|it's|its)\b"
)

# A negation carries across commas only through a list joined by "or"/"nor":
# "denies chest pain, breathlessness or fainting". Without one, a comma ends
# it, so "no fever, chest pain since morning" is still flagged.
_LIST_JOINER = re.compile(r"\b(?:or|nor)\b")

# "I've never had chest pain like this" is a symptom, not a denial.
_NEGATION_OVERRIDE = re.compile(
    r"^[^.;!?\n]*\b(?:like this|this (?:bad|severe|strong|intense)|until (?:now|today)|"
    r"till (?:now|today)|before (?:now|today))\b"
)

_MAX_WORDS_AFTER_NEGATION = 5


def _normalise(text: str) -> str:
    text = text.lower().replace("\u2019", "'").replace("\u2018", "'")
    return re.sub(r"[ \t]+", " ", text)


def _mask_pseudo_negations(text: str) -> str:
    """Blanks out pseudo-negations, keeping every index in place."""
    return _PSEUDO_NEGATION.sub(lambda m: " " * len(m.group()), text)


def _is_negated(masked: str, start: int, end: int) -> bool:
    before = masked[:start]
    breaks = list(_CLAUSE_BREAK.finditer(before))
    clause_start = breaks[-1].end() if breaks else 0
    clause = before[clause_start:]

    cues = list(_NEGATION.finditer(clause))
    if not cues:
        return False
    scope = clause[cues[-1].end():]
    if len(scope.split()) > _MAX_WORDS_AFTER_NEGATION:
        return False
    if "," in scope:
        following = _CLAUSE_BREAK.search(masked, end)
        list_text = masked[clause_start + cues[-1].end():following.start() if following else len(masked)]
        if not _LIST_JOINER.search(list_text):
            return False
    return not _NEGATION_OVERRIDE.match(masked[end:])


class ClinicalEngine:
    def find_red_flags(self, transcript: str) -> list[str]:
        """Labels of the red flags the transcript reports, in RED_FLAGS order."""
        text = _normalise(transcript)
        masked = _mask_pseudo_negations(text)
        found = []
        for label, pattern in _PATTERNS:
            if any(not _is_negated(masked, m.start(), m.end()) for m in pattern.finditer(text)):
                found.append(label)
        return found

    def evaluate_emergency(self, transcript: str) -> EmergencyResult:
        """
        Screens the transcript for red-flag emergency symptoms.
        Returns EmergencyResult with is_emergency flag and details.
        """
        flags = self.find_red_flags(transcript)
        if flags:
            logger.warning("EMERGENCY DETECTED: %s", flags)
            return EmergencyResult(
                is_emergency=True,
                flagged_reason=f"Critical symptoms detected: {', '.join(flags)}",
                action="STOP automated intake, alert hospital staff, initiate human assessment.",
            )

        return EmergencyResult(
            is_emergency=False,
            flagged_reason=None,
            action="Proceed with normal clinical handoff.",
        )


clinical_engine = ClinicalEngine()
