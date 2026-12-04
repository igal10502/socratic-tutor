"""Load the tutor's system prompt from backend/prompts/socratic_tutor.md.

The tutor's behaviour lives only in that file (a copy of the socratic-tutor
SKILL.md), so the skill can be updated without code changes (spec 10.1).
"""

from pathlib import Path

from app.config import get_settings


def _strip_frontmatter(text: str) -> str:
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end != -1:
            return text[end + 4 :].lstrip("\n")
    return text


def load_system_prompt(path: Path | None = None) -> str:
    path = path or get_settings().prompt_path
    return _strip_frontmatter(path.read_text(encoding="utf-8"))
