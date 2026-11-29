// Estado do modo Admin no navegador, compartilhado por Navbar, avatar de login e Atividade.
//
// Serve só à interface (mostrar menu, avatar e controles). Não é proteção: toda rota do Admin
// continua verificando a sessão no servidor (proxy.ts e lib/admin-guard.ts).
//
// Uma consulta a /api/admin/auth/status por aba: o resultado vale para as próximas montagens
// (inclusive a cópia da Navbar na tela de carregamento e as trocas de página). Consultas
// simultâneas são unidas. Login e logout (evento AUTH_CHANGED_EVENT) descartam o valor e
// consultam de novo; recarregar a página também. Falhas não ficam guardadas: a próxima montagem tenta outra vez.

import { useEffect, useSyncExternalStore } from "react";

export const AUTH_CHANGED_EVENT = "rumo-admin-auth-changed";

export type AdminStatusSnapshot = { authenticated: boolean; isLoaded: boolean };

const INITIAL: AdminStatusSnapshot = { authenticated: false, isLoaded: false };

export function createAdminStatusStore(fetchStatus: () => Promise<boolean>) {
  let snapshot = INITIAL;
  let confirmed = false;
  let inFlight: Promise<void> | null = null;
  let generation = 0;
  const listeners = new Set<() => void>();

  function publish(next: AdminStatusSnapshot) {
    if (next.authenticated === snapshot.authenticated && next.isLoaded === snapshot.isLoaded) return;
    snapshot = next;
    for (const listener of listeners) listener();
  }

  /** Consulta o servidor, a menos que o valor já esteja confirmado ou haja consulta em andamento. */
  function load(): Promise<void> {
    if (confirmed) return Promise.resolve();
    if (inFlight) return inFlight;
    const started = generation;
    const request = fetchStatus().then(
      (authenticated) => {
        if (started !== generation) return;
        confirmed = true;
        publish({ authenticated, isLoaded: true });
      },
      () => {
        if (started !== generation) return;
        // Sem resposta, a interface trata como visitante; o valor não fica guardado.
        publish({ authenticated: false, isLoaded: true });
      }
    );
    inFlight = request.finally(() => {
      if (started === generation) inFlight = null;
    });
    return inFlight;
  }

  /** Descarta o valor (login, logout) e consulta de novo; respostas antigas em andamento são ignoradas. */
  function refresh(): Promise<void> {
    generation += 1;
    confirmed = false;
    inFlight = null;
    return load();
  }

  /** Resultado já conhecido pela própria interface (login aceito, logout); o evento confirma depois. */
  function set(authenticated: boolean) {
    generation += 1;
    inFlight = null;
    confirmed = true;
    publish({ authenticated, isLoaded: true });
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    refresh,
    set,
  };
}

export type AdminStatusStore = ReturnType<typeof createAdminStatusStore>;

async function fetchAdminStatus() {
  const response = await fetch("/api/admin/auth/status", { method: "GET", cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as { authenticated?: boolean };
  return data.authenticated === true;
}

let browserStore: AdminStatusStore | null = null;

function getAdminStatusStore() {
  if (!browserStore) {
    const store = createAdminStatusStore(fetchAdminStatus);
    window.addEventListener(AUTH_CHANGED_EVENT, () => void store.refresh());
    browserStore = store;
  }
  return browserStore;
}

/** Atualiza a interface na hora, depois de um login aceito ou de um logout. */
export function setAdminAuthenticated(authenticated: boolean) {
  if (typeof window !== "undefined") getAdminStatusStore().set(authenticated);
}

const noopSubscribe = () => () => {};
const initialSnapshot = () => INITIAL;

export function useAdminStatus(): AdminStatusSnapshot {
  const store = typeof window === "undefined" ? null : getAdminStatusStore();
  const status = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : initialSnapshot,
    initialSnapshot
  );

  useEffect(() => {
    void store?.load();
  }, [store]);

  return status;
}
