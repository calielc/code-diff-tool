import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The boundaries: the AI tool, the open session, the skills and the markdown of the context. The storage and the checker of the answer are real.
const world = vi.hoisted(() => ({
  session: null as unknown,
  askCalls: [] as { prompt: string; resume: boolean }[],
  // Each entry is one answer: lines to yield, or a function for a tool that waits.
  script: [] as (string[] | ((signal: AbortSignal) => AsyncGenerator<string>))[],
  llmState: 'ok' as 'ok' | 'missing',
  resume: true
}))

vi.mock('../src/main/services/session', () => ({ sessionOf: () => world.session }))
vi.mock('../src/main/services/skills', () => ({
  listSkills: async () => [
    { id: 'p/review-code', name: 'review-code', plugin: 'p', description: '', model: null, default: true, folder: null, text: 'Review the code.' }
  ],
  readPicks: async () => ({ skill: null, model: null, acModel: null, acEffort: null })
}))
vi.mock('../src/main/services/app-state', () => ({ readAppState: async () => ({}) }))
vi.mock('../src/main/services/context', () => ({ threadsMarkdown: () => 'threads', claudeDraftsMarkdown: () => 'drafts' }))
vi.mock('../src/main/processes/llm', () => ({
  toolName: () => 'Claude Code',
  missingMessage: () => 'Claude Code is missing.',
  llmState: async () => world.llmState,
  capabilities: () => ({ resume: world.resume }),
  ask: (input: { prompt: string; resume: boolean }, signal: AbortSignal) => {
    world.askCalls.push({ prompt: input.prompt, resume: input.resume })
    const next = world.script.shift() ?? []
    if (typeof next === 'function') return next(signal)
    return (async function* () {
      for (const line of next) yield line
    })()
  }
}))

const runs = await import('../src/main/services/ai-runs')

const HEAD = 'a'.repeat(40)
const CTX = join('/ctx')
const result = (text: string): string => JSON.stringify({ type: 'result', result: text })
const goodAnswer = (extra: Record<string, unknown> = {}): string => result(JSON.stringify({ findings: [], checklist: [], report: 'Looks fine.', ...extra }))
const finding = JSON.stringify({
  findings: [{ mr: 'a/b!1', path: 'src/A.ts', newLine: 2, lens: 'Correctness', severity: 'blocking', body: 'Check null.' }],
  checklist: [],
  report: 'One finding.'
})

let root = ''
const makeSession = (o: Record<string, unknown> = {}): unknown => ({
  root,
  slug: 'rev',
  contextStatus: 'ready',
  contextError: null,
  issues: [],
  criteria: [],
  context: Promise.resolve({ dir: join(root, 'ctx'), repoDirs: [], notes: [] }),
  result: {
    mrs: [
      {
        key: 'a/b!1',
        snapshot: { info: { state: 'opened', diffRefs: { base: 'b'.repeat(40), start: 'c'.repeat(40), head: HEAD } } },
        files: [
          {
            path: 'src/A.ts',
            oldPath: 'src/A.ts',
            lines: ['one', 'two', 'three'],
            levels: { raw: { hunks: [[{ t: '+', o: null, n: 2, x: 'two' }]] } }
          }
        ]
      }
    ]
  },
  ...o
})

const review = { slug: 'rev', kind: 'review' as const, skill: 'p/review-code', model: 'sonnet', effort: null, withoutIssues: [] as string[] }
const recordOf = (kind = 'review'): Record<string, unknown> => JSON.parse(readFileSync(join(root, '.code-diff', 'reviews', 'rev', `${kind}-run.json`), 'utf8'))

/** Waits until the saved record of the review run no longer says running. The record is what the app keeps, so it is the end of the run. */
const settled = (kind = 'review'): Promise<void> =>
  new Promise((resolve) => {
    const off = runs.subscribeAi(() => {
      try {
        if ((recordOf(kind)['state'] as string) !== 'running') {
          off()
          resolve()
        }
      } catch {
        // the file is not there yet, or it is being replaced
      }
    })
  })

/** Starts a run and waits until it is no longer running. The listener is set first, because the fake tool answers at once. */
const runAndSettle = async (request: Parameters<typeof runs.startRun>[0]): Promise<Awaited<ReturnType<typeof runs.startRun>>> => {
  const done = settled(request.kind)
  const started = await runs.startRun(request)
  if (started.ok) await done
  return started
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codediff-ai-runs-'))
  mkdirSync(join(root, 'ctx'), { recursive: true })
  world.session = makeSession()
  world.askCalls = []
  world.script = []
  world.llmState = 'ok'
  world.resume = true
})
afterEach(async () => {
  await runs.stopAllRuns()
  rmSync(root, { recursive: true, force: true })
})

describe('shortPath', () => {
  it('cuts the context folder off the front of a path', () => {
    expect(runs.shortPath(join(CTX, 'mr1', 'diff.md'), CTX)).toBe(join('mr1', 'diff.md'))
  })

  it('shows a commit export as the short commit and the rest', () => {
    const sha = 'f'.repeat(40)
    expect(runs.shortPath(`/x/repos/heads/${sha}/src/a.ts`, CTX)).toBe(`${'f'.repeat(8)}/src/a.ts`)
    expect(runs.shortPath(`/x/repos/app/${sha}/src/a.ts`, CTX)).toBe(`x/repos/src/a.ts`.replace('x/repos', 'repos/app'))
  })

  it('leaves another path as it is', () => {
    expect(runs.shortPath('/elsewhere/file.txt', CTX)).toBe('/elsewhere/file.txt')
  })
})

describe('readLine', () => {
  const assistant = (...content: unknown[]): string => JSON.stringify({ type: 'assistant', message: { content } })

  it('ignores a line that is not JSON, and a type that holds no progress', () => {
    expect(runs.readLine('plain text', CTX)).toBeNull()
    expect(runs.readLine('{ broken', CTX)).toBeNull()
    expect(runs.readLine(JSON.stringify({ type: 'system' }), CTX)).toBeNull()
    expect(runs.readLine(JSON.stringify({ type: 'assistant', message: {} }), CTX)).toBeNull()
  })

  it('gives the answer of a result line', () => {
    expect(runs.readLine(result('the answer'), CTX)).toEqual({ reads: 0, agents: 0, step: null, result: 'the answer' })
    expect(runs.readLine(JSON.stringify({ type: 'result' }), CTX)?.result).toBe('')
  })

  it('throws for an error result, and names the tool', () => {
    expect(() => runs.readLine(JSON.stringify({ type: 'result', is_error: true, result: 'rate limited' }), CTX)).toThrow(
      'Claude Code answered with an error: rate limited'
    )
  })

  it('counts a read and says which file', () => {
    const p = runs.readLine(assistant({ type: 'tool_use', name: 'Read', input: { file_path: join(CTX, 'mr1', 'diff.md') } }), CTX)
    expect(p).toMatchObject({ reads: 1, step: `Claude read ${join('mr1', 'diff.md')}` })
  })

  it('describes a search and a listing, with the folder when there is one', () => {
    expect(runs.readLine(assistant({ type: 'tool_use', name: 'Grep', input: { pattern: 'TODO' } }), CTX)?.step).toBe('Claude searched for TODO')
    expect(runs.readLine(assistant({ type: 'tool_use', name: 'Grep', input: { pattern: 'TODO', path: join(CTX, 'mr1') } }), CTX)?.step).toBe(
      `Claude searched for TODO in mr1`
    )
    expect(runs.readLine(assistant({ type: 'tool_use', name: 'Glob', input: { pattern: '*.ts' } }), CTX)?.step).toBe('Claude listed *.ts')
    expect(runs.readLine(assistant({ type: 'tool_use', name: 'Glob', input: { pattern: '*.ts', path: join(CTX, 'mr1') } }), CTX)?.step).toBe(
      'Claude listed *.ts in mr1'
    )
  })

  it('counts a subagent, and names who did the step', () => {
    const line = JSON.stringify({
      type: 'assistant',
      parent_tool_use_id: 'toolu_1',
      message: { content: [{ type: 'tool_use', name: 'Task', input: { description: 'check tests' } }] }
    })
    expect(runs.readLine(line, CTX)).toMatchObject({ agents: 1, step: 'A subagent started a subagent: check tests' })
  })

  it('names any other tool, and skips text blocks', () => {
    expect(runs.readLine(assistant({ type: 'text', text: 'hi' }, { type: 'tool_use', name: 'Bash' }), CTX)?.step).toBe('Claude used Bash')
    expect(runs.readLine(assistant({ type: 'text', text: 'hi' }), CTX)).toEqual({ reads: 0, agents: 0, step: null, result: null })
  })

  it('treats a missing input as an empty value', () => {
    expect(runs.readLine(assistant({ type: 'tool_use', name: 'Read' }), CTX)).toMatchObject({ reads: 1 })
  })
})

describe('startRun refusals', () => {
  it.each([
    ['the review is not open', () => (world.session = null), review, 'The review is not loaded: open it again.'],
    ['the skill is unknown', () => undefined, { ...review, skill: 'p/other' }, 'No review skill p/other declares `code-diff-review`.'],
    ['the model is unknown', () => undefined, { ...review, model: 'gpt' }, 'model is not one of haiku, sonnet, opus, fable.'],
    ['the effort is unknown', () => undefined, { ...review, effort: 'extreme' }, 'effort is not one of low, medium, high, xhigh, max.'],
    ['the context is not ready', () => (world.session = makeSession({ contextStatus: 'gathering' })), review, 'The review context is not ready yet.'],
    [
      'an issue cannot be read',
      () => (world.session = makeSession({ issues: [{ key: 'PROJ-1', error: 'not found' }] })),
      review,
      'Cannot read PROJ-1: not found.'
    ],
    [
      'there is no criterion to validate',
      () => undefined,
      { ...review, kind: 'ac' as const },
      'The issue files of this review name no acceptance criteria to validate.'
    ]
  ])('refuses when %s', async (_name, arrange, request, error) => {
    // Arrange
    arrange()

    // Act
    const r = await runs.startRun(request)

    // Assert
    expect(r).toEqual({ ok: false, error })
    expect(world.askCalls).toEqual([])
  })

  it('lets a run go on without an issue that the reviewer chose to leave out', async () => {
    // Arrange
    world.session = makeSession({ issues: [{ key: 'PROJ-1', error: 'not found' }] })
    world.script = [[goodAnswer()]]

    // Act
    const r = await runAndSettle({ ...review, withoutIssues: ['PROJ-1'] })

    // Assert
    expect(r.ok).toBe(true)
    expect(recordOf()).toMatchObject({ state: 'done', withoutIssues: ['PROJ-1'] })
  })

  it('refuses a second run of the same kind while one runs', async () => {
    // Arrange
    world.script = [
      async function* (signal) {
        await new Promise((resolve) => signal.addEventListener('abort', resolve))
        yield ''
      }
    ]
    const first = await runs.startRun(review)

    // Act
    const second = await runs.startRun(review)

    // Assert
    expect(first.ok).toBe(true)
    expect(second).toEqual({ ok: false, error: 'An AI review of this review runs already.' })
    expect(await runs.startRun({ ...review, kind: 'ac' })).toMatchObject({ ok: false, error: expect.stringContaining('acceptance criteria') })
  })
})

describe('a run', () => {
  it('saves a finding as a draft and the report in the record', async () => {
    // Arrange
    world.script = [[result(finding)]]

    // Act
    const started = await runAndSettle(review)

    // Assert
    expect(started.ok).toBe(true)
    const record = recordOf()
    expect(record).toMatchObject({ state: 'done', report: 'One finding.', skill: 'review-code', plugin: 'p', model: 'sonnet', commits: { 'a/b!1': HEAD } })
    expect(record['drafts']).toHaveLength(1)
    const drafts = JSON.parse(readFileSync(join(root, '.code-diff', 'reviews', 'rev', 'comments.json'), 'utf8')) as Record<string, { body: string }>
    expect(Object.values(drafts)[0]?.body).toBe('🤖 Correctness, blocking: Check null.')
  })

  it('counts the reads while the tool works', async () => {
    // Arrange
    const read = JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: join(root, 'ctx', 'index.md') } }] }
    })
    world.script = [[read, read, goodAnswer()]]

    // Act
    await runAndSettle(review)

    // Assert
    expect(recordOf()).toMatchObject({ state: 'done' })
    expect(recordOf()['lastStepAt']).toEqual(expect.any(String))
  })

  it('sends the problems of a wrong answer back, and accepts the corrected one', async () => {
    // Arrange
    world.script = [[result('no json here')], [goodAnswer()]]

    // Act
    await runAndSettle(review)

    // Assert
    expect(recordOf()).toMatchObject({ state: 'done', report: 'Looks fine.' })
    expect(world.askCalls).toHaveLength(2)
    expect(world.askCalls[1]).toMatchObject({ resume: true })
    expect(world.askCalls[1]?.prompt).toContain('The answer holds no JSON object.')
  })

  it('repeats the first prompt and the earlier answer when the tool cannot resume', async () => {
    // Arrange
    world.resume = false
    world.script = [[result('no json here')], [goodAnswer()]]

    // Act
    await runAndSettle(review)

    // Assert
    expect(world.askCalls[1]).toMatchObject({ resume: false })
    expect(world.askCalls[1]?.prompt).toContain('Your earlier answer:\n\nno json here')
    expect(world.askCalls[1]?.prompt).toContain(world.askCalls[0]?.prompt ?? 'missing')
  })

  it('fails after three wrong answers and says how many problems were left', async () => {
    // Arrange
    world.script = [[result('bad')], [result('bad')], [result('bad')]]

    // Act
    await runAndSettle(review)

    // Assert
    expect(world.askCalls).toHaveLength(3)
    expect(recordOf()).toMatchObject({ state: 'failed', error: expect.stringContaining('The answer still had 1 problem(s) after 3 answers') })
  })

  it('fails when the tool ends with no answer', async () => {
    // Arrange
    world.script = [[]]

    // Act
    await runAndSettle(review)

    // Assert
    expect(recordOf()).toMatchObject({ state: 'failed', error: 'Claude Code ended before it answered.' })
  })

  it('fails with the message of the tool when it answers with an error', async () => {
    // Arrange
    world.script = [[JSON.stringify({ type: 'result', is_error: true, result: 'overloaded' })]]

    // Act
    await runAndSettle(review)

    // Assert
    expect(recordOf()).toMatchObject({ state: 'failed', error: 'Claude Code answered with an error: overloaded' })
  })

  it('fails with the install message when the tool is missing', async () => {
    // Arrange
    world.llmState = 'missing'

    // Act
    await runAndSettle(review)

    // Assert
    expect(recordOf()).toMatchObject({ state: 'failed', error: 'Claude Code is missing.' })
    expect(world.askCalls).toEqual([])
  })

  it('checks the criteria of the issue files in an AC run and keeps the checklist', async () => {
    // Arrange
    world.session = makeSession({ criteria: [{ name: 'PROJ-1 AC1', text: 'It works.' }] })
    const answer = {
      checklist: [{ ac: 'PROJ-1 AC1', state: 'covered', why: 'Seen in the code.', evidence: [{ mr: 'a/b!1', path: 'src/A.ts', newLine: 2 }] }],
      report: 'All met.'
    }
    world.script = [[result(JSON.stringify(answer))]]

    // Act
    await runAndSettle({ ...review, kind: 'ac', model: 'haiku', effort: 'low' })

    // Assert
    const record = recordOf('ac')
    expect(record).toMatchObject({ state: 'done', model: 'haiku', effort: 'low', skill: null, report: 'All met.' })
    expect(record['checklist']).toEqual([
      { ac: 'PROJ-1 AC1', state: 'covered', why: 'Seen in the code.', evidence: [{ mr: 'a/b!1', path: 'src/A.ts', newLine: 2 }], draft: null }
    ])
    expect(record['drafts']).toBeNull()
  })
})

describe('stopping', () => {
  const waiting = async function* (signal: AbortSignal): AsyncGenerator<string> {
    await new Promise((resolve) => signal.addEventListener('abort', resolve))
    yield ''
  }

  it('stops a run, saves it as stopped, and does nothing for a run that is not running', async () => {
    // Arrange
    world.script = [waiting]
    await runs.startRun(review)

    // Act
    await runs.stopRun('rev', 'review')
    await runs.stopRun('rev', 'review')

    // Assert
    expect(recordOf()).toMatchObject({ state: 'stopped', stoppedByRestart: null })
    expect(recordOf()['endedAt']).toEqual(expect.any(String))
  })

  it('does not let the old run overwrite a run that started after the stop', async () => {
    // Arrange: the old tool ends only when the test lets it, so it ends after the new run has started
    let releaseOld: () => void = () => undefined
    const oldTool = async function* (): AsyncGenerator<string> {
      await new Promise<void>((resolve) => (releaseOld = resolve))
      yield ''
    }
    world.script = [oldTool, waiting]
    await runs.startRun(review)
    await runs.stopRun('rev', 'review')
    await runs.startRun(review)

    // Act
    releaseOld()
    await new Promise((resolve) => setTimeout(resolve, 50)) // the old run finishes now
    const state = await runs.aiState('rev')

    // Assert
    expect(state?.review?.state).toBe('running')
    expect(recordOf()['state']).toBe('running')
    await runs.stopRun('rev', 'review') // the new run is still tracked, so Stop reaches it
    expect(recordOf()['state']).toBe('stopped')
  })

  it('stops every run when the app closes, and says the restart did it', async () => {
    // Arrange
    world.script = [waiting]
    await runs.startRun(review)

    // Act
    await runs.stopAllRuns()

    // Assert
    expect(recordOf()).toMatchObject({ state: 'stopped', stoppedByRestart: true })
  })
})

describe('aiState', () => {
  it('is null when the review is not open', async () => {
    world.session = null
    expect(await runs.aiState('rev')).toBeNull()
  })

  it('gives the context, the unreadable issues, the skills without their text and the tool', async () => {
    // Arrange
    world.session = makeSession({ contextStatus: 'failed', contextError: 'no disk', issues: [{ key: 'PROJ-1', error: 'gone' }, { key: 'PROJ-2' }] })

    // Act
    const state = await runs.aiState('rev', null)

    // Assert
    expect(state).toMatchObject({ context: 'failed', contextError: 'no disk', unreadable: { 'PROJ-1': 'gone' }, tool: 'Claude Code', review: null, ac: null })
    expect(state?.skills).toEqual([{ id: 'p/review-code', name: 'review-code', plugin: 'p', description: '', model: null, default: true }])
  })

  it('reads the record of an earlier run when none runs now', async () => {
    // Arrange
    mkdirSync(join(root, '.code-diff', 'reviews', 'rev'), { recursive: true })
    writeFileSync(join(root, '.code-diff', 'reviews', 'rev', 'review-run.json'), JSON.stringify({ state: 'done', report: 'Earlier.' }))

    // Act
    const state = await runs.aiState('rev')

    // Assert
    expect(state?.review).toMatchObject({ state: 'done', report: 'Earlier.', reads: 0, agents: 0, step: '' })
  })

  it('reads a record that does not parse as no record', async () => {
    // Arrange
    mkdirSync(join(root, '.code-diff', 'reviews', 'rev'), { recursive: true })
    writeFileSync(join(root, '.code-diff', 'reviews', 'rev', 'review-run.json'), '{ broken')

    // Act and Assert
    expect((await runs.aiState('rev'))?.review).toBeNull()
  })
})

describe('markStaleRecords', () => {
  const put = (slug: string, kind: string, record: object): void => {
    mkdirSync(join(root, '.code-diff', 'reviews', slug), { recursive: true })
    writeFileSync(join(root, '.code-diff', 'reviews', slug, `${kind}-run.json`), JSON.stringify(record))
  }
  const read = (slug: string, kind: string): Record<string, unknown> =>
    JSON.parse(readFileSync(join(root, '.code-diff', 'reviews', slug, `${kind}-run.json`), 'utf8'))

  it('rewrites a record that says running as stopped by the restart, and leaves the others alone', async () => {
    // Arrange
    put('one', 'review', { state: 'running', startedAt: '2026-12-01T10:00:00Z', lastStepAt: '2026-12-01T10:05:00Z' })
    put('one', 'ac', { state: 'done', startedAt: '2026-12-01T10:00:00Z' })
    put('two', 'ac', { state: 'running', startedAt: '2026-12-02T10:00:00Z', lastStepAt: null })

    // Act
    await runs.markStaleRecords(root)

    // Assert
    expect(read('one', 'review')).toMatchObject({ state: 'stopped', stoppedByRestart: true, endedAt: '2026-12-01T10:05:00Z' })
    expect(read('one', 'ac')).toMatchObject({ state: 'done' })
    expect(read('two', 'ac')).toMatchObject({ state: 'stopped', endedAt: '2026-12-02T10:00:00Z' })
  })

  it('does nothing when the workspace has no reviews folder', async () => {
    await expect(runs.markStaleRecords(join(root, 'none'))).resolves.toBeUndefined()
  })
})

describe('subscribeAi', () => {
  it('tells the listener about a change until it is removed', async () => {
    // Arrange
    const seen: string[] = []
    const off = runs.subscribeAi((slug) => seen.push(slug))
    world.script = [[goodAnswer()]]

    // Act
    await runAndSettle(review)
    off()
    const count = seen.length
    await runs.startRun({ ...review, kind: 'review' })
    await new Promise((resolve) => setTimeout(resolve, 20))

    // Assert
    expect(seen.length).toBeGreaterThan(0)
    expect(new Set(seen)).toEqual(new Set(['rev']))
    expect(seen.length).toBe(count)
  })
})
