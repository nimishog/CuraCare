from app.core.logsafe import clean


def test_clean_removes_line_breaks_and_control_characters():
    assert clean("s1\r\nFORGED log line\x07") == "s1  FORGED log line"


def test_clean_caps_length_and_accepts_any_value():
    assert len(clean("a" * 1000)) == 200
    assert clean(42) == "42"
