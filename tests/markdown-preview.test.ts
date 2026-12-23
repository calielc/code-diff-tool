import { describe, expect, it } from 'vitest'
import { fenceFrontMatter, isMarkdownPath } from '../src/shared/markdown-preview'

describe('markdown preview', () => {
  it('knows a Markdown file by its extension', () => {
    expect(['README.md', 'docs/a.MARKDOWN', 'x.mdown', 'x.mkd'].every(isMarkdownPath)).toBe(true)
    expect(['a.ts', 'a.mdx', 'md', 'a.md.bak'].some(isMarkdownPath)).toBe(false)
  })
  it('turns front matter at the top into a code block', () => {
    expect(fenceFrontMatter('---\nname: x\n---\n# T')).toBe('~~~~yaml\nname: x\n~~~~\n# T')
    expect(fenceFrontMatter('---\r\nname: x\r\n---\r\n# T')).toBe('~~~~yaml\nname: x\n~~~~\r\n# T')
  })
  it('leaves a rule inside the file alone', () => {
    expect(fenceFrontMatter('# T\n\n---\ntext\n---\n')).toBe('# T\n\n---\ntext\n---\n')
  })
})
