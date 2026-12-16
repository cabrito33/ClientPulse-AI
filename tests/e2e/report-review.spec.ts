import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { olderA, revisionB, reviewWindow } from "../fixtures/report-review.mjs";

const fixture = "http://127.0.0.1:54329";
const north = "33333333-3333-4333-8333-333333333333";
const south = "33333333-3333-4333-8333-333333333334";
const foreign = "33333333-3333-4333-8333-333333333341";
const target = (clientId = north, revision?: string) => `/dashboard/clients/${clientId}/report-review?${new URLSearchParams({
  start: reviewWindow.windowStart, end: reviewWindow.windowEnd, ...(revision ? { revision } : {}),
})}`;
const approve = (page: Page) => page.getByRole("button", { name: "Aprovar esta revisão" });
const claimChecks = (page: Page) => page.getByRole("checkbox", { name: /Revisei o suporte factual/ });
const confirmation = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true });
const alert = (page: Page) => page.locator("main").getByRole("alert");

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill("manager@example.test");
  await page.getByLabel("Palavra-passe", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function confirm(page: Page) {
  await expect(claimChecks(page).first()).toBeVisible();
  for (const check of await claimChecks(page).all()) await check.check();
  await confirmation(page, "Confirmo o conteúdo apresentado").check();
  await confirmation(page, "Confirmo o destinatário de e-mail").check();
  await expect(approve(page)).toBeEnabled();
}

test.beforeEach(async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: { preview: true, connected: true } });
  await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  await login(page);
});

test("opens scoped evidence from preview and recovers a lost approval acknowledgement", async ({ page, request }, info) => {
  await page.goto(`/dashboard/clients/${north}/report-settings`);
  await page.getByRole("button", { name: "Pré-visualizar tarefas" }).click();
  await page.getByRole("link", { name: "Abrir revisão deste período" }).click();
  await expect(page.getByRole("heading", { name: "Atelier Norte (dados sintéticos)" })).toBeVisible();
  await expect(page.getByText(/Alternativa determinística/)).toBeVisible();
  await expect(page.getByText("Suporte factual por confirmar")).toHaveCount(2);
  const disclosure = page.getByText("Evidências da afirmação 1.1 (1)", { exact: true });
  await disclosure.focus();
  await disclosure.press("Enter");
  await expect(page.getByText("Rever a navegação do catálogo", { exact: true })).toBeVisible();
  await expect(claimChecks(page).first()).not.toBeChecked();
  await page.getByText("Evidências da afirmação 2.1 (1)", { exact: true }).click();
  await expect(page.getByText("Validar o protótipo <em>acessibilidade</em>", { exact: true })).toBeVisible();
  await expect(page.locator("main em")).toHaveCount(0);
  await expect(page.getByText("CONFIDENTIAL_EXCLUDED_SENTINEL")).toHaveCount(0);
  await expect(page.getByText("gestor+relatorios@atelier.example.test")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (process.env.DP08_SCREENSHOTS === "1") {
    const directory = "docs/project-2/evidence";
    await mkdir(directory, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => globalThis.scrollTo(0, 0));
    await page.screenshot({ path: `${directory}/dp08-${info.project.name}.png`, fullPage: true, animations: "disabled" });
  }
  await expect(approve(page)).toBeDisabled();
  await claimChecks(page).last().check();
  await confirmation(page, "Confirmo o conteúdo apresentado").check();
  await confirmation(page, "Confirmo o destinatário de e-mail").check();
  await expect(approve(page)).toBeDisabled();
  await claimChecks(page).first().check();
  await confirmation(page, "Confirmo o conteúdo apresentado").uncheck();
  await expect(approve(page)).toBeDisabled();
  await confirmation(page, "Confirmo o conteúdo apresentado").check();
  await confirmation(page, "Confirmo o destinatário de e-mail").uncheck();
  await expect(approve(page)).toBeDisabled();
  await confirmation(page, "Confirmo o destinatário de e-mail").check();
  await request.post(`${fixture}/__test/review-next`, { data: { operation: "approveRevision", lost: true } });
  await approve(page).click();
  await expect(page.getByText("A aprovação foi confirmada pela consulta do estado.")).toBeVisible();
  await expect(page.getByText("Aprovação efetiva", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: /enviar/i })).toHaveCount(0);
  const state = await (await request.get(`${fixture}/__test/state`)).json();
  const grants = state.reviewRequests.filter((call: { operation: string }) => call.operation === "approveRevision");
  expect(grants).toHaveLength(1);
  expect(grants[0]).toMatchObject({ clientId: north, ...reviewWindow, confirmation: {
    version: "review-v1", claimIds: ["1.1", "2.1"], claimsReviewed: true, deliverableConfirmed: true, recipientConfirmed: true,
  } });
  expect(state.functionCalls).toEqual(["preview-report"]);
});

test("keeps historical and foreign scope private and handles diagnostic and malformed revisions", async ({ page, request }) => {
  await page.goto(target(north, olderA));
  await expect(page.getByText("Histórica · só leitura")).toBeVisible();
  await expect(approve(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar afirmações" })).toHaveCount(0);
  await page.goto(target(north, revisionB));
  await expect(alert(page)).toContainText("não tens acesso");
  await expect(page.getByText("Validar a entrega do Estúdio Sul")).toHaveCount(0);
  await page.goto(target(foreign));
  await expect(alert(page)).toContainText("não tens acesso");
  await page.goto(target(south));
  await expect(page.getByText("A entrega do Estúdio Sul foi validada.").first()).toBeVisible();
  await expect(page.getByText("A navegação do catálogo foi revista.")).toHaveCount(0);
  await request.post(`${fixture}/__test/review-next`, { data: { operation: "readRevision", malformed: true } });
  await page.getByRole("button", { name: "Atualizar estado" }).click();
  await expect(alert(page)).toContainText("Não foi possível carregar");
  await expect(approve(page)).toBeDisabled();
  await expect(page.getByText("CONFIDENTIAL_EXCLUDED_SENTINEL")).toHaveCount(0);
  await request.post(`${fixture}/__test/review-next`, { data: { operation: "readRevision", code: "unauthenticated", status: 401 } });
  await page.getByRole("button", { name: "Atualizar estado" }).click();
  await expect(alert(page)).toContainText("A sessão terminou");
  await expect(page.getByText("A entrega do Estúdio Sul foi validada.")).toHaveCount(0);
  await expect(page.getByText("gestor@estudio.example.test")).toHaveCount(0);
  await request.post(`${fixture}/__test/reset`, { data: { preview: true, reviewDiagnostic: true } });
  await page.goto(target());
  await expect(page.getByText("Apenas diagnóstico")).toBeVisible();
  await expect(page.getByText("A geração terminou sem um candidato validado.")).toBeVisible();
  await expect(approve(page)).toHaveCount(0);
});

test("saves immutable corrections, rejects off-snapshot evidence, and blocks an empty report", async ({ page }) => {
  await page.goto(target());
  await confirm(page);
  await page.getByRole("button", { name: "Assinalar afirmação 1.1 sem suporte" }).click();
  await expect(page.getByText("Sem suporte confirmado. Corrige ou remove a afirmação.")).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  const loaded = await (await page.request.post("/api/report-review", { data: {
    operation: "readRevision", clientId: north, ...reviewWindow,
  } })).json();
  const wrong = await page.request.post("/api/report-review", { data: {
    operation: "saveRevision", clientId: north, ...reviewWindow, expectedRevisionId: loaded.revision.revisionId,
    candidate: { sections: [{ type: "done", claims: [{ text: "Inválida", evidenceIds: ["task-42"] }] }] },
  } });
  expect(wrong.status()).toBe(422);
  expect(await wrong.json()).toEqual({ code: "invalid_candidate" });
  await page.getByRole("button", { name: "Editar afirmações" }).click();
  await expect(approve(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Atualizar estado" })).toBeDisabled();
  await page.getByRole("button", { name: "Guardar correção" }).click();
  await expect(page.getByText("Correção guardada. Revê a nova revisão antes de aprovar.")).toBeVisible();
  const updated = await (await page.request.post("/api/report-review", { data: {
    operation: "readRevision", clientId: north, ...reviewWindow,
  } })).json();
  expect(updated.revision.revisionId).not.toBe(loaded.revision.revisionId);
  expect(updated.revision.renderDigest).toBe(loaded.revision.renderDigest);
  await expect(claimChecks(page).first()).not.toBeChecked();
  await expect(confirmation(page, "Confirmo o conteúdo apresentado")).not.toBeChecked();
  await expect(confirmation(page, "Confirmo o destinatário de e-mail")).not.toBeChecked();
  await confirm(page);
  await approve(page).click();
  await expect(page.getByText("Aprovação confirmada.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Editar afirmações" }).click();
  await page.getByLabel("Texto da afirmação 1.1", { exact: true }).fill("O rótulo do catálogo foi revisto.");
  await page.getByRole("button", { name: "Remover afirmação 2.1", exact: true }).click();
  await page.getByRole("button", { name: "Guardar correção" }).click();
  await expect(page.getByText("O rótulo do catálogo foi revisto.").first()).toBeVisible();
  await expect(page.getByText("Esta correção exige nova aprovação.")).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await page.getByRole("button", { name: "Editar afirmações" }).click();
  await page.getByRole("button", { name: "Remover afirmação 1.1", exact: true }).click();
  await page.getByRole("button", { name: "Guardar correção" }).click();
  await expect(page.getByText("Relatório vazio", { exact: true })).toBeVisible();
  await expect(approve(page)).toHaveCount(0);
});

test("clears confirmations on a changed recipient and handles a lost save without replay", async ({ page, request }) => {
  await page.goto(target());
  await confirm(page);
  await request.post(`${fixture}/__test/review-update`, { data: { clientId: north, destination: "novo@atelier.example.test" } });
  await approve(page).click();
  await expect(alert(page)).toContainText("O destinatário mudou");
  await expect(page.getByText("novo@atelier.example.test")).toBeVisible();
  await expect(confirmation(page, "Confirmo o destinatário de e-mail")).not.toBeChecked();
  await expect(claimChecks(page).first()).not.toBeChecked();
  await page.getByRole("button", { name: "Editar afirmações" }).click();
  await page.getByLabel("Texto da afirmação 1.1", { exact: true }).fill("A revisão do catálogo foi concluída.");
  await request.post(`${fixture}/__test/review-next`, { data: { operation: "saveRevision", lost: true, hold: true } });
  await page.getByRole("button", { name: "Guardar correção" }).click();
  await expect(page.getByRole("status")).toContainText("A guardar a correção");
  await expect(page.getByRole("button", { name: "Atualizar estado" })).toBeDisabled();
  await expect(approve(page)).toBeDisabled();
  await expect.poll(async () => (await (await request.get(`${fixture}/__test/state`)).json()).reviewRequests
    .filter((call: { operation: string }) => call.operation === "saveRevision").length).toBe(1);
  await request.post(`${fixture}/__test/review-release`, { data: {} });
  await expect(page.getByRole("status")).toContainText("A gravação ficou por confirmar");
  await expect(alert(page)).toContainText("A revisão corrente mudou");
  await expect(page.getByText("Comparar texto por guardar")).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  expect((await (await request.get(`${fixture}/__test/state`)).json()).reviewRequests
    .filter((call: { operation: string }) => call.operation === "saveRevision")).toHaveLength(1);
  await request.post(`${fixture}/__test/review-update`, { data: { clientId: north, contextChanged: true } });
  await page.getByRole("button", { name: "Atualizar estado" }).click();
  await expect(page.getByText("A configuração ou a atribuição mudou. A revisão está disponível só para leitura.")).toBeVisible();
  await expect(approve(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar afirmações" })).toHaveCount(0);
});

test("discards a delayed private response when navigating to another client", async ({ page, request }) => {
  await page.goto(target());
  await expect(page.getByText("A navegação do catálogo foi revista.").first()).toBeVisible();
  await request.post(`${fixture}/__test/review-next`, { data: { operation: "readRevision", hold: true } });
  await page.getByRole("button", { name: "Atualizar estado" }).click();
  await expect(page.getByRole("status")).toContainText("A atualizar");
  await expect(page.getByRole("button", { name: "Editar afirmações" })).toBeDisabled();
  await expect(approve(page)).toBeDisabled();
  await page.goto(target(south));
  await expect(page.getByRole("heading", { name: "Estúdio Sul (dados sintéticos)" })).toBeVisible();
  await request.post(`${fixture}/__test/review-release`, { data: {} });
  await expect(page.getByText("A entrega do Estúdio Sul foi validada.").first()).toBeVisible();
  await expect(page.getByText("A navegação do catálogo foi revista.")).toHaveCount(0);
  await expect(claimChecks(page).first()).not.toBeChecked();
});

for (const changeRecipient of [true, false]) {
  test(`marks approval unconfirmed until a fresh read ${changeRecipient ? "detects a changed recipient" : "restores a valid approval"}`,
    async ({ page, request }) => {
      await page.goto(target());
      await confirm(page);
      await approve(page).click();
      const effective = page.getByText("Aprovação efetiva", { exact: true });
      const coverage = page.getByText("Coberta pela aprovação efetiva", { exact: true });
      const refresh = page.getByRole("button", { name: "Atualizar estado" });
      const edit = page.getByRole("button", { name: "Editar afirmações" });
      const calls = async () => (await (await request.get(`${fixture}/__test/state`)).json())
        .reviewRequests as { operation: string }[];
      await expect(effective).toHaveCount(2);
      await expect(coverage).toHaveCount(2);
      if (changeRecipient) {
        await request.post(`${fixture}/__test/review-update`, { data: { clientId: north, destination: "nova-revisao@atelier.example.test" } });
      }

      const before = (await calls()).length;
      await request.post(`${fixture}/__test/review-next`, { data: { operation: "readRevision",
        hold: true, code: "revision_unavailable", status: 503 } });
      await refresh.click();
      await expect.poll(async () => (await calls()).length).toBe(before + 1);
      await expect(page.getByRole("status")).toContainText("A atualizar a revisão");
      await expect(effective).toHaveCount(0, { timeout: 3000 });
      await expect(coverage).toHaveCount(0);
      await expect(page.getByText("Última aprovação conhecida", { exact: true })).toBeVisible();
      await expect(edit).toBeDisabled();
      await request.post(`${fixture}/__test/review-release`, { data: {} });
      await expect(alert(page)).toContainText("Não foi possível carregar");
      await expect(effective).toHaveCount(0);
      await expect(coverage).toHaveCount(0);
      await expect(page.getByText("Estado da aprovação por confirmar", { exact: true })).toBeVisible();
      await expect(edit).toHaveCount(0);
      await expect(approve(page)).toHaveCount(0);

      await refresh.click();
      if (changeRecipient) {
        await expect(page.getByText("A aprovação anterior deixou de estar efetiva.")).toBeVisible();
        await expect(page.getByText("nova-revisao@atelier.example.test")).toBeVisible();
        await expect(effective).toHaveCount(0);
        for (const check of await claimChecks(page).all()) await expect(check).not.toBeChecked();
        await expect(confirmation(page, "Confirmo o conteúdo apresentado")).not.toBeChecked();
        await expect(confirmation(page, "Confirmo o destinatário de e-mail")).not.toBeChecked();
        await expect(approve(page)).toBeDisabled();
        await confirm(page);
      } else {
        await expect(effective).toHaveCount(2);
        await expect(coverage).toHaveCount(2);
        await expect(edit).toBeEnabled();
      }
      expect((await calls()).filter(call => call.operation === "approveRevision")).toHaveLength(1);
    });
}
