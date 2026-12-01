import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdminStatusStore } from "../../lib/adminStatus.ts";

/** Servidor simulado: cada consulta fica pendente até responder(). */
function setup() {
  const calls: Array<{ resolve: (value: boolean) => void; reject: (error: Error) => void }> = [];
  const store = createAdminStatusStore(
    () => new Promise<boolean>((resolve, reject) => calls.push({ resolve, reject }))
  );
  const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };
  return { store, calls, flush };
}

test("Navbar, avatar e Atividade montando juntos: uma consulta e o mesmo estado", async () => {
  const { store, calls, flush } = setup();
  const seen: boolean[] = [];
  store.subscribe(() => seen.push(store.getSnapshot().authenticated));
  // Três consumidores pedem o status ao montar, no mesmo instante.
  const loads = [store.load(), store.load(), store.load()];
  assert.equal(calls.length, 1, "consultas simultâneas unidas");
  assert.deepEqual(store.getSnapshot(), { authenticated: false, isLoaded: false });
  calls[0].resolve(true);
  await Promise.all(loads);
  await flush();
  assert.deepEqual(store.getSnapshot(), { authenticated: true, isLoaded: true });
  assert.deepEqual(seen, [true], "uma única notificação para todos");
});

test("navegação (novas montagens, inclusive a Navbar da tela de carregamento) não consulta de novo", async () => {
  const { store, calls, flush } = setup();
  void store.load();
  calls[0].resolve(false);
  await flush();
  for (let i = 0; i < 8; i += 1) await store.load();
  assert.equal(calls.length, 1);
  assert.deepEqual(store.getSnapshot(), { authenticated: false, isLoaded: true });
});

test("login: o evento descarta o valor e confirma com o servidor uma vez", async () => {
  const { store, calls, flush } = setup();
  void store.load();
  calls[0].resolve(false);
  await flush();

  store.set(true); // login aceito: a interface muda na hora
  assert.deepEqual(store.getSnapshot(), { authenticated: true, isLoaded: true });
  const confirm = store.refresh(); // evento AUTH_CHANGED_EVENT
  void store.load();
  assert.equal(calls.length, 2, "uma confirmação, mesmo com outros pedidos");
  calls[1].resolve(true);
  await confirm;
  assert.equal(store.getSnapshot().authenticated, true);
  await store.load();
  assert.equal(calls.length, 2);
});

test("logout: o estado cai na hora e a confirmação do servidor mantém visitante", async () => {
  const { store, calls, flush } = setup();
  void store.load();
  calls[0].resolve(true);
  await flush();
  store.set(false);
  assert.equal(store.getSnapshot().authenticated, false);
  void store.refresh();
  calls[1].resolve(false);
  await flush();
  assert.deepEqual(store.getSnapshot(), { authenticated: false, isLoaded: true });
});

test("resposta antiga que chega depois de um login/logout é ignorada", async () => {
  const { store, calls, flush } = setup();
  void store.load(); // consulta 0, ainda sem resposta
  store.set(false); // logout aplicado
  void store.refresh(); // consulta 1
  calls[0].resolve(true); // resposta velha (sessão anterior)
  await flush();
  assert.equal(store.getSnapshot().authenticated, false);
  calls[1].resolve(false);
  await flush();
  assert.equal(store.getSnapshot().authenticated, false);
});

test("falha não fica presa: a interface trata como visitante e a próxima montagem tenta de novo", async () => {
  const { store, calls, flush } = setup();
  void store.load();
  calls[0].reject(new Error("rede"));
  await flush();
  assert.deepEqual(store.getSnapshot(), { authenticated: false, isLoaded: true });
  void store.load();
  assert.equal(calls.length, 2, "nova tentativa depois da falha");
  calls[1].resolve(true);
  await flush();
  assert.equal(store.getSnapshot().authenticated, true);
  await store.load();
  assert.equal(calls.length, 2, "depois do sucesso, fica guardado");
});

test("recarga da página: uma instância nova começa vazia e consulta o servidor", async () => {
  const first = setup();
  void first.store.load();
  first.calls[0].resolve(true);
  await first.flush();
  const reloaded = setup();
  assert.deepEqual(reloaded.store.getSnapshot(), { authenticated: false, isLoaded: false });
  void reloaded.store.load();
  assert.equal(reloaded.calls.length, 1);
  reloaded.calls[0].resolve(true);
  await reloaded.flush();
  assert.equal(reloaded.store.getSnapshot().authenticated, true);
});

test("assinantes que saem não recebem mais notificações", async () => {
  const { store, calls, flush } = setup();
  let count = 0;
  const off = store.subscribe(() => (count += 1));
  off();
  void store.load();
  calls[0].resolve(true);
  await flush();
  assert.equal(count, 0);
});
