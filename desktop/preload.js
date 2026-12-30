const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gmailFlowDesktop', {
  storageGet: (keys) => ipcRenderer.invoke('storage:get', keys),
  recoverExcelPaste: (fragment, plain) => ipcRenderer.invoke('gmail-flow:recover-excel-paste', fragment, plain),
  readAttachmentPdfPage: (bytes, page) => ipcRenderer.invoke('gmail-flow:read-attachment-pdf-page', bytes, page),
  readAttachmentPdfRange: (bytes, first, last) => ipcRenderer.invoke('gmail-flow:read-attachment-pdf-page', bytes, first, last),
  renderAttachmentPdfPage: (bytes, page, last) => ipcRenderer.invoke('gmail-flow:render-attachment-pdf-page', bytes, page, last),
  cancelAttachmentPdfPreview: () => ipcRenderer.invoke('gmail-flow:cancel-attachment-pdf-preview'),
  listInstalledFonts: () => ipcRenderer.invoke('mail:installed-fonts'),
  storageSet: (values) => ipcRenderer.invoke('storage:set', values),
  sendRuntimeMessage: (message) => ipcRenderer.invoke('runtime:message', message),
  getAuthToken: (options) => ipcRenderer.invoke('identity:get-auth-token', options),
  clearAuthTokens: () => ipcRenderer.invoke('identity:clear-auth-tokens'),
  removeCachedAuthToken: () => ipcRenderer.invoke('identity:remove-cached-token'),
  getProfileUserInfo: () => ipcRenderer.invoke('identity:get-profile'),
  listLoginBrowsers: () => ipcRenderer.invoke('connection:login-browsers'),
  listLoginBrowserProfiles: (browserId) => ipcRenderer.invoke('connection:login-browser-profiles', browserId),
  openWindow: () => ipcRenderer.invoke('window:show'),
  openWorkspace: () => ipcRenderer.invoke('workspace:open-main'),
  listSharedRosters: (projectId) => ipcRenderer.invoke('workspace:roster:sources', projectId),
  saveSharedRoster: (roster) => ipcRenderer.invoke('workspace:roster:library-save', roster),
  deleteSharedRoster: (rosterId) => ipcRenderer.invoke('workspace:roster:library-delete', rosterId),
  loadWorkspaceRoster: (projectId) => ipcRenderer.invoke('workspace:roster:get', projectId),
  saveWorkspaceRoster: (projectId, roster) => ipcRenderer.invoke('workspace:roster:save', projectId, roster),
  closeWindow: () => ipcRenderer.invoke('window:close-self'),
  openGoogleUrl: async (url) => {
    const response = await ipcRenderer.invoke('external:open-google', url);
    if (!response?.ok) throw new Error(response?.error || 'Gmail을 열지 못했습니다.');
    return response.data;
  },
  onStorageChanged: (listener) => {
    const wrapped = (_event, changes) => listener(changes);
    ipcRenderer.on('storage:changed', wrapped);
    return () => ipcRenderer.removeListener('storage:changed', wrapped);
  },
  onWorkspaceAccountChanged: (listener) => {
    const wrapped = (_event, payload) => listener(payload || {});
    ipcRenderer.on('workspace:account-changed', wrapped);
    return () => ipcRenderer.removeListener('workspace:account-changed', wrapped);
  }
});
