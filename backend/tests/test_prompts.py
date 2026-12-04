from app.tutor.prompts import load_system_prompt


def test_system_prompt_is_the_skill_without_frontmatter():
    prompt = load_system_prompt()
    assert prompt.startswith("# Socratic Tutor")
    assert "## Leveling rules" in prompt or "### Leveling rules" in prompt
    assert not prompt.startswith("---")


def test_frontmatter_strip(tmp_path):
    p = tmp_path / "s.md"
    p.write_text('---\nname: "x"\n---\n\n# Body\n', encoding="utf-8")
    assert load_system_prompt(p) == "# Body\n"
