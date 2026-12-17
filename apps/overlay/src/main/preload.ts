// Bridge between the panel and the main process. The panel never gets Node access.
import { contextBridge, ipcRenderer } from 'electron';

const on = (channel: string) => (cb: (payload: any) => void) => {
  const h = (_e: unknown, p: unknown) => cb(p);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('get-state'),
  setConfig: (patch: unknown) => ipcRenderer.invoke('set-config', patch),
  analyzeText: (text: string) => ipcRenderer.invoke('analyze-text', text),
  spend: () => ipcRenderer.invoke('spend'),
  refreshPrices: () => ipcRenderer.invoke('refresh-prices'),
  priceFilters: () => ipcRenderer.invoke('price-filters'),
  priceCheck: (filters: unknown, fresh?: boolean) => ipcRenderer.invoke('price-check', filters, fresh),
  exchangeCheck: (fresh?: boolean) => ipcRenderer.invoke('exchange-check', fresh),
  ladders: () => ipcRenderer.invoke('ladders'),
  findAlternatives: () => ipcRenderer.invoke('find-alternatives'),
  catalog: () => ipcRenderer.invoke('catalog'),
  aiChat: (message: string) => ipcRenderer.invoke('ai-chat', message),
  aiChatNew: () => ipcRenderer.send('ai-chat-new'),
  aiCancel: () => ipcRenderer.send('ai-cancel'),
  focusGame: () => ipcRenderer.send('focus-game'),
  panelHold: (v: boolean) => ipcRenderer.send('panel-hold', v),
  panelRect: (r: { x: number; y: number; width: number; height: number } | null) => ipcRenderer.send('panel-rect', r),
  openExternal: (url: string) => ipcRenderer.send('open-external', url),
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  installUpdate: () => ipcRenderer.send('update-install'),
  scanImage: (file: string) => ipcRenderer.invoke('scan-image', file),
  onAnalysis: on('analysis'),
  onConfig: on('config'),
  onToast: on('toast'),
  onPanel: on('panel'),
  onInteractive: on('interactive'),
  onAttached: on('attached'),
  onPrices: on('prices'),
  onAiDelta: on('ai-delta'),
  onAiStatus: on('ai-status'),
  onAiChat: on('ai-chat'),
  onUpdate: on('update'),
  onDismiss: on('dismiss'),
  onMarks: on('marks'),
});
