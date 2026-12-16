"""Log-injection protection: values from requests go into log lines only through clean()."""


def clean(value: object, limit: int = 200) -> str:
    """One line: newlines and other control characters removed, length capped."""
    text = str(value).replace("\r", " ").replace("\n", " ")
    return "".join(ch for ch in text if ch.isprintable())[:limit]
