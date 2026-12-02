# Code Diff Tool: product features

This file describes what the app does for the user. The pictures show made-up data. Run `npm run screenshots` to take them again.

## 1. What the app is

The app helps a reviewer read the code changes of one piece of work. A piece of work often has several change requests in several repositories, and one or more issues. The app puts them in one review, shows the code of all of them together, and keeps your progress.

- Hosts: GitLab and GitHub, in any mix. The app calls their REST interfaces with your tokens. Jira gives the issues.
- Code: the app reads the diffs from your local clones with `git`. A change with no local clone is listed, but it has no diff.
- The app is a reviewer's tool. It never merges, and it never posts anything without your action.

## 2. Reviews

The home screen lists your reviews with their name, number of issues and last opened time. The name is the ID of the review, and after a dash its title when it has one, for example `PROJ-2813 - Login fix`. The header of an open review shows the same text. Four more columns tell where the review stands. **Changes** counts the changes by state with the same pills as the State cell of the tables: `2 open`, `1 draft`, `3 merged` and `1 closed`, in that order, and a state with no change does not show. When no change is open or draft any more and at least one is merged, the review is done, and one green `all merged` replaces the merged pill (a closed change still shows after it). The other three are summed over the changes: **Approved** (for example `2 of 3`, green when every change is approved), **Comments** (the open comment threads, or `none open`) and **Pipelines** (`all green`, `running`, or `2 failing`). A merged change counts as approved, a closed change is left out of every number, and only open and draft changes count for the pipelines. A tooltip says what a number covers. Every column sorts. The Changes column sorts by the changes that are still to do, open and draft, so the review with the most comes last when ascending, and the Pipelines column puts the worst first when it sorts ascending. Every date and time in the app shows as people say it, such as `just now`, `5 minutes ago`, `half an hour ago`, `yesterday` or `2 weeks ago`, and the full date and time shows in a tooltip. The sorting still uses the real time. A right click on a link, anywhere in the app, opens a small menu with Open link in browser and Copy link address. Above the grid, a filter box at the left narrows the list by name.

The four columns come from GitLab and GitHub, so they fill in a moment after the list, one review at a time, and show … until then. A review whose changes cannot be read shows dashes. When only some of its changes cannot be read, the numbers cover the others, and the tooltip says so. The columns refresh by themselves: the Reviews tab reads the changes again every 2 minutes while it shows, and again when the window gains focus or when you come back to the tab. The old numbers stay on screen until the new ones arrive. A return to the window within 30 seconds of a read does not read the same changes again, and the poll of every 2 minutes always reads fresh. The other two tabs do not poll these columns.

![The Reviews tab of the home screen](docs/images/home.png)

The home screen has three tabs: Reviews, Owned by me and I am the reviewer. Reviews is the list above and the default. The other two list the change requests from every saved GitLab and GitHub access: the ones assigned to you, and the ones that name you as reviewer. GitHub also counts a pull request that you already reviewed. A change with both roles shows in both tabs.

- The two lists use the same table as the change request list of a review, with the same 14 columns after the checkbox: Repository, change request, Stack, Title, Pipeline, Author, Reviewers, Approved by, Your review, Comments, Created, Updated, Merged and State. The change request cell is a link that opens the browser, `!12` on GitLab and `#12` on GitHub. The list calls give the repository, change request, title, author, reviewers, updated time and state. Every shown row then reads its full snapshot, the same data as a review: Stack, the branch line under the title with its behind badge, Pipeline, Approved by, Your review, Comments, Created, Merged and the auto-merge mark. Until the snapshot arrives, those cells show … (a GitHub row also shows … in Reviewers, and a GitLab row shows the reviewers of the list). When the read fails, the row stays, no error line shows, and those cells show a dash. A failed read is tried again only when the change has a new updated time or when you press Refresh. Only the rows that show are read: a row whose state pill is off is read when the pill turns on. With every state pill off all the rows show, so all are read. At most 6 changes are read at the same time. The app keeps each snapshot while the updated time of the change stays the same, so the poll does not read an unchanged row again and a pill that shows a row again costs no call. Refresh forgets the kept snapshots of the shown rows and reads them again once each, and the old cells stay until the new ones arrive. Stack counts only the rows that have a snapshot. Your review shows the status text and the buttons of the review table, as the next paragraph of this list describes. Author, Reviewers and Approved by show avatars. A tooltip gives the name and the username, and says "you" for your own. A dash means nobody. Every column header sorts the list. The first click on a column sorts ascending, the second descending, the third ascending again, and an arrow shows the sorted column. A column with no value yet sorts first when ascending and last when descending. The list starts sorted by Updated, newest first. The app keeps the sort of each list tab for the next start (see "Remembered settings" below). Equal values go by the newest update. The sort works inside each group. Open and draft changes always show. Merged and closed changes show only when they were updated in the last 30 days.
- The actions of the review work from the two lists, for the changes that have their snapshot. The Your review cell has Submit review, Approve and Revoke approval with the same rules, texts and tooltips as the Code changes tab of a review. The State cell has Mark as ready or Mark as draft on your own open or draft changes, and Reopen on your own closed changes. A row with no snapshot yet and a row whose read failed show no button. An action works by the url of the change, with the saved access of its host, and it does what it does in a review: Approve approves, Revoke approval withdraws your approval, Submit review opens the same dialog with one block for the change, and Mark as ready and Mark as draft change the Draft prefix of the title. While an action runs, the cell says Approving…, Revoking…, Marking as ready… or Marking as draft…. When it fails, the error shows in the same cell (Your review for the three review actions, State for the two mark actions), the button comes back and the row stays. After a success the row reads its snapshot again once and the list loads again, so the row moves to its new group. The old cells stay until the new ones arrive. A click on an action button does not pick the row, and the picks and the count in Start review do not change. Both tabs show the same change from one snapshot. A request that names a url that is not a change, or a host with no saved access, is refused as a whole, and nothing is written.
- Four pills (Draft, Open, Merged, Closed) show how many changes are in each state in the tab. Only Open is on at the start, and the counts cover all the changes that were read. A click turns a state on or off. A picked change that a pill hides stays picked. A second group of two pills, Approved and Not approved, filters by approval. Both are on at the start. A change with at least one approval is approved. A change whose snapshot has not arrived yet counts as not approved. The approval counts follow the state pills, and the state counts ignore the approval pills. A row shows only when its state pill and its approval pill are both on. A group of pills with every pill off filters nothing, as in the change request list of a review. Five buttons, "No group", "Repository", "State", "Approval" and "Updated", choose how the rows group. State is on at the start. State puts the rows under a header such as `Open · 5`, in the order Draft, Open, Merged, Closed. Repository puts them under a header with the repository path, in alphabetical order. Approval puts them under the headers `Approved · N` and `Not approved · N`, in that order. Updated puts them under the headers `Today`, `Past few days` (up to 7 days ago), `Past few weeks` (up to 30 days ago) and `Months ago`, newest first, and leaves out an empty group. The count in a header is the number of rows shown after the pills and the approval pills. When no group is on, one list shows. Inside a group the rows follow the sort. Each group header has a chevron button that hides or shows the rows of the group, and a click on the header text does the same. A collapsed group keeps its header and its count. A picked change in a collapsed group stays picked and counts in "Start review". Each tab has its own group choice, collapsed groups, sort, state pills and approval pills. Each group choice keeps its own collapsed groups. The app keeps all of them for the next start.
- A last column, **In review**, shows when a change is already part of a review. It shows a badge for each review that holds the change, with the name of the review (its ID and title) and the word Open, and a click opens that review. A change that is in no review shows a dash. The badge is off while the Prerequisites are not ready, as the Reviews tab is. The match is by host, repository and number, and it reads the reviews again when the window gains focus.
- A checkbox in each row picks the change. The picks are shared by the two tabs, and a change with both roles counts once. The **Start review** button is in a bar at the foot of the home page, the same on the three tabs. With changes picked and at least one readable review, the button has an arrow. It opens a list of the existing reviews, the most recently opened first. Choosing one opens the dialog Add to review with all the picked changes, and Add and open adds them to that review, opens it and clears the picks. What the review holds stays, and nothing is added twice. The arrow is off while the Prerequisites are not ready. When the page is long, the bar stays at the bottom of the window while you scroll, so the button is always in reach and never covers a row. When the page is short, the bar sits right under the list. With changes picked, it shows **Start review (N)** and opens the New review form with the URLs of the picked changes, and the form waits for you to fill in the ID and the issues and press Check. With nothing picked, it shows **Start review** and opens an empty form. In both cases the form asks for the ID and the issues. It is off while the Prerequisites are not ready. The picks clear when the form closes or the review is created.
- **Refresh** reads the lists again. They are also read again when the window gains focus, and every 60 seconds while one of the two tabs shows. The update keeps your picks, pills, sort and rows. A host that fails keeps its earlier rows and shows its error line. The lists are read in two calls that run at the same time. The first reads the open and draft changes. It is small, so the rows show as soon as it answers and their details start to load at once, newest first. The second reads the merged and closed changes of the last 30 days. It can be long, so it runs in the background, and the Merged and Closed pills show 0 until it arrives. Then the counts fill in and the open rows stay where they are. The app starts the first call, and then reads the details of the 30 newest changes, when the app starts, so the lists are often ready when you open a tab. It does this only when a GitLab or GitHub access is saved, and the window uses that answer once. The reviewers and approvers come after the first call, one change at a time, with at most 6 at once, and the cells show … until the answer arrives. GitLab needs the approvals call for each change (the reviewers are in the list). GitHub needs the pull request and its reviews. A change that did not change is not read again. A failed call leaves a dash for that change and no error line. When one host fails, one line names the host and the other host still shows. With no GitLab or GitHub access, the tabs say so and a button opens the Prerequisites.

![The Owned by me tab: the shared table with the Open state pill on and the rows grouped by state](docs/images/home-assigned.png)

![The I am the reviewer tab](docs/images/home-reviewer.png)

- **Start review** opens the New review form. It asks for an ID, an optional title, the issue keys with an optional spec file, and the URLs of the change requests, in that order. The ID is required and unique, and it is the name that a review had before it got a title. It is short: the box takes at most 50 characters. The title box takes at most 200 characters, and every list and the header show only the first 100 of them, with an ellipsis, and a tooltip holds the whole text when something was cut. A review from before these limits may keep a longer ID until you change it. The title is optional, does not need to be unique, and shows after the ID. When you leave the ID empty the app uses the first issue key, or else the first change as `<repository>-<number>`. Two reviews never have the same ID. The comparison ignores capitals and extra spaces. The form shows "A review with the ID … already exists. Choose another ID." under the field and does not run Check until the ID is free. The same rule holds when you save an edited review, which may keep its own ID, and in the app itself, so it also holds for a request from outside. The app makes the folder name of the review from the ID, and adds `-2`, `-3` and so on when it is taken. A different ID can still give a taken folder name, for example `a/b` and `a-b`. A review file from an older version has its old name as its ID and no title. Below the URLs, the **Local changes** part reviews your own work on this machine. **Add local folder…** opens the folder dialog. You pick a repo or any of its worktrees, and the app asks git for the worktrees and local branches of that repo. You tick the ones to review, and each has a **base** choice that starts at the default branch of the repo. The default branch itself is not listed, and the folder you picked starts ticked. The diff then comes from git alone, from the merge base of the two branches. A worktree line also has an **uncommitted** box, ticked at first: the review then holds the changed files and the new files (not ignored by git) of that folder on top of its last commit, shown as `branch + uncommitted`. The folder, its index and its branches are not touched. The review shows the work as it was when it was built, and **Reload** takes it again. A branch that is not checked out in a worktree has no uncommitted work. A local change has no comments, approvals, pipelines or submit step. The check step reads each change and shows what the review will hold. A change with no local clone is skipped, and the list says so. Create and open builds the review.
- A review is built when it opens. The build shows its stages: finding the clones, checking your login, reading the issues, reading the code changes, fetching the missing commits, diffing the files and preparing the review. A reload builds it again.
- The Code changes tab has two parts: the **Remote changes** table (GitLab and GitHub) and the **Local changes** table (change, repo, branch, base, how far behind the base, files, lines and head). **Edit review** sits in the header, right after the summary of the review (the ID and title there are plain text). It is the one way to rename the review and to add or remove changes and issues. It opens the New review dialog again, filled with everything the review holds: the ID, the title, the Jira issues, the spec files (each with **Remove**), the remote URLs and the local worktrees and branches (the held ones are ticked, with their base and their uncommitted box). Add a URL, an issue or a ticked branch to add it, and delete a line or untick a branch to remove it. The check step lists what leaves the review and how many unsent drafts go with it, and **Save changes** builds the review again. A local change keeps its number, so its viewed marks and drafts stay.
- **Start from outside.** A second start of the app, or a `codediff://review?...` link, hands a request to the open app. On macOS the app keeps running after you close its window, and a second start then opens the window again. The request can hold everything that the New review form holds:
  - `id` (or `review`) is the ID of the review, and `title` is its title.
  - `remote-change` is a change request URL. Repeat it for more. (`mr` and `pr` work too.)
  - `local-change` is a local change, in the form `<folder>`, `<folder>#<branch>` or `<folder>#<base>..<branch>`, with `?wip` at the end for the uncommitted work.
  - `issue` is a Jira issue key or URL. Repeat it for more.
  - `spec` (or `file`) is the absolute path of a spec file (.md, .txt, .html). Repeat it for more.

  When no review has this ID, the request fills in the New review form and runs the check, and you press Create. The ID starts as the first issue key or the first change when the request has none. When a review has this ID, a dialog lists what the request brings and merges it into that review when you agree. The last title wins, and the changes, the local changes, the issues and the spec files are added to what the review holds, with no repeats. On the command line, use the form `--id=<id>` and `--remote-change=<url>`, because the app receives the arguments of a second start in a different order. The link works only in the installed app. The older link name `codediff://new` still works.

### Remembered settings

The app saves how you left each screen, so it opens the same way next time. Every change of a toggle, a filter, a sort, a group choice or a tab is saved at once, in the file `ui-prefs.json` in the data folder of the app. Each screen keeps its own settings, so a choice in one place never changes another.

- **The home screen** keeps the open tab. The Reviews tab keeps its sort and its search text. Each of the two list tabs keeps its state pills, approval pills, group choice, collapsed groups and sort.
- **Each review** keeps its own settings, and a review never changes the settings of another review: the open tab, and in the Code changes tab the sort, the state and approval filters, the group choice and the collapsed groups. The Issues tab keeps its sort. The Diff tab keeps its view (Linear or Stacked), the file filter text, the Status, Type, Comments and Show buttons. Deleting a review forgets its settings.
- **Every screen** shares the Noise setting and the Layout of the Diff tab.
- The width of the file tree, the Viewed marks, the accepted sections and the folded sections stay where they were. They are kept in the browser storage of the window, as before.
- A saved setting that the app no longer knows, for example a column that was removed, is ignored and the default is used. Delete `ui-prefs.json` to go back to the defaults.

## 3. The screen of a review

The header shows the ID of the review and after a dash its title, a short line about it, the AI button and the Reload button. The tabs are Code changes, Summarised, Diff, Issues and Acceptance criteria. Most tabs show a count. The keys `1` to `5` pick a tab, and Ctrl+Tab and Ctrl+Shift+Tab go through them.

- The Code changes tab shows the number of changes, and the open and total threads.
- The Diff tab shows how many files you viewed, and the number of your drafts.
- The Acceptance criteria tab shows one dot for each criterion, coloured by its state.
- A banner shows when new commits arrive on a change, when the Summarised page is out of date, or when the AI could not write it.

## 4. Issues

![The Issues tab](docs/images/issues.png)

The table lists the issues with their type, title, status, assignee, number of criteria and description. A click on a row opens its detail: the summary, the criteria and a link to Jira. The AI tool writes the summary. Every column sorts. The row at the bottom adds Jira keys or URLs, and a button adds spec files.

- A spec file is a `.md`, `.txt`, `.html` or `.htm` file of at most 1 MB. The app copies it into the review, so the original can move. Its name is its key.
- An issue that Jira cannot give shows as a failed row with the reason. The review goes on without it.

## 5. Code changes

![The Code changes tab](docs/images/code-changes.png)

The table has one row for each change. The columns are Repository, change request, Stack, Title, Pipeline, Author, Reviewers, Approved by, Your review, Comments, Created, Updated, Merged and State, in that order. The Title cell shows the source and target branch. The Reviewers cell shows an avatar for each person asked to review the change. On GitHub it also shows the people who already reviewed it, except the author. A dash means nobody.

- Each branch pair shows a badge: "Up to date", or "N behind" when the change is behind its target branch.
- The state filters hide drafts, open, merged and closed changes. The approval filters hide approved or not approved changes. Every column sorts. The first click sorts ascending, the second descending, and the third goes back to the order of the review. The Reviewers column sorts by the number of people.
- Five buttons, "No group", "Repository", "State", "Approval" and "Updated", group the rows. No group is on the first time, and the app keeps the choice for this review. A group header shows its name and the number of rows shown, for example `Open · 4`. Its chevron button, or a click on the header text, hides or shows the rows of the group. The rows of a group follow the sort, and equal values go by the newest update. The hidden groups, the state filters, the approval filters, the sort and the group choice are saved for this review. The lists of the home screen save their own.
- The Your review cell shows your status and what you can do: submit a review, approve, or revoke your approval. The State cell shows the state, the auto-merge badge and, on your own open changes, one button: mark a draft as ready, or mark a ready change as draft. On your own closed change it shows Reopen. Mark as ready has a circle with a check. Mark as draft has a pencil on a dashed circle.
- Approve, Revoke approval, Mark as ready, Mark as draft, Reopen and a submitted review change the row at once. The review is not built again, so the open tab, the scroll position and the open file stay. A submitted text reads the threads of its change again. Only new commits, Add changes and Add issues build the review again.
- Merged and closed changes are read only. A closed change has no diff.
- The threads of the conversation, which are not on a line, show under the row.

## 6. The Diff tab

![The Diff tab](docs/images/diff.png)

### 6.1 The toolbar

The toolbar has two rows. The first row says how the diff looks: View, Noise and Layout. The second row says which files show: the filters Status, Type, Comments and Show, and a Clear filters link.

- **View**: Linear or Stacked. Linear shows the files of each change by itself. Stacked shows the files of all the changes of one repository as one diff, when they merge cleanly. The Summarised page has its own tab, described in section 7. It has no file tree, and it shows only the Noise group.
- **Noise**: Code, Mechanical or All. Code shows code only: it hides blank lines, white space, imports, comments and mechanical modifiers. Mechanical keeps the mechanical changes and hides blank lines, white space, imports and moved namespaces. All follows the diff of git. A tooltip on each button says so. A file with no change at that level is hidden, and the tree says how many.
- **Layout**: Inline, Split (side by side) or Full (the whole file).
- **Status**: New, Modified and Deleted, each with its count.
- **Type**: Code, Tests, Config, Docs, Images and Binary, each with its count. A file has one type. The app checks in this order and the first match wins: Images (by extension: png, jpg, jpeg, gif, webp, bmp, ico, svg, avif, tiff, heic and similar), then Binary (a file that git marks as binary, or a known binary extension such as zip, dll, exe, pdf, fonts, jar and wasm), then Docs, Tests, Config, and Code for the rest. An image is never Binary, and a picture in a `tests` folder is an Image. An SVG is an Image, and the diff still shows its text lines. The diff of another image, or of any binary file, shows the note "Binary file, no text diff." and no preview.
- The Type group shows only the options that have files. An option with no file is not shown, and the group is not shown when the review has no file at all. The counts come from the files that the View and Noise settings show, so the other filters do not change them. An option that is on stays visible when its count falls to 0, so you can turn it off.
- **Comments**: Open and Resolved, each with the number of threads. With Open on, the tree shows only the files with open threads, and the diff shows only the open threads, so resolved threads are hidden. Resolved works the same way.
- **Show**: Hide viewed and Commented. Hide viewed hides the files that you marked as viewed. Commented keeps the files that have comments or drafts. Each shows how many of the shown files it covers.
- The filters are buttons that work the same way: a click turns one on, a second click turns it off, and the filters narrow the list only when a button is on. With no button on, every file shows. **Clear filters** shows only while a filter is on, and turns every filter off at once.

### 6.2 The file tree

The tree groups the files by repository, change and folder. A box on each row marks the file or the whole folder as viewed. In the Stacked view, a mark on a file also marks the same path in every change of that part, so the Linear view shows it under each change. Taking the mark away in either view clears it in the other: a stacked file shows as viewed only while none of its changes lost its mark. A mark on one change in Linear stays on that change. The bar above the tree shows how many files you viewed. A row shows the status of the file (A, M, D or R), its counts of added and removed lines, and its open threads. In the Stacked view a row also shows a layers badge in the accent colour with the number of change requests of the part that change the file. A hover lists them, each with its number and title. The header of the open file has the same badge. The Linear view has none, because a file there belongs to one change. A field filters the files by name. A click or an arrow key on a row picks it. A file shows alone. A folder, a repo or a change request shows all the files below it, one after the other, as cards with a sticky header and a gap between them, and a change request shows its Threads first. The row you picked keeps the selection while you scroll, and the file at the top of the panel gets a soft mark in the tree. The `v` key marks that file as viewed and goes to the next one. A viewed mark on a file at HEAD belongs to the diff you saw: when new commits change the file, the mark goes away, and the commits you had seen stay viewed one by one.

- The arrow keys move through the rows. Up and Down open the file that the focus reaches. Left folds a folder or moves to the parent. Right unfolds a folder or moves to its first child. `*` unfolds everything below the row.
- `n` and `p` open the next and the prior file in the order of the tree. `v` marks the open file as viewed and goes to the next file. Shift+V takes the mark away.

### 6.3 The file panel

![The diff of one file, side by side](docs/images/side-by-side.png)

The header shows the path, the state of the change, the commits of the file and the Viewed button. The body shows the diff in the layout that you chose. A line has a gutter with a `+` button to comment, and a button to ask the AI about the line.

- **Marks inside a line.** When a line changed by a few characters, the changed characters are marked more strongly than the rest of the line. The app compares the two lines word by word, and compares the characters only inside a changed word. A line that changed almost completely gets no marks. Inline and side by side show the marks.
- **Syntax colours.** The code has colours by its language in the Inline, Split and Full layouts, and in the code blocks of the chat. The app picks the language from the name of the file, for example `.ts`, `.tsx`, `.cs`, `.py`, `.csproj`, `.tf`, `Dockerfile` and `Makefile`. A file in an unknown language stays plain.
  - A removed line takes its colours from the whole old file. An added or unchanged line takes them from the whole new file. A comment or a string over several lines then has the right colour on each line. A file with no whole text, such as a generated file, gets its colours one hunk at a time, so a comment that starts above a hunk can have a wrong colour. The text is always right.
  - The text shows at once and the colours follow a moment later, because a worker colours the file in the background. The marks inside a changed line stay visible over the colours.
  - A file with more than 8,000 lines, more than 600,000 characters or a line longer than 1,500 characters stays plain, and the file header says why.
  - The colours are always on. Each theme has its own colours for the code. They have a contrast of 4.5 or more on the plain, the added and the removed backgrounds and on the marks inside a changed line.
- **Full file** shows the whole new file with the added lines marked.
- **Find.** Ctrl+F (Cmd+F on macOS) opens a find bar above the file panel. The text that you type is marked in the code of the open file, in the three layouts, and it ignores case. A match can cross the colours of a line. The bar shows the number of the current match and the total. Enter goes to the next match, Shift+Enter to the prior one, and Escape closes the bar and clears the marks. The search stays when you open another file or change the layout. It searches the code only, not the comments. It is not available in the Summarised tab.
- **Commits.** The chips in the header list the commits of the change that touched the file. Choose one to see only what it changed, compared with its parent. A banner says which commit it is. Choose HEAD to go back. Comments and threads show at HEAD only, because the lines of a commit are not the lines of HEAD.
- **Viewed.** The Viewed button marks the file as viewed. With a commit chosen, it marks that commit. Each commit chip has its own box. Marking HEAD as viewed marks every commit before it. With a commit chosen, `v` and Shift+V mark and unmark that commit only.
- **Threads.** The threads of a line show under it. A thread shows its first comment, its replies and its state. You can reply, resolve and reopen, and a comment of yours has an **Edit** button that changes its text on the forge. A thread on a line that the noise filter hides shows in a list at the top of the file. Threads on the whole file show above the diff. The threads of the change request itself, which are on no file, show in a **Threads** box above the file when you pick the change in the tree (Linear view), and for every change in the Stacked view. The box is open when it shows. The change row in the tree has a `💬 open/total` chip for them, and the Open and Resolved counts include them.
- **Comments.** The `+` button opens a form. A comment on an open change goes to the host at once. A draft stays in the review, and you post it later or delete it. A merged change takes no new comment.
- **The review bar** at the bottom has Previous and Next for the files, the comment buttons that go to the next and the prior comment, and Submit review. Submit review sends your drafts, an optional summary and your decision (approve, request changes or comment) to each change.

## 7. Summarised

![The Summarised tab](docs/images/summarised.png)

The Summarised tab is a page of sections for a bug hunt. It shows the places where a bug can be spotted or a wrong decision can be found, in reading order, and leaves the noise out. A reviewer who reads and accepts every section, "Everything else" included, has seen the whole change.

**When the page is written.** An AI tool writes the page when you open the Summarised tab, and not when the review is built.

- The tool is Claude Code with the model `sonnet` at `medium` effort. The choice is for cost and speed, because you wait for the page when you open the view.
- While the tool writes, the view says so, and a banner shows on every tab. It takes a few minutes. If you leave the view, the run goes on and saves the page, and the page is there when you come back. The app never starts two runs for one review.
- The page is saved in the review. When you open the view again, a saved page that still fits is shown at once, and no run starts. A page is out of date when a change has new commits, when the issues changed, when a snippet no longer points at a change, or when the app has new rules for the page. Then the app holds the page back and writes it again when the view is open. After new commits arrive, press Refresh, and the open view writes the page again.
- If the tool fails, the view shows the reason and a **Try again** button. The app does not try again by itself. A try that gives no answer in 10 minutes is stopped.

**What the page holds.** The AI tool is told to pick code by one test: could a bug hide here, or could a wrong decision be spotted here? That means logic and branching, data flow, error handling, concurrency and ordering, security and permission rules, changes of a contract or of public behaviour, queries, configuration that changes behaviour, and a test only when it shows the intent or a missing case. It leaves out declarations that only mirror another change, wiring and plumbing, renames, formatting, imports, logging, comments, generated code, lock files, version bumps and test scaffolding.

- A page has at most 10 sections, "Everything else" included. The tool writes at most 9, usually 3 to 7, and fewer for a small change. If it writes more, the app asks it to merge or drop points, and after the last try it keeps the first 9 and says so in "Everything else".
- When no change needs thought, the page has only "Everything else", with a short sentence.

**A section.** It has:

- a title and one short paragraph for a bug hunt: what the code does now, what changed, and what to check.
- the code, as compact excerpts of the diff, with the syntax colours of the file panel. A snippet shows the changed lines of its range with at most one unchanged line around each change. Longer runs of unchanged lines fold into a row that opens on a click, and a long excerpt shows its first rows and a row "Show N more lines". The excerpts follow the Noise buttons. A section draws one block for each file, with the ranges in the order of the file.
- a footer with the files of the section. A click on a file opens it in the Linear view. A file shows a tick when it is viewed.
- an **Accept** button, and its own thread.

**Mirrors.** When several changes say the same thing, such as an interface and the class that implements it, the section shows the one place where the real change is, and lists the others in its footer as mirrors. A mirror has a dashed chip and no excerpt. Accept covers it like the other files.

**Everything else.** The last section is always "Everything else", and the app computes it from the real diffs. It holds every changed file that no section shows, and every changed line that no snippet picks. A change that a section already draws is never drawn again on the page. Changes that are only imports, comments or white space do not count, because the Code only level hides them. The AI tool does not list these files, and it may add one short sentence that names the categories that it left out.

- A file that is only partly left over shows only the lines that no section shows. Click a file to open its changes, and click "Open the file in the Linear view" for the whole file.
- If the sections show every change, the section does not appear.
- It has an Accept button and a thread, like any section.
- If a second section picks only lines that an earlier section draws, it says "These changes are shown in section N."

**The index.** The left column shows an index of the sections, in the place of the file tree. At the top is the progress, "N of M accepted". Each row has the number, the title, a mark (○ not accepted, ◐ accepted while a file waits for another section, ✓ accepted), how many of its files are viewed, and a mark for an open thread or a draft. "Everything else" is the last row.

- A click on a row goes to the section, opens it if it is collapsed, and moves the focus to it. The row of the section in view is highlighted while you scroll.
- The Up and Down keys walk the rows, Home and End go to the first and the last, and Enter goes to the section. The keys `n`, `p` and `v` do nothing in this view.
- The index has the width of the file tree, and the splitter resizes it. In a window narrower than 800 pixels it sits above the page, as the file tree does.

**Collapse and the sticky header.** Each section has a chevron that collapses it to its header and opens it again. A collapsed section still shows its number, title, "N of M files viewed", the Accept button, and marks for its open threads and drafts. "Collapse all" and "Expand all" sit near the progress line. The state is saved for each review, and a section with no saved state is open, unless it is accepted.

- The header of a section stays at the top of the page while you scroll through the section, and the next header pushes it away.
- Accept collapses the section and moves on: the next section that is not accepted goes to the top of the page. If none is left, the page goes to its end. Un-accept opens the section again and keeps its header where it is on the screen. A section that you open after the Accept stays open until you change it.
- A section that becomes accepted or not accepted in another way, such as a mark in the tree, collapses or opens in the same way, and the page does not scroll.

**Accept and Viewed.** Accept marks the files of the section as viewed, with the same rules as the Viewed box of the Linear view: the HEAD mark counts for the commits before it, the tree and its counter show the mark, and the marks stay in the review on this machine.

- A file that more than one section holds becomes viewed only when all of them are accepted. This includes a file that is partly in a section and partly in "Everything else". The first Accept leaves the file unviewed, and the tooltip of the file names the sections that it waits for. This way a file is never marked as read while one of its changes is not.
- The button turns into "Accepted". Press it again to take the accept back. The files of that section lose their viewed mark, because the section is no longer read. Another section that you accepted stays accepted.
- If you remove the viewed mark of a file in the tree, the sections that hold only that file stop being accepted. Accept sets the marks again.
- The top of the page shows how many sections are accepted and how many files are viewed. The line under it says how many files are in the sections and how many in "Everything else".

**The thread of a section.** The button "Comment on this section" opens a form. The comment goes to the host as a comment on the change, as the comments of the conversation do. It starts with the line `**Section: <title>**`, so people who read the change on the host see which section it is about. The app finds the threads by that line and shows them on the section, with their replies and their state. You can resolve and reopen a thread there, and you can also see it under the row in the Code changes tab.

- The comment goes to the open change that owns most files of the section. A merged or closed change takes no comment, and the section then shows its old threads only.
- **Save draft** keeps the comment in the review. The draft shows on the section, and you can edit it, delete it, or post it. Submit review posts it with the other drafts.
- If the AI writes the page again with a new title for a section, its old thread stays on the change but shows only in the Code changes tab.

**Checks.** The page is checked against the real diffs. Every snippet must point at a file of the review and hold a changed line, and its range must not be far wider than the changes in it. A mirror must be a changed file of the review. A section has a title, one paragraph and at least one snippet. The check never asks the tool to cover every file, because "Everything else" holds what the sections leave out. When the check fails, the tool must fix the page, and each message names the exact problem, for example the lines that did change. The app asks up to three times.

## 8. Acceptance criteria

![The Acceptance criteria tab](docs/images/criteria.png)

Each issue lists its criteria. **Validate ACs** asks the AI tool to check each criterion against the code of all the changes. It says met, partly met or not met, and gives the reason and links to the lines that show it. For a criterion that is not met, it can suggest a comment. A button adds the suggestion as a draft. The button is off when the change has new commits since the check or is no longer open.

## 9. The AI features

![The AI review box](docs/images/ai-review.png)

- **AI review.** The AI button opens a box. Choose a skill and a model, then start the review. A skill is a markdown file with review rules. One skill is built in. You can point the app at a folder of skill files whose front matter says they are for a code review. The run reads the review context, which is a folder of files that the app writes. It takes a few minutes, and it keeps going when you close the window. Each finding becomes a draft comment that starts with a robot mark, the lens and the severity. A finding with no line becomes a comment on the change.
- **Chat.** The button at the bottom right opens a chat about the whole review. A chat on one line is available from the gutter. The AI answers with the code of the repositories at hand. A code block of an answer has syntax colours when its fence names a known language, as in three backticks and `ts`. It can propose comments, open a file or mark files as viewed, as cards that you apply or not.
- **Tools.** Claude Code is the default. Codex and a custom command also work. The Prerequisites screen shows the choice. A custom command can use the placeholders `{prompt}`, `{instructions}`, `{model}`, `{effort}`, `{dir}` and `{session}`.
- The AI tools run with read-only tools. They cannot change a file, and nothing they write reaches a host without your action.

## 10. Prerequisites

The first screen shows what the app needs. Later, the menu Settings > Prerequisites… opens it again. The home screen has no button for it. `git` and a workspace folder are required. At least one host needs a token. The screen explains how to make a token for GitLab, GitHub and Jira, and the access each one needs. The app checks a token before it saves it. The AI tool is optional, and the screen shows its state.

## 11. Themes

The Theme menu lists System, Tokyo Night, Dracula, Nord, Gruvbox Dark, Solarized Dark and Paper. A tick marks the current theme, and the app saves the choice. System follows the colour scheme of the computer. Every theme also sets the colours of the code tokens. See "Syntax colours" in the section about the file panel.

## 12. Keys

- `1` to `4`: pick a tab. Ctrl+Tab and Ctrl+Shift+Tab: the next and the prior tab.
- Arrow keys, `*`: walk the file tree.
- `n` and `p`: the next and the prior file. `v` and Shift+V: mark and unmark.
- `c`: the next comment.
- Ctrl+F (Cmd+F on macOS): find text in the open file of the Diff tab.
- Enter sends a chat message, and Shift+Enter adds a line.
