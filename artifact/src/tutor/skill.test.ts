import { describe, expect, it } from 'vitest'
import { SKILL_TEXT, stripFrontmatter } from './skill.ts'

describe('stripFrontmatter (port of backend _strip_frontmatter)', () => {
  it('removes a leading YAML block and the blank lines after it', () => {
    expect(stripFrontmatter('---\nname: x\n---\n\n# Title\nbody')).toBe('# Title\nbody')
  })

  it('leaves text without frontmatter alone', () => {
    expect(stripFrontmatter('# Title\n---\nmore')).toBe('# Title\n---\nmore')
  })

  it('leaves an unterminated block alone', () => {
    expect(stripFrontmatter('---\nname: x\n')).toBe('---\nname: x\n')
  })
})

describe('SKILL_TEXT', () => {
  it('is the socratic-tutor skill from backend/prompts, without frontmatter', () => {
    expect(SKILL_TEXT.startsWith('# Socratic Tutor')).toBe(true)
    expect(SKILL_TEXT).not.toMatch(/^name:/m)
    expect(SKILL_TEXT.length).toBeGreaterThan(1000)
  })
})
