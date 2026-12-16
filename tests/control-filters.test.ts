import { describe, expect, it } from 'vitest'
import { changeFilterPatch, fileFilterPatch } from '../src/shared/control-filters'
import { selectFiles } from '../src/shared/control-review'
import { filesEdit, type ViewedFile } from '../src/shared/control-viewed'
import { fileKind } from '../src/shared/file-kinds'
import type { BuiltMr } from '../src/shared/review'

describe('fileFilterPatch', () => {
  it('maps the words to what the Diff tab saves, and leaves out what is not given', () => {
    expect(fileFilterPatch({ text: 'api', statuses: ['new', 'deleted'], kinds: ['code'], comments: ['open'], unviewed_only: true })).toEqual({
      filter: 'api',
      statuses: ['A', 'D'],
      kinds: ['code'],
      commentFilter: ['open'],
      hideViewed: true
    })
  })

  it('turns a group off with an empty list, and clear turns everything off first', () => {
    expect(fileFilterPatch({ statuses: [] })).toEqual({ statuses: [] })
    expect(fileFilterPatch({ clear: true, text: 'x' })).toEqual({
      filter: 'x',
      statuses: [],
      kinds: [],
      hideViewed: false,
      onlyComments: false,
      commentFilter: []
    })
  })

  it('refuses a word it does not know, a wrong shape and an empty call', () => {
    expect(fileFilterPatch({ statuses: ['added'] })).toMatchObject({ error: expect.stringContaining('new, modified, deleted') })
    expect(fileFilterPatch({ kinds: 'code' })).toMatchObject({ error: expect.stringContaining('list') })
    expect(fileFilterPatch({})).toMatchObject({ error: expect.stringContaining('Nothing to change') })
  })
})

describe('changeFilterPatch', () => {
  it('turns the listed pills on and the others off, with the names the app keeps', () => {
    expect(changeFilterPatch({ states: ['open', 'draft'], approvals: ['not_approved'], updated: ['today'] })).toEqual({
      states: { draft: true, opened: true, merged: false, closed: false },
      approvals: { approvedByMe: false, approvedByOthers: false, notApproved: true },
      updated: { today: true, days: false, older: false }
    })
  })

  it('leaves a group alone when it is not given, and turns it off with an empty list', () => {
    expect(changeFilterPatch({ states: [] })).toEqual({ states: { draft: false, opened: false, merged: false, closed: false } })
  })

  it('refuses a bad word and an empty call', () => {
    expect(changeFilterPatch({ states: ['opened'] })).toMatchObject({ error: expect.stringContaining('draft, open, merged, closed') })
    expect(changeFilterPatch({})).toMatchObject({ error: expect.stringContaining('Nothing to change') })
  })
})

const f = (path: string, status: string, binary = false) => ({ path, status, binary })
const mrs = [
  { key: 'a!1', files: [f('src/a.ts', 'M'), f('src/old.ts', 'D'), f('docs/x.md', 'A'), f('src/a.test.ts', 'A'), f('logo.png', 'A', true)] },
  { key: 'b!2', files: [f('src/a.ts', 'M')] }
] as unknown as BuiltMr[]

describe('selectFiles', () => {
  it('picks by status, kind and text, and all given fields must match', () => {
    expect(selectFiles(mrs, { status: ['deleted'] }, fileKind)).toEqual([{ mr: 'a!1', path: 'src/old.ts' }])
    expect(selectFiles(mrs, { status: ['new'], kinds: ['tests', 'docs'] }, fileKind).valueOf()).toEqual([
      { mr: 'a!1', path: 'docs/x.md' },
      { mr: 'a!1', path: 'src/a.test.ts' }
    ])
    expect(selectFiles(mrs, { pathContains: 'DOCS/' }, fileKind)).toEqual([{ mr: 'a!1', path: 'docs/x.md' }])
    expect(selectFiles(mrs, { kinds: ['images'], mr: 'a!1' }, fileKind)).toEqual([{ mr: 'a!1', path: 'logo.png' }])
  })

  it('picks a path in every change that holds it, or in one when mr is given', () => {
    expect(selectFiles(mrs, { paths: ['src/a.ts'] }, fileKind)).toHaveLength(2)
    expect(selectFiles(mrs, { paths: ['src/a.ts'], mr: 'b!2' }, fileKind)).toEqual([{ mr: 'b!2', path: 'src/a.ts' }])
  })

  it('refuses a call that names no file unless all is true', () => {
    expect(selectFiles(mrs, {}, fileKind)).toMatchObject({ error: expect.stringContaining('all:true') })
    expect(selectFiles(mrs, { all: true }, fileKind)).toHaveLength(6)
  })

  it('refuses a path or a change that does not exist, and a bad word', () => {
    expect(selectFiles(mrs, { paths: ['src/a.ts', 'nope.ts'] }, fileKind)).toMatchObject({ error: expect.stringContaining('nope.ts') })
    expect(selectFiles(mrs, { all: true, mr: 'zzz' }, fileKind)).toMatchObject({ error: expect.stringContaining('zzz') })
    expect(selectFiles(mrs, { status: ['added'] }, fileKind)).toMatchObject({ error: expect.stringContaining('renamed') })
    expect(selectFiles(mrs, { kinds: ['text'] }, fileKind)).toMatchObject({ error: expect.stringContaining('images') })
  })
})

describe('filesEdit', () => {
  const files: ViewedFile[] = [
    {
      id: 'mr:a!1|x',
      mr: 'a!1',
      path: 'x',
      commits: [
        { sha: 's1', mark: 's1' },
        { sha: 's2', mark: 's2' }
      ]
    },
    { id: 'mr:a!1|y', mr: 'a!1', path: 'y', commits: [] }
  ]

  it('adds a mark for each commit of each file, and the file itself when it has no commits', () => {
    const e = filesEdit(
      files,
      [
        { mr: 'a!1', path: 'x' },
        { mr: 'a!1', path: 'y' }
      ],
      true
    )
    expect(e.files).toBe(2)
    expect(e.remove).toEqual([])
    expect(e.add).toHaveLength(3)
    expect(e.add).toContain('mr:a!1|y')
  })

  it('takes the marks away with on false', () => {
    const e = filesEdit(files, [{ mr: 'a!1', path: 'x' }], false)
    expect(e.add).toEqual([])
    expect(e.remove).toHaveLength(2)
  })
})
