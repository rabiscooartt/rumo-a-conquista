// Ponte mínima da janela principal do aplicativo.
// - No painel do agente (http://127.0.0.1): só ações do próprio app — ver o atalho atual, abrir as
//   Configurações e escolher o .exe em "Meus jogos". No dock dentro do OBS esta ponte não existe.
// - Na página de Configurações (arquivo local do app, aberta na mesma janela): as funções de
//   configuração, integrações e backup. Elas NÃO são expostas às páginas servidas por http.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("rumoApp", {
  hotkey: () => ipcRenderer.invoke("app:hotkey"),
  openSettings: () => ipcRenderer.invoke("app:open-settings"),
  // "Meus jogos": seletor do .exe do jogo (só devolve o caminho escolhido).
  pickExe: () => ipcRenderer.invoke("app:pick-exe"),
});

if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld("rumo", {
    backToMain: () => ipcRenderer.invoke("app:back-to-main"),
    getSettings: () => ipcRenderer.invoke("settings:get"),
    saveSettings: (input) => ipcRenderer.invoke("settings:save", input),
    pickFolder: () => ipcRenderer.invoke("settings:pick-folder"),
    // Integrações: a janela só envia credenciais novas; nunca recebe as guardadas.
    integrationsStatus: () => ipcRenderer.invoke("integrations:status"),
    saveObsPassword: (password) => ipcRenderer.invoke("integrations:save-obs-password", password),
    saveSiteToken: (token) => ipcRenderer.invoke("integrations:save-site-token", token),
    testIntegrations: () => ipcRenderer.invoke("integrations:test"),
    finishSetup: () => ipcRenderer.invoke("setup:finish"),
    // Backup e restauração.
    createBackup: (password) => ipcRenderer.invoke("backup:create", password),
    pickBackup: () => ipcRenderer.invoke("backup:pick"),
    inspectBackup: (file, password) => ipcRenderer.invoke("backup:inspect", { file, password }),
    cancelRestore: (id) => ipcRenderer.invoke("backup:cancel", id),
    restoreBackup: (id) => ipcRenderer.invoke("backup:restore", id),
  });
}
