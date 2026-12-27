import { app, BrowserWindow, Menu, shell } from 'electron'
import { CH } from '@shared/channels'
import { SYSTEM_THEME, THEMES } from '@shared/themes'

/** Application menu. The developer screen sits behind Developer > Read change by URL (file 05 phase 2). */
export function buildMenu(
  getWindow: () => BrowserWindow | null,
  currentTheme: string,
  chooseTheme: (id: string) => void,
  control: { on: boolean; toggle: (on: boolean) => void } = { on: false, toggle: () => undefined }
): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      {
        label: 'Theme',
        submenu: [{ id: SYSTEM_THEME, name: 'System' }, ...THEMES].map((t) => ({
          label: t.name,
          type: 'radio' as const,
          checked: t.id === currentTheme,
          click: () => chooseTheme(t.id)
        }))
      },
      {
        label: 'Settings',
        submenu: [
          // Lets an outside tool such as Claude Code control the open window through MCP. Off until the owner turns it on.
          { label: 'Allow Claude to control this window (MCP)', type: 'checkbox', checked: control.on, click: (item) => control.toggle(item.checked) },
          { label: 'Prerequisites…', click: () => getWindow()?.webContents.send(CH.menuOpenPrereq) },
          // The folder with the settings, the viewed marks and the other files of the app. Reading `shell` at the click lets a test replace it.
          { label: 'Show Settings Folder', click: () => void shell.openPath(app.getPath('userData')) }
        ]
      },
      {
        label: 'Developer',
        submenu: [{ label: 'Read change by URL…', click: () => getWindow()?.webContents.send(CH.menuOpenDev) }]
      },
      { role: 'windowMenu' }
    ])
  )
}
