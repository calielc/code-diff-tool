/** The rules of the rendered preview of a Markdown file. */
const MARKDOWN = /\.(md|markdown|mdown|mkd)$/i

export const isMarkdownPath = (path: string): boolean => MARKDOWN.test(path)

/** A front matter block at the top of a file becomes a code block, so it is not drawn as a rule and a heading. */
export function fenceFrontMatter(source: string): string {
  return source.replace(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?=\r?\n|$)/, (_, body: string) => '~~~~yaml\n' + body + '\n~~~~')
}
