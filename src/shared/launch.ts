// A request from outside the app to start a review, or to add to one: command line flags or a `codediff://review` link.
// Everything that the New review dialog holds can be given.
//
//   --id=<id>        The ID of the review. `--review` is the same flag.
//   --title=<text>   The title of the review.
//   --remote-change=<url>  A change request URL. Repeat it for more. (`--mr` and `--pr` work too.)
//   --local-change=<line>  A local change: `<folder>`, `<folder>#<branch>` or `<folder>#<base>..<branch>`, with `?wip` at the end for the uncommitted work.
//   --issue=<key>    A Jira issue key or URL. Repeat it for more.
//   --spec=<path>    A spec file (.md, .txt, .html) with an issue in it. Repeat it for more. `--file` is the same flag.
//
//   "Code Diff Tool.exe" --id=PROJ-1 --title=Card --remote-change=<url> --local-change=/work/api#main..feature --issue=PROJ-2 --spec=/docs/spec.md
//   codediff://review?id=PROJ-1&title=Card&remote-change=<url>&local-change=<line>&issue=PROJ-2&spec=<path>
//
// Use the `--flag=value` form: Chromium moves switches in front of the other arguments when it hands a second start to a
// running app, which separates a `--remote-change` from the value after it.
//
// When a review with this ID exists, the request is merged into it: the title is replaced when the request has one, and the
// changes, the local changes, the issues and the spec files are added to what the review holds, each as a distinct list.
// When none exists, the request fills in the New review form and runs the check.
//
// The request never makes or changes a review by itself. The reviewer presses Create, or confirms the merge, so a link from
// another program never posts anything.

import { ID_MAX, TITLE_MAX } from './review'

/** What the arguments of a start say. The spec files are paths here. */
export interface LaunchArgs {
  id: string
  title: string
  /** Change request URLs and local change lines, in the order given. */
  mrs: string[]
  issues: string[]
  specs: string[]
}

/** What the window gets. The main process turned the spec file paths into a one-time token, so the page never holds a path. */
export interface LaunchRequest {
  id: string
  title: string
  mrs: string[]
  issues: string[]
  specs: { pick: string; names: string[] } | null
  /** The slug of the existing review to add to. The window sets it when the ID matches a review. */
  review: string
}

export const PROTOCOL = 'codediff'
const MAX_ITEMS = 50
const MAX_LEN = 2000

const clean = (v: string): string => v.trim().slice(0, MAX_LEN)
const distinct = (list: string[]): string[] => [...new Set(list)]

function build(a: { id: string[]; title: string[]; mrs: string[]; issues: string[]; specs: string[] }): LaunchArgs | null {
  const list = (v: string[]): string[] => distinct(v.map(clean).filter(Boolean)).slice(0, MAX_ITEMS)
  const out: LaunchArgs = {
    // The last ID and the last title win.
    id: clean(a.id.at(-1) ?? '').slice(0, ID_MAX),
    title: clean(a.title.at(-1) ?? '').slice(0, TITLE_MAX),
    mrs: list(a.mrs),
    issues: list(a.issues),
    specs: list(a.specs)
  }
  return out.id || out.mrs.length > 0 || out.issues.length > 0 || out.specs.length > 0 ? out : null
}

const FLAGS: Record<string, 'id' | 'title' | 'mrs' | 'issues' | 'specs'> = {
  id: 'id',
  review: 'id',
  title: 'title',
  'remote-change': 'mrs',
  'local-change': 'mrs',
  // The first name of the flag, kept so that callers written for it still work.
  mr: 'mrs',
  pr: 'mrs',
  issue: 'issues',
  spec: 'specs',
  file: 'specs'
}

function fromLink(link: string): LaunchArgs | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  // `new` is the first name of the link, kept so that links written for it still work.
  if (url.protocol !== `${PROTOCOL}:` || (url.hostname !== 'review' && url.hostname !== 'new')) return null
  const a = { id: [] as string[], title: [] as string[], mrs: [] as string[], issues: [] as string[], specs: [] as string[] }
  for (const [name, value] of url.searchParams) {
    const field = FLAGS[name]
    if (field) a[field].push(value)
  }
  return build(a)
}

/** Read a launch request from the arguments of a process start. Returns null when the arguments hold none. */
export function parseLaunchRequest(argv: string[]): LaunchArgs | null {
  const a = { id: [] as string[], title: [] as string[], mrs: [] as string[], issues: [] as string[], specs: [] as string[] }
  for (let n = 0; n < argv.length; n++) {
    const arg = argv[n]
    if (arg.startsWith(`${PROTOCOL}:`)) {
      const r = fromLink(arg)
      if (r) return r
      continue
    }
    const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(arg)
    const field = m ? FLAGS[m[1]] : undefined
    if (!m || !field) continue
    if (m[2] !== undefined) a[field].push(m[2])
    else if (argv[n + 1] !== undefined) a[field].push(argv[++n])
  }
  return build(a)
}
