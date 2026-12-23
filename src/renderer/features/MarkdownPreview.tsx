import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fenceFrontMatter } from '@shared/markdown-preview'
import { languageForFence } from '@shared/syntax-language'
import { api } from '../api'
import { CodeBlock } from '../highlight/Code'

const COMPONENTS: Components = {
  // Only http and https links work, and they open in the system browser. Other links would leave the app page.
  a: ({ href, title, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <a href={href} title={title ?? href} onClick={(e) => (e.preventDefault(), void api.system.openExternal(href))}>
        {children}
      </a>
    ) : (
      <span className="mdlink" title={href}>
        {children}
      </span>
    ),
  // No picture is read, from the repository or from the network
  img: ({ alt, src }) => (
    <span className="mdimg" title={typeof src === 'string' ? src : undefined}>
      Picture: {alt || 'no description'}
    </span>
  ),
  pre: ({ children }) => <pre className="codeblock">{children}</pre>,
  code: ({ className, children }) => {
    const text = String(children ?? '')
    const fence = /language-(\S+)/.exec(className ?? '')?.[1]
    if (!fence) return <code>{children}</code>
    return <code className={className}>{<CodeBlock text={text.replace(/\n$/, '')} lang={languageForFence(fence)} />}</code>
  }
}

/**
 * The new text of a Markdown file, drawn as React elements. Raw HTML in the file is not drawn as HTML,
 * because the file comes from the change of another person.
 */
export const MarkdownPreview = memo(function MarkdownPreview({ source }: { source: string }): React.JSX.Element {
  return (
    <div className="mdpreview" data-testid="md-preview">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {fenceFrontMatter(source)}
      </ReactMarkdown>
    </div>
  )
})
