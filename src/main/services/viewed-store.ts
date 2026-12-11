import { join } from 'node:path'
import { app } from 'electron'
import { ViewedFile } from './viewed-file'

// One file holds every commit that the reviewer viewed, for all reviews: `viewed-commits.csv` in the data folder, one row for each file in a commit.
// A key names a file path and a commit, never a review or a change request, so a commit that was viewed in one review shows as viewed in every other review that holds it.
let file: ViewedFile | null = null
const open = (): ViewedFile =>
  (file ??= new ViewedFile(join(app.getPath('userData'), 'viewed-commits.csv'), join(app.getPath('userData'), 'viewed-commits.json')))

/** The keys of every viewed commit. A read waits for the writes that are open. */
export const readViewedCommits = (): Promise<string[]> => open().read()

/** Adds and removes commit marks. */
export const changeViewedCommits = (add: string[], remove: string[]): Promise<void> => open().change(add, remove)
