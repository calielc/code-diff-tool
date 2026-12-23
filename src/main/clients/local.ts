import type { ChangeInfo, ChangeRef, ChangeSnapshot } from '@shared/provider'
import { UNCOMMITTED_LABEL } from '@shared/local'
import { behindCount, commitFacts, currentBranch, defaultBranch, GitError, gitUserName, mergeBase, resolveCommit, snapshotWorktree } from './git'

/** The base of a local change: the named branch, else the default branch of the repo, else main or master. */
async function resolveBase(dir: string, named: string | undefined): Promise<string> {
  const names = named ? [named] : [await defaultBranch(dir), 'main', 'master'].filter((n): n is string => n !== null)
  for (const name of names) {
    const sha = (await resolveCommit(dir, `origin/${name}`)) ?? (await resolveCommit(dir, name))
    if (sha) return sha
  }
  throw new GitError(named ? `${dir}: no branch named '${named}'.` : `${dir}: no base branch found. Name one, for example ${dir}#main..feature.`)
}

/** Read a folder of this machine as a change: its checked-out commit, or a named branch, against a base branch. */
export async function readLocalSnapshot(ref: ChangeRef): Promise<ChangeSnapshot> {
  const dir = ref.project
  const committed = await resolveCommit(dir, ref.branch ?? 'HEAD')
  if (!committed) throw new GitError(ref.branch ? `${dir}: no branch named '${ref.branch}'.` : `${dir} is not a git repo, or it has no commit yet.`)
  // Uncommitted work counts only for the branch that is checked out in the folder.
  const here = await currentBranch(dir)
  const snapshot = ref.uncommitted && (!ref.branch || ref.branch === here) ? await snapshotWorktree(dir) : null
  const head = snapshot ?? committed
  const baseTip = await resolveBase(dir, ref.base)
  const mergeBaseSha = (await mergeBase(dir, baseTip, head)) ?? baseTip
  const facts = await commitFacts(dir, committed)
  const branch = `${ref.branch ?? here ?? committed.slice(0, 8)}${snapshot ? UNCOMMITTED_LABEL : ''}`
  const viewer = await gitUserName(dir)
  const info: ChangeInfo = {
    ref,
    url: '',
    state: 'opened',
    title: branch,
    description: '',
    draft: false,
    author: facts.author,
    reviewers: [],
    sourceBranch: branch,
    targetBranch: ref.base ?? (await defaultBranch(dir)) ?? 'main',
    createdAt: facts.date,
    updatedAt: facts.date,
    mergedAt: null,
    closedAt: null,
    autoMerge: { enabled: false, by: null },
    conflicts: false,
    diffRefs: { base: mergeBaseSha, start: mergeBaseSha, head },
    pipeline: null,
    userNotesCount: 0,
    behindTarget: await behindCount(dir, baseTip, head)
  }
  return {
    info,
    approvals: { approvedBy: [], userCanApprove: false, userHasApproved: false },
    threads: [],
    viewerState: null,
    jobs: [],
    people: {},
    viewer
  }
}
