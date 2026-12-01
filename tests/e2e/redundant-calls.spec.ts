import { expect, test, type Page } from "@playwright/test";
import { blockWrites, testCredentials } from "./helpers";

// A-06: o status do Admin é consultado uma vez por aba (não por componente nem por navegação) e a
// volta do foco à janela não relê o catálogo completo dentro de 60 s. Nenhum teste grava dados.

function countRequests(page: Page) {
  const counts = { status: 0, catalogFull: 0 };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/admin/auth/status") counts.status += 1;
    if (url.pathname === "/api/games/catalog" && url.searchParams.get("achievements") === "1") counts.catalogFull += 1;
  });
  return counts;
}

async function clickMenu(page: Page, label: string) {
  await page.locator('nav[aria-label="Navegação principal"] a', { hasText: new RegExp(`^${label}$`, "i") }).first().click();
  await page.waitForLoadState("networkidle");
}

test.describe("chamadas redundantes", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("status do Admin: uma consulta na carga e nenhuma ao navegar pelo menu", async ({ page }) => {
    await blockWrites(page);
    const counts = countRequests(page);
    await page.goto("/", { waitUntil: "networkidle" });
    expect(counts.status).toBe(1);

    for (const label of ["Biblioteca", "Atividade", "Reviews", "Início"]) {
      await clickMenu(page, label);
      await expect(page).toHaveURL(label === "Início" ? /\/$/ : new RegExp(label.toLowerCase()));
    }
    expect(counts.status, "navegação reaproveita o status já conhecido").toBe(1);
  });

  test("foco na janela dentro de 60 s não relê o catálogo completo", async ({ page }) => {
    await blockWrites(page);
    const counts = countRequests(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1_000);
    const afterLoad = counts.catalogFull;
    for (let i = 0; i < 3; i += 1) {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForTimeout(500);
    }
    await page.waitForLoadState("networkidle");
    expect(counts.catalogFull - afterLoad).toBe(0);
  });

  test("catálogo do servidor com menos de 60 s não é relido na carga", async ({ page }) => {
    await blockWrites(page);
    const counts = countRequests(page);
    // A primeira visita aquece o cache do servidor (60 s); 15 s depois, a página chega com um
    // catálogo de ~15 s. Com o limite antigo (10 s), o navegador baixava tudo de novo.
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(15_000);
    const before = counts.catalogFull;
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1_000);
    expect(counts.catalogFull - before).toBe(0);
  });

  test("atualização de jogos continua relendo o catálogo na hora", async ({ page }) => {
    await blockWrites(page);
    const counts = countRequests(page);
    await page.goto("/", { waitUntil: "networkidle" });
    const before = counts.catalogFull;
    await page.evaluate(() => window.dispatchEvent(new Event("rumo-a-conquista-games-updated")));
    await expect.poll(() => counts.catalogFull).toBe(before + 1);
  });

  test("login e logout atualizam a interface com uma confirmação cada", async ({ page }) => {
    await blockWrites(page);
    const counts = countRequests(page);
    await page.goto("/?adminLogin=1", { waitUntil: "networkidle" });
    expect(counts.status).toBe(1);

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const { user, password } = testCredentials();
    await dialog.getByLabel("Usuário").fill(user);
    await dialog.getByLabel("Senha").fill(password);
    await dialog.getByRole("button", { name: "Entrar" }).click();
    const avatarButton = page.getByRole("button", { name: "Abrir opções do Admin" });
    await expect(avatarButton).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(counts.status, "uma confirmação depois do login").toBe(2);

    // No modo Admin o menu troca "Biblioteca" por "Jogos": o estado compartilhado chegou à Navbar.
    const nav = page.locator('nav[aria-label="Navegação principal"]');
    await expect(nav.getByRole("link", { name: /^Jogos$/i })).toBeVisible();
    await clickMenu(page, "Atividade");
    await expect(page.getByRole("button", { name: "Abrir opções do Admin" })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Jogos$/i })).toBeVisible();
    expect(counts.status, "o modo Admin segue sem nova consulta ao navegar").toBe(2);

    await page.getByRole("button", { name: "Abrir opções do Admin" }).click();
    await page.getByRole("button", { name: "Sair do modo Admin" }).click();
    await expect(page.getByRole("img", { name: "Avatar do canal" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Abrir opções do Admin" })).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(counts.status, "uma confirmação depois do logout").toBe(3);
  });
});
