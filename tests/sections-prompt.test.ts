import { describe, expect, it } from 'vitest'
import { LIMITS, MAX_AI_SECTIONS, MAX_SECTIONS_TOTAL, SECTIONS_PROMPT, SECTIONS_PROMPT_VERSION, relaxJson } from '../src/shared/sections'

/** The JSON example that the prompt shows to the tool. */
function example(): Record<string, unknown> {
  const block = /```jsonc\n([\s\S]*?)\n```/.exec(SECTIONS_PROMPT)![1]
  return JSON.parse(relaxJson(block))
}

describe('the prompt of the Summarised page', () => {
  it('shows an example that has the shape of the document', () => {
    const doc = example() as { summary: string; sections: Record<string, unknown>[]; restText: string }
    expect(Object.keys(doc).sort()).toEqual(['restText', 'sections', 'summary'])
    expect(Object.keys(doc.sections[0]).sort()).toEqual(['id', 'mirrors', 'snippets', 'text', 'title'])
    expect(doc.sections[0].title as string).not.toMatch(/Everything else/i)
    expect((doc.sections[0].title as string).length).toBeLessThanOrEqual(LIMITS.title)
  })
  it('states the hard limit of sections with the real numbers', () => {
    expect(SECTIONS_PROMPT).toContain(`at most ${MAX_AI_SECTIONS} sections`)
    expect(SECTIONS_PROMPT).toContain(`${MAX_SECTIONS_TOTAL}th`)
    expect(SECTIONS_PROMPT).toContain(`never more than ${MAX_AI_SECTIONS}`)
  })
  it('keeps the rules that the checker enforces', () => {
    for (const rule of ['`.diff` file', '`"side": "old"`', 'A snippet holds at most 120 lines', '1 to 12 snippets', 'exactly as written', 'tight ranges'])
      expect(SECTIONS_PROMPT, rule).toContain(rule)
  })
  it('asks for what to look at, what to check, what is missing and what to leave to the app', () => {
    for (const rule of [
      'One section for one decision or one risk',
      'a claim about behaviour',
      'what to check',
      'Look for what is missing',
      'Several MRs',
      'The app finds boilerplate and repeated edits by itself',
      'Leave `restText` out'
    ])
      expect(SECTIONS_PROMPT, rule).toContain(rule)
  })
  it('has a version after the one of the first prompt, so saved pages are written again', () => {
    expect(SECTIONS_PROMPT_VERSION).toBeGreaterThanOrEqual(4)
  })
})
