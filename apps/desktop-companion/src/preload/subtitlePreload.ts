import { contextBridge, ipcRenderer } from "electron";
import type { SubtitleFrame } from "../shared/subtitleFrame";
contextBridge.exposeInMainWorld("subtitleStudio", {
  onFrame(callback: (frame: SubtitleFrame) => void): void {
    ipcRenderer.on("subtitle:frame", (_event, frame: SubtitleFrame) => callback(frame));
  }
});
