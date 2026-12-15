import {
  GLOBAL_CANVAS_NOTES_LOAD,
  GLOBAL_CANVAS_NOTES_SAVE
} from '../../shared/global-canvas/global-canvas-notes'
import { GlobalCanvasNotesStore } from '../persistence/global-canvas-notes-store'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { isTrustedUIRendererMainFrame } from './ui'

export function registerGlobalCanvasNotesHandlers(
  profileDirectory: string,
  ipc: IpcHandleRegistrar
): void {
  const notes = new GlobalCanvasNotesStore(profileDirectory)
  ipc.handle(GLOBAL_CANVAS_NOTES_LOAD, (event) => {
    if (!isTrustedUIRendererMainFrame(event)) {
      throw new Error('Global Canvas notes require the main Orca window.')
    }
    return notes.load()
  })
  ipc.handle(GLOBAL_CANVAS_NOTES_SAVE, (event, request: unknown) => {
    if (!isTrustedUIRendererMainFrame(event)) {
      throw new Error('Global Canvas notes require the main Orca window.')
    }
    return notes.save(request)
  })
}
