// The control interface: what an outside tool (an MCP client such as Claude Code) can ask the open app to do.
// This file has no dependency on Electron, Node or the DOM, because the app, the MCP bridge and the tests all use it.

/** The tools. Every tool works on the open window: the review, the tab and the file that the reviewer sees now. */
export interface ToolDef {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false }
  /** True when the tool only reads, so a client can allow it without asking. */
  readOnly: boolean
}

const noArgs = { type: 'object', properties: {}, additionalProperties: false } as const

export const TOOLS: ToolDef[] = [
  {
    name: 'get_state',
    description:
      'Describes what the open Code Diff Tool window shows now: the screen, the open review with its changes, the open tab, the open file and the viewed progress. Call it first. Every other tool works on this state.',
    inputSchema: noArgs,
    readOnly: true
  },
  {
    name: 'list_commits',
    description:
      'Lists the commits of the changes in the open review, oldest first, with their date, author and subject, the number of their files and how many of those files are marked as viewed. Use `mr` to list one change only.',
    inputSchema: {
      type: 'object',
      properties: { mr: { type: 'string', description: 'The key of one change, as get_state gives it. Leave out for every change.' } },
      additionalProperties: false
    },
    readOnly: true
  },
  {
    name: 'set_commit_viewed',
    description:
      'Marks a commit as viewed, or takes the mark away, for every file that the commit changed in the open review. The mark is saved with the other Viewed marks of the app, so it shows in every review that holds the commit.',
    inputSchema: {
      type: 'object',
      properties: {
        sha: { type: 'string', description: 'The full commit hash, or a prefix of at least 7 characters, as list_commits gives it.' },
        viewed: { type: 'boolean', description: 'True (the default) marks the commit. False takes the mark away.' },
        mr: { type: 'string', description: 'Limit the mark to one change. Leave out for every change that holds the commit.' }
      },
      required: ['sha'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: false
  },
  {
    name: 'set_commits_viewed',
    description:
      'Marks every commit in a range of time as viewed, or takes the marks away, in one call. `before` takes the commits dated before a day, and `after` takes the commits from a day on. Give one of them, or both. A day such as 2026-12-01 means the start of that day on this computer, so before 2026-12-01 does not include that day. The date is the author date of the commit. Uncommitted work is never included.',
    inputSchema: {
      type: 'object',
      properties: {
        before: { type: 'string', description: 'A day (2026-12-01) or a time (2026-12-01T09:30:00Z). Takes the commits dated before it.' },
        after: { type: 'string', description: 'A day or a time. Takes the commits dated at or after it.' },
        viewed: { type: 'boolean', description: 'True (the default) marks the commits. False takes the marks away.' },
        mr: { type: 'string', description: 'Limit the mark to one change.' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'set_file_viewed',
    description:
      'Marks a file as viewed, or takes the mark away. It marks every commit that changed the file. With no `path`, it uses the file that is open in the window now.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The path of the file in the new tree. Leave out to use the open file.' },
        viewed: { type: 'boolean', description: 'True (the default) marks the file. False takes the mark away.' },
        mr: { type: 'string', description: 'The key of the change that holds the file. Needed only when more than one change changes the same path.' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'set_files_viewed',
    description:
      'Marks many files as viewed, or takes the marks away, in one call, with all the commits of each file. Pick the files by paths, status, kinds or path_contains. When more than one is given, a file must match all of them. For a rule that the app cannot know, such as files that hold only an interface, read the diffs, then pass the paths. It refuses a call that names no file, unless all is true. It changes only your Viewed marks.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Exact paths.' },
        status: { type: 'array', items: { type: 'string' }, description: 'new, modified, deleted or renamed.' },
        kinds: { type: 'array', items: { type: 'string' }, description: 'code, tests, config, docs, images or binary.' },
        path_contains: { type: 'string', description: 'Files whose path has this text, ignoring capitals.' },
        mr: { type: 'string', description: 'Limit to one change, by its key.' },
        all: { type: 'boolean', description: 'True picks every file.' },
        viewed: { type: 'boolean', description: 'False takes the marks away. The default is true.' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'add_draft_comments',
    description:
      'Saves many draft comments in one call, each as add_draft_comment does. Every comment is checked first, and when one is wrong, none is saved and the answer names it. They are drafts. They are not posted.',
    inputSchema: {
      type: 'object',
      properties: {
        comments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              body: { type: 'string' },
              path: { type: 'string' },
              line: { type: 'number' },
              side: { type: 'string', enum: ['new', 'old'] },
              mr: { type: 'string' }
            },
            required: ['body'],
            additionalProperties: false
          }
        }
      },
      required: ['comments'],
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'delete_drafts',
    description: 'Deletes many of your drafts in one call, by id, or all of them with all:true. It never touches a posted comment.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Ids of drafts, from list_threads.' },
        all: { type: 'boolean', description: 'True deletes every draft of the open review.' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'set_file_filters',
    description:
      'Changes the filters of the file tree on the Diff tab of the open review: the search text and the Status, Type, Comments and Show only buttons. A field that is left out stays as it is. A list holds the buttons that are on, and an empty list turns the group off. clear:true turns every filter off first.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The text of the file search box. An empty text clears it.' },
        statuses: { type: 'array', items: { type: 'string' }, description: 'new, modified or deleted.' },
        kinds: { type: 'array', items: { type: 'string' }, description: 'code, tests, config, docs, images or binary.' },
        comments: { type: 'array', items: { type: 'string' }, description: 'open, resolved or notes.' },
        unviewed_only: { type: 'boolean', description: 'The Unviewed button of Show only.' },
        commented_only: { type: 'boolean', description: 'The Commented button of Show only.' },
        clear: { type: 'boolean' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'set_change_filters',
    description:
      'Changes the pills of the Owned by me or the I am the reviewer list on the Home screen, and shows that tab. A list holds the pills that are on, the others go off, and an empty list turns the group off, which filters nothing. A list that is left out stays as it is. It works from any screen.',
    inputSchema: {
      type: 'object',
      properties: {
        list: { type: 'string', enum: ['owned', 'reviewer'] },
        states: { type: 'array', items: { type: 'string' }, description: 'draft, open, merged or closed.' },
        approvals: { type: 'array', items: { type: 'string' }, description: 'approved_by_me, approved_by_others or not_approved.' },
        updated: { type: 'array', items: { type: 'string' }, description: 'today, past_few_days or older.' },
        show: { type: 'boolean', description: 'False changes the filters and leaves the window where it is. The default is true.' }
      },
      required: ['list'],
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'list_reviews',
    description:
      'Lists the reviews of the app, with their ID, title, changes and issues. It works on any screen, with no review open. Use it to find the review that a person names.',
    inputSchema: noArgs,
    readOnly: true
  },
  {
    name: 'open_review',
    description: 'Opens a review in the window, from any screen. Name it by its ID, its folder name or a part of its ID or title.',
    inputSchema: {
      type: 'object',
      properties: { review: { type: 'string', description: 'The review, as list_reviews gives it.' } },
      required: ['review'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: false
  },
  {
    name: 'add_to_review',
    description:
      'Adds changes and issues to an existing review. What the review holds stays, and nothing is added twice. A change is a GitLab merge request or GitHub pull request (change_urls), or a local branch of a repository on this computer (local_changes). To pin a local branch, give its name. With only the folder, the review follows whichever branch is checked out in it when the review is built, so it changes if the folder switches branch. The review is saved, not posted anywhere. If that review is open, it is rebuilt at once. Without a review it uses the open one.',
    inputSchema: {
      type: 'object',
      properties: {
        review: { type: 'string', description: 'The review. Leave out to use the review that is open.' },
        change_urls: { type: 'array', items: { type: 'string' }, description: 'Addresses of merge requests or pull requests.' },
        local_changes: {
          type: 'array',
          description: 'Local branches to review.',
          items: {
            type: 'object',
            properties: {
              folder: { type: 'string', description: 'The full path of a repository or one of its worktrees, on this computer.' },
              branch: {
                type: 'string',
                description: 'The branch. Give it to pin the branch. Leave out to follow the branch that is checked out in the folder when the review is built.'
              },
              base: { type: 'string', description: 'The branch to compare with. Leave out for the default branch of the repository. Needs a branch.' },
              uncommitted: { type: 'boolean', description: 'True also adds the uncommitted work of the folder. The default is false.' }
            },
            required: ['folder'],
            additionalProperties: false
          }
        },
        issues: { type: 'array', items: { type: 'string' }, description: 'Jira issue keys or addresses.' },
        open: { type: 'boolean', description: 'True opens the review in the window afterwards. The default is false, so the window stays where it is.' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'create_review',
    description:
      'Creates a new review from changes and issues, as the Start review form does. It needs at least one change. The ID must be new. It is saved, not posted anywhere. A change with no local clone is listed as skipped, and the answer says so.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The ID of the review, at most 50 characters. Leave out to use the first issue key, or else the first change.' },
        title: { type: 'string', description: 'An optional title.' },
        change_urls: { type: 'array', items: { type: 'string' }, description: 'Addresses of merge requests or pull requests.' },
        local_changes: {
          type: 'array',
          description: 'Local branches to review.',
          items: {
            type: 'object',
            properties: {
              folder: { type: 'string', description: 'The full path of a repository or one of its worktrees, on this computer.' },
              branch: {
                type: 'string',
                description: 'The branch. Give it to pin the branch. Leave out to follow the branch that is checked out in the folder when the review is built.'
              },
              base: { type: 'string', description: 'The branch to compare with. Leave out for the default branch of the repository. Needs a branch.' },
              uncommitted: { type: 'boolean', description: 'True also adds the uncommitted work of the folder. The default is false.' }
            },
            required: ['folder'],
            additionalProperties: false
          }
        },
        issues: { type: 'array', items: { type: 'string' }, description: 'Jira issue keys or addresses.' },
        open: { type: 'boolean', description: 'True opens the review in the window afterwards. The default is false.' }
      },
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: 'list_files',
    description:
      'Lists the changed files of the open review with their status, added and removed lines, whether they are viewed, and their open threads and drafts. Use unviewed_only to see what is left to review.',
    inputSchema: {
      type: 'object',
      properties: {
        unviewed_only: { type: 'boolean', description: 'True keeps only the files that are not viewed yet.' },
        mr: { type: 'string', description: 'Limit the list to one change.' }
      },
      additionalProperties: false
    },
    readOnly: true
  },
  {
    name: 'get_diff',
    description:
      'Reads the diff of one changed file as text. Each line has its number in the new file (NEW) and in the old file (OLD), then + for added, - for removed or a space for unchanged. Take line numbers for comments from these columns. The level `code` hides blank lines, white space, imports and comments. Use `all` for the exact diff of git.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The path of the file, as list_files gives it.' },
        mr: { type: 'string', description: 'The change, when more than one change changes the path.' },
        level: { type: 'string', enum: ['code', 'mechanical', 'all'], description: 'How much noise to hide. The default is code.' }
      },
      required: ['path'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: true
  },
  {
    name: 'get_file',
    description:
      'Reads the whole new version of a changed file, or a part of it, with line numbers. Use it to read the code around a change. It gives at most 1500 lines at a time, so use from and to for a long file.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The path of the file, as list_files gives it.' },
        mr: { type: 'string', description: 'The change, when more than one change changes the path.' },
        from: { type: 'number', description: 'The first line to read, starting at 1. The default is 1.' },
        to: { type: 'number', description: 'The last line to read.' }
      },
      required: ['path'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: true
  },
  {
    name: 'list_threads',
    description:
      "Lists the comment threads on the forge and the reviewer's own drafts, for one file or for the whole review. Read them before you comment, so you do not repeat what someone said. The default state is open.",
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Only the threads on this file.' },
        mr: { type: 'string', description: 'Only the threads of this change.' },
        state: { type: 'string', enum: ['open', 'resolved', 'all'], description: 'The default is open. Drafts show with open and all.' }
      },
      additionalProperties: false
    },
    readOnly: true
  },
  {
    name: 'add_draft_comment',
    description:
      'Saves a draft comment in the review. A draft is NOT posted to GitLab or GitHub: the reviewer reads it in the app and posts it or deletes it. With no path it is a comment on the whole change, with a path it is on the file, and with a line it is on that line. The line must be one that get_diff shows.',
    inputSchema: {
      type: 'object',
      properties: {
        body: { type: 'string', description: 'The text of the comment, in Markdown.' },
        path: { type: 'string', description: 'The file. Leave out for a comment on the whole change.' },
        line: { type: 'number', description: 'The line number from get_diff. Needs a path.' },
        side: {
          type: 'string',
          enum: ['new', 'old'],
          description: 'new (the default) uses the NEW column of get_diff. old uses the OLD column, for a removed line.'
        },
        mr: { type: 'string', description: 'The change. Needed only when the path or the review has more than one.' }
      },
      required: ['body'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: false
  },
  {
    name: 'delete_draft',
    description: "Deletes one of the reviewer's drafts, by the id that add_draft_comment or list_threads gives. It never touches a posted comment.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The id of the draft.' } },
      required: ['id'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: false
  },
  {
    name: 'open_file',
    description:
      'Moves the window to a file, on the Diff tab, and scrolls to a line when one is given. Use it to show the reviewer what you are talking about.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The file to show.' },
        line: { type: 'number', description: 'A line of the new file to scroll to.' },
        mr: { type: 'string', description: 'The change, when more than one change changes the path.' }
      },
      required: ['path'],
      additionalProperties: false
    } as ToolDef['inputSchema'],
    readOnly: false
  }
]

export const toolByName = (name: string): ToolDef | undefined => TOOLS.find((t) => t.name === name)

// ---- The socket protocol between the MCP bridge and the app (one JSON object for each line) ----

export interface ControlRequest {
  id: number
  token: string
  tool: string
  args: Record<string, unknown>
}

export type ControlResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string }

/** What the app writes to its data folder when the control interface is on, so the bridge can find the running app. */
export interface ControlInfo {
  /** The socket path on macOS and Linux, or the pipe name on Windows. */
  endpoint: string
  token: string
  pid: number
}

/** The name of the data folder of the app, which Electron takes from `productName` in package.json. The bridge cannot ask Electron, so it builds the path with this name. */
export const APP_DATA_NAME = 'Code Diff Tool'
export const CONTROL_FILE = 'control.json'

export function parseControlInfo(text: string): ControlInfo | null {
  try {
    const v = JSON.parse(text) as Partial<ControlInfo>
    if (typeof v.endpoint === 'string' && typeof v.token === 'string' && typeof v.pid === 'number') return { endpoint: v.endpoint, token: v.token, pid: v.pid }
  } catch {
    /* not JSON */
  }
  return null
}

// ---- Prompts: a client can offer these as slash commands, such as /mcp__codediff__review in Claude Code ----

export interface PromptDef {
  name: string
  description: string
  arguments: { name: string; description: string; required: boolean }[]
  text(args: Record<string, unknown>): string
}

export const PROMPTS: PromptDef[] = [
  {
    name: 'review',
    description: 'Review the change that is open in Code Diff Tool: read the diffs, leave draft comments and mark files as viewed.',
    arguments: [{ name: 'focus', description: 'What to look at most, for example "security" or "error handling". Optional.', required: false }],
    text: (args) =>
      [
        'Review the change that is open in Code Diff Tool. Use the codediff tools. They work on the window the reviewer sees now.',
        '',
        '1. Call get_state to see the review, its changes and its progress. If no review is open, say so and stop.',
        '2. Call list_files with unviewed_only to see what is left. Start with the files that carry the most risk, not the order of the list.',
        '3. For each file: call list_threads with its path so you do not repeat what is said, then get_diff. Call get_file when you need the code around a change. Call open_file so the reviewer sees the file you are on.',
        '4. When you find a real problem, call add_draft_comment on the line, with the line number from get_diff. Say what is wrong, why it matters and what to do. Write no comment for style or taste, and no praise. Never claim a bug you did not verify in the code.',
        '5. After you finish a file, call set_file_viewed.',
        '6. At the end, answer with the findings in order of importance, and what you left unreviewed and why.',
        '',
        'Drafts are not posted. The reviewer reads them in the app and decides. Do not try to post, approve or submit.',
        typeof args['focus'] === 'string' && args['focus'].trim() !== '' ? `\nFocus most on: ${args['focus'].trim()}.` : ''
      ].join('\n')
  }
]

// ---- MCP over JSON-RPC 2.0 ----

const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

type Rpc = { jsonrpc: '2.0'; id?: number | string | null; method?: string; params?: Record<string, unknown> }

const reply = (id: Rpc['id'], result: unknown): object => ({ jsonrpc: '2.0', id: id ?? null, result })
const fail = (id: Rpc['id'], code: number, message: string): object => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

/**
 * Answers one JSON-RPC message of an MCP client. `call` runs a tool in the app. Returns null for a notification, which has no answer.
 * A tool that fails gives a normal answer with `isError`, as the protocol says, so the model can read the reason and go on.
 */
export async function handleRpc(message: unknown, call: (tool: string, args: Record<string, unknown>) => Promise<unknown>): Promise<object | null> {
  if (typeof message !== 'object' || message === null) return fail(null, -32600, 'Invalid request')
  const m = message as Rpc
  const isNotification = m.id === undefined
  if (typeof m.method !== 'string') return isNotification ? null : fail(m.id, -32600, 'Invalid request')
  switch (m.method) {
    case 'initialize': {
      const asked = typeof m.params?.['protocolVersion'] === 'string' ? m.params['protocolVersion'] : ''
      return reply(m.id, {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'code-diff-tool', version: '0.1.0' },
        instructions:
          'Controls the open Code Diff Tool window. Every tool works on what the window shows now. Call get_state first. The app must be running with the control interface on.'
      })
    }
    case 'prompts/list':
      return reply(m.id, { prompts: PROMPTS.map((p) => ({ name: p.name, description: p.description, arguments: p.arguments })) })
    case 'prompts/get': {
      const name = m.params?.['name']
      const prompt = PROMPTS.find((p) => p.name === name)
      if (!prompt) return fail(m.id, -32602, `Unknown prompt: ${String(name)}`)
      const given = (m.params?.['arguments'] ?? {}) as Record<string, unknown>
      return reply(m.id, { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: prompt.text(given) } }] })
    }
    case 'ping':
      return reply(m.id, {})
    case 'tools/list':
      return reply(m.id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.readOnly, openWorldHint: false }
        }))
      })
    case 'tools/call': {
      const name = m.params?.['name']
      const tool = typeof name === 'string' ? toolByName(name) : undefined
      if (!tool) return fail(m.id, -32602, `Unknown tool: ${String(name)}`)
      const args = (m.params?.['arguments'] ?? {}) as Record<string, unknown>
      try {
        const result = await call(tool.name, args)
        return reply(m.id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] })
      } catch (e) {
        return reply(m.id, { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true })
      }
    }
    default:
      // Notifications such as `notifications/initialized` need no answer. An unknown request does.
      return isNotification ? null : fail(m.id, -32601, `Method not found: ${m.method}`)
  }
}
