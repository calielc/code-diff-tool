import { contextBridge, ipcRenderer } from 'electron'
import { CH } from '../shared/channels'
import type { CodeDiffApi } from '../shared/types'

// Only typed functions are exposed. No raw ipcRenderer, no way to start a process.
const api: CodeDiffApi = {
  app: {
    checkTools: (fresh) => ipcRenderer.invoke(CH.checkTools, fresh),
    getState: () => ipcRenderer.invoke(CH.getState),
    findRootCandidate: () => ipcRenderer.invoke(CH.findRootCandidate),
    chooseRoot: () => ipcRenderer.invoke(CH.chooseRoot),
    setRoot: (path) => ipcRenderer.invoke(CH.setRoot, path)
  },
  local: { pick: () => ipcRenderer.invoke(CH.localPick), inspect: (dir) => ipcRenderer.invoke(CH.localInspect, dir) },
  people: { avatars: (urls) => ipcRenderer.invoke(CH.peopleAvatars, urls) },
  reviews: {
    addTo: (input) => ipcRenderer.invoke(CH.reviewsAddTo, input),
    list: () => ipcRenderer.invoke(CH.reviewsList),
    status: (slug, force) => ipcRenderer.invoke(CH.reviewsStatus, { slug, force }),
    revealLocal: (slug, iid) => ipcRenderer.invoke(CH.reviewsRevealLocal, { slug, iid }),
    check: (input) => ipcRenderer.invoke(CH.reviewsCheck, input),
    create: (input) => ipcRenderer.invoke(CH.reviewsCreate, input),
    open: (slug) => ipcRenderer.invoke(CH.reviewsOpen, slug),
    build: (slug) => ipcRenderer.invoke(CH.reviewsBuild, slug),
    cancelBuild: (slug) => ipcRenderer.invoke(CH.reviewsCancelBuild, slug),
    onBuildProgress: (cb) => {
      const listener = (_e: unknown, p: Parameters<typeof cb>[0]): void => cb(p)
      ipcRenderer.on(CH.reviewsBuildProgress, listener)
      return () => ipcRenderer.removeListener(CH.reviewsBuildProgress, listener)
    },
    deleteInfo: (slug) => ipcRenderer.invoke(CH.reviewsDeleteInfo, slug),
    delete: (slug) => ipcRenderer.invoke(CH.reviewsDelete, slug),
    rename: (slug, id) => ipcRenderer.invoke(CH.reviewsRename, { slug, id })
  },
  comments: {
    list: (slug) => ipcRenderer.invoke(CH.commentsList, slug),
    save: (slug, comment) => ipcRenderer.invoke(CH.commentsSave, { slug, comment }),
    remove: (slug, id) => ipcRenderer.invoke(CH.commentsRemove, { slug, id }),
    post: (slug, comment, draft) => ipcRenderer.invoke(CH.commentsPost, { slug, comment, draft })
  },
  notes: {
    delete: (slug, mr, noteId) => ipcRenderer.invoke(CH.notesDelete, { slug, mr, noteId }),
    edit: (slug, mr, noteId, body) => ipcRenderer.invoke(CH.notesEdit, { slug, mr, noteId, body })
  },
  threads: {
    resolve: (slug, mr, thread, resolved) => ipcRenderer.invoke(CH.threadsResolve, { slug, mr, thread, resolved }),
    read: (slug, mr) => ipcRenderer.invoke(CH.threadsRead, { slug, mr })
  },
  review: { submit: (input) => ipcRenderer.invoke(CH.reviewSubmit, input) },
  watch: {
    start: (slug, heads) => ipcRenderer.invoke(CH.watchStart, { slug, heads }),
    stop: (slug) => ipcRenderer.invoke(CH.watchStop, slug),
    onEvent: (cb) => {
      const listener = (_e: unknown, m: Parameters<typeof cb>[0]): void => cb(m)
      ipcRenderer.on(CH.watchEvent, listener)
      return () => ipcRenderer.removeListener(CH.watchEvent, listener)
    }
  },
  issues: {
    getFile: (slug, key) => ipcRenderer.invoke(CH.issuesGetFile, { slug, key }),
    add: (slug, values) => ipcRenderer.invoke(CH.issuesAdd, { slug, values }),
    pickFiles: () => ipcRenderer.invoke(CH.issuesPickFiles),
    addFiles: (slug, pick) => ipcRenderer.invoke(CH.issuesAddFiles, { slug, pick })
  },
  chat: {
    start: (req) => ipcRenderer.invoke(CH.chatStart, req),
    cancel: (id) => ipcRenderer.invoke(CH.chatCancel, id),
    onEvent: (cb) => {
      const listener = (_e: unknown, m: Parameters<typeof cb>[0]): void => cb(m)
      ipcRenderer.on(CH.chatEvent, listener)
      return () => ipcRenderer.removeListener(CH.chatEvent, listener)
    }
  },
  sections: {
    get: (slug) => ipcRenderer.invoke(CH.sectionsGet, slug),
    start: (slug) => ipcRenderer.invoke(CH.sectionsStart, slug),
    onState: (cb) => {
      const listener = (_e: unknown, m: Parameters<typeof cb>[0]): void => cb(m)
      ipcRenderer.on(CH.sectionsState, listener)
      return () => ipcRenderer.removeListener(CH.sectionsState, listener)
    }
  },
  ai: {
    get: (slug) => ipcRenderer.invoke(CH.aiGet, slug),
    start: (req) => ipcRenderer.invoke(CH.aiStart, req),
    stop: (slug, kind) => ipcRenderer.invoke(CH.aiStop, { slug, kind }),
    setPicks: (p) => ipcRenderer.invoke(CH.aiPicks, p),
    pickSkillsFolder: (slug) => ipcRenderer.invoke(CH.aiPickSkills, slug),
    onChanged: (cb) => {
      const listener = (_e: unknown, m: Parameters<typeof cb>[0]): void => cb(m)
      ipcRenderer.on(CH.aiChanged, listener)
      return () => ipcRenderer.removeListener(CH.aiChanged, listener)
    }
  },
  llm: {
    get: () => ipcRenderer.invoke(CH.llmGet),
    set: (config) => ipcRenderer.invoke(CH.llmSet, config)
  },
  access: {
    save: (input) => ipcRenderer.invoke(CH.accessSave, input),
    remove: (kind, host) => ipcRenderer.invoke(CH.accessRemove, { kind, host })
  },
  dev: { readChange: (url) => ipcRenderer.invoke(CH.devReadChange, url) },
  prefs: {
    get: () => ipcRenderer.invoke(CH.prefsGet),
    set: (scope, key, value) => ipcRenderer.invoke(CH.prefsSet, { scope, key, value })
  },
  viewed: {
    get: () => ipcRenderer.invoke(CH.viewedGet),
    change: (add, remove) => ipcRenderer.invoke(CH.viewedChange, { add, remove })
  },
  theme: {
    get: () => ipcRenderer.invoke(CH.themeGet),
    choose: (id) => ipcRenderer.invoke(CH.themeChoose, id),
    onSet: (cb) => {
      const listener = (_e: unknown, id: string): void => cb(id)
      ipcRenderer.on(CH.themeSet, listener)
      return () => ipcRenderer.removeListener(CH.themeSet, listener)
    }
  },
  commits: {
    list: (a) => ipcRenderer.invoke(CH.commitsList, a),
    file: (a) => ipcRenderer.invoke(CH.commitsFile, a),
    byFile: (a) => ipcRenderer.invoke(CH.commitsByFile, a),
    ofChange: (a) => ipcRenderer.invoke(CH.commitsOfChange, a)
  },
  images: {
    read: (a) => ipcRenderer.invoke(CH.imagesRead, a)
  },
  launch: {
    take: () => ipcRenderer.invoke(CH.launchTake),
    onNew: (cb) => {
      const listener = (): void => cb()
      ipcRenderer.on(CH.launchNew, listener)
      return () => ipcRenderer.removeListener(CH.launchNew, listener)
    }
  },
  changes: {
    mine: (scope) => ipcRenderer.invoke(CH.changesMine, scope),
    snapshot: (req) => ipcRenderer.invoke(CH.changesSnapshot, req),
    dropSnapshots: (urls) => ipcRenderer.invoke(CH.changesDropSnapshots, { urls }),
    submit: (req) => ipcRenderer.invoke(CH.changesSubmit, req)
  },
  control: {
    onRequest: (cb) => {
      const listener = (_e: unknown, m: Parameters<typeof cb>[0]): void => cb(m)
      ipcRenderer.on(CH.controlRequest, listener)
      return () => ipcRenderer.removeListener(CH.controlRequest, listener)
    },
    reply: (id, answer) => ipcRenderer.invoke(CH.controlReply, { id, answer })
  },
  update: {
    get: () => ipcRenderer.invoke(CH.updateGet),
    install: () => ipcRenderer.invoke(CH.updateInstall),
    onChanged: (cb) => {
      const listener = (_e: unknown, s: Parameters<typeof cb>[0]): void => cb(s)
      ipcRenderer.on(CH.updateChanged, listener)
      return () => ipcRenderer.removeListener(CH.updateChanged, listener)
    }
  },
  events: {
    onOpenDev: (cb) => {
      const listener = (): void => cb()
      ipcRenderer.on(CH.menuOpenDev, listener)
      return () => ipcRenderer.removeListener(CH.menuOpenDev, listener)
    },
    onOpenPrereq: (cb) => {
      const listener = (): void => cb()
      ipcRenderer.on(CH.menuOpenPrereq, listener)
      return () => ipcRenderer.removeListener(CH.menuOpenPrereq, listener)
    }
  },
  system: {
    copyText: (text) => ipcRenderer.invoke(CH.copyText, text),
    openExternal: (url) => ipcRenderer.invoke(CH.openExternal, url)
  }
}

contextBridge.exposeInMainWorld('codeDiff', api)
