import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs/promises';

const fixture = 'http://127.0.0.1:54329';
const clientId = '33333333-3333-4333-8333-333333333333';
const siblingId = '33333333-3333-4333-8333-333333333334';
const configId = '33333333-3333-4333-8333-333333333336';
const token = '55555555-5555-4555-8555-555555555555';

async function capture(page: Page, name: string, info: TestInfo) {
  await expect(page.locator('body')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (process.env.CAPTURE_UI !== '1') return;
  // Recharts animates with JavaScript (1500ms), outside screenshot CSS animation controls.
  for (const chart of await page.locator('.recharts-wrapper').all()) {
    await chart.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1700);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const directory = `docs/UI/${name}`;
  await fs.mkdir(directory, { recursive: true });
  // Chromium can transiently reject a tall full-page capture; retry only artifact capture.
  await expect(async () => {
    await page.screenshot({ path: `${directory}/${info.project.name}.png`, fullPage: true, animations: 'disabled' });
  }).toPass({ timeout: 5000 });
  // DOM snapshot of the running implementation, not a design-tool export.
  // Drop executable scripts, Next serialized payloads and development overlays.
  const html = await page.evaluate(() => {
    const doc = document.documentElement.cloneNode(true) as HTMLElement;
    doc.querySelectorAll('script,nextjs-portal').forEach(node => node.remove());
    doc.querySelectorAll('input').forEach(node => node.removeAttribute('value'));
    return '<!DOCTYPE html>\n<!-- Runtime DOM snapshot; local test fixtures; not Google Stitch. Styles reference the local Next build. -->\n' + doc.outerHTML;
  });
  await fs.writeFile(`${directory}/${info.project.name}.html`, html);
}
async function login(page: Page, next = '/dashboard') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('E-mail', { exact: true }).fill('manager@example.test');
  await page.getByLabel('Palavra-passe', { exact: true }).fill('fixture-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${next.replaceAll('/', '\\/')}$`));
}
test.beforeEach(async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: {} });
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
  });
});

test('Public navigation, email confirmation and login errors', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await capture(page, 'landing', info);
  const anchors = await page.locator('a[href^="#"], a[href^="/#"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')!.split('#')[1]));
  for (const anchor of anchors) await expect(page.locator(`[id="${anchor}"]`)).toHaveCount(1);
  await expect(page.locator('a[href*="demo-abc"],a[href*="rpt-atelier"]')).toHaveCount(0);
  await page.goto('/register');
  await capture(page, 'register', info);
  await page.getByLabel('Nome Completo').fill('Test Manager');
  await page.getByLabel('E-mail', { exact: true }).fill('manager@example.test');
  await page.getByLabel('Palavra-passe (mínimo 6 caracteres)').fill('fixture-password');
  await page.getByRole('button', { name: 'Criar conta e iniciar onboarding' }).click();
  await expect(page.getByRole('status')).toContainText('Confirma o endereço');
  await expect(page).toHaveURL(/\/register$/);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=/);
  await capture(page, 'login', info);
  await page.getByLabel('E-mail', { exact: true }).fill('manager@example.test');
  await page.getByLabel('Palavra-passe', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByText('Credenciais inválidas.', { exact: false })).toBeVisible();
  await login(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('Onboarding through report approval and public portal using local substitutes', async ({ page, request }, info) => {
  await login(page, '/onboarding');
  await capture(page, 'onboarding', info);
  await page.getByPlaceholder('Fala com o PulseBot').fill('Ligar conta de teste');
  await page.getByPlaceholder('Fala com o PulseBot').press('Enter');
  await page.getByRole('button', { name: /Fixture Project/ }).click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByLabel('Tarefas Bloqueadas', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByLabel('Nome do Cliente / Empresa').fill('Test Client');
  await page.getByLabel('E-mail do Cliente').fill('client@example.test');
  await page.getByRole('button', { name: 'Gerar Primeiro Relatório' }).click();
  await expect(page.getByText('Configuração concluída com sucesso!')).toBeVisible();
  await page.getByRole('link', { name: 'Rever rascunho gerado' }).click();
  await expect(page.getByRole('button', { name: 'Aprovar e enviar', exact: true })).toBeVisible();
  await capture(page, 'report-review', info);
  await page.getByRole('button', { name: 'Aprovar e enviar', exact: true }).click();
  await expect.poll(async () => (await (await request.get(`${fixture}/__test/state`)).json()).tables.reports[0]?.status).toBe('sent');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await capture(page, 'dashboard', info);
  if (info.project.name === 'mobile') {
    await page.getByRole('button', { name: 'Abrir menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Navegação do dashboard (móvel)' })).toBeVisible();
    await page.getByRole('button', { name: 'Fechar menu' }).click();
  }
  await page.goto(`/dashboard/clients/${clientId}`);
  await expect(page.getByRole('button', { name: 'Gerar relatório agora' })).toBeVisible();
  await capture(page, 'client-detail', info);
  // Leave the protected page before clearing auth to avoid racing its RSC refresh.
  await page.goto('/');
  await page.context().clearCookies();
  await page.goto(`/portal/${token}`);
  await expect(page.getByRole('heading', { name: 'Relatório Semanal de Progresso' })).toBeVisible();
  await expect(page.getByText('Entrega de teste concluída')).toBeVisible();
  await expect(page.getByText('Todos os dados e nomes apresentados')).toHaveCount(0);
  await capture(page, 'client-portal', info);
});

test('Column lookup failure blocks onboarding instead of silently advancing', async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: { connected: true, columnsFail: true } });
  await login(page, '/onboarding');
  await expect(page.getByRole('alert').filter({ hasText: 'Simulated column lookup failure' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continuar', exact: true })).toBeDisabled();
});

test('Invalid, expired and revoked portal links do not show reports', async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: { seed: true } });
  for (const [link, text] of [
    ['66666666-6666-4666-8666-666666666666', 'Este link de acesso expirou'],
    ['77777777-7777-4777-8777-777777777777', 'Este link de acesso foi revogado'],
  ]) {
    await page.goto(`/portal/${link}`);
    await expect(page.getByRole('heading', { name: text })).toBeVisible();
    await expect(page.getByText('Entrega de teste concluída')).toHaveCount(0);
  }
  await page.goto('/portal/not-a-token');
  await expect(page.getByText('Entrega de teste concluída')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});


test('Versioned settings reuse templates, reconcile conflicts and leave reports unchanged', async ({ page, request }, info) => {
  await request.post(`${fixture}/__test/reset`, { data: { seed: true, connected: true } });
  const readState = async () => (await request.get(`${fixture}/__test/state`)).json();
  const before = await readState();
  const route = `/dashboard/clients/${clientId}/report-settings`;
  await page.goto(route);
  await expect(page).toHaveURL(/\/login\?next=/);
  await login(page, route);
  await expect(page.getByText('Ainda não há modelos.', { exact: false })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Bloqueios' }).uncheck();
  await page.getByRole('button', { name: 'Subir Próximos passos' }).click();
  await page.getByLabel('Idioma').selectOption('en');
  await page.getByRole('button', { name: 'Guardar modelo', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Revisão do modelo criada');
  await page.getByRole('combobox', { name: 'Tom', exact: true }).selectOption('casual');
  await page.getByLabel('Detalhe').selectOption('detailed');
  await page.getByRole('button', { name: 'Guardar configuração' }).click();
  await expect(page.getByRole('status')).toContainText('v1 guardada');
  const example = page.getByRole('region', { name: 'Configuração guardada' });
  await expect(example.getByRole('heading', { level: 4 })).toHaveText(['Next steps and decisions', 'What was completed']);
  await expect(example).toContainText('Here’s how the week went.');
  await expect(example.getByText('Example period:', { exact: false })).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (process.env.DP02_SCREENSHOTS) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.screenshot({ path: `${process.env.DP02_SCREENSHOTS}/dp02-${info.project.name}.png`, fullPage: true });
  }
  await capture(page, 'report-settings', info);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Tom', exact: true })).toHaveValue('casual');
  await request.post(`${fixture}/__test/config-race`);
  await page.getByRole('combobox', { name: 'Tom', exact: true }).selectOption('executive');
  await page.getByRole('button', { name: 'Guardar configuração' }).click();
  await expect(page.getByText('A configuração mudou', { exact: false })).toBeVisible();
  await expect(example).toContainText('Versão 2');
  await expect(page.getByRole('combobox', { name: 'Tom', exact: true })).toHaveValue('executive');
  await page.getByRole('button', { name: 'Usar a revisão atual como base' }).click();
  await page.getByRole('button', { name: 'Guardar configuração' }).click();
  await expect(page.getByRole('status')).toContainText('v3 guardada');
  const after = await readState();
  expect(after.tables.report_config_versions).toHaveLength(3);
  expect(after.tables.report_template_versions).toHaveLength(1);
  expect(after.tables.report_config_versions[0].tone).toBe('casual');
  expect(after.tables.reports).toEqual(before.tables.reports);
  expect(after.functionCalls).toEqual([]);
  await page.goto('/dashboard/clients/99999999-9999-4999-8999-999999999999/report-settings');
  await expect(page.getByText('Sem acesso', { exact: false })).toBeVisible();
});

const reportSettings = (id = clientId) => `/dashboard/clients/${id}/report-settings`;
const reportPreview = (page: Page) => page.getByRole('region', { name: 'Pré-visualização das tarefas' });

test('Pré-visualização · revisões guardadas, dados isolados e janela UTC', async ({ page, request }, info) => {
  await request.post(`${fixture}/__test/reset`, { data: { preview: true, seed: true, connected: true } });
  const state = async () => (await request.get(`${fixture}/__test/state`)).json();
  await login(page, reportSettings());
  const preview = reportPreview(page);
  await expect(preview).toContainText('Pede uma pré-visualização');
  await page.getByRole('combobox', { name: 'Tom', exact: true }).selectOption('executive');
  await expect(preview).toContainText('Alterações por guardar');
  const beforeFirst = await state();
  const response = page.waitForResponse('/api/report-preview');
  const load = preview.getByRole('button', { name: 'Pré-visualizar tarefas' });
  await load.focus();
  await expect(load).toBeFocused();
  await page.keyboard.press('Enter');
  const result = await response;
  expect(result.headers()['cache-control']).toContain('no-store');
  expect(await result.text()).not.toContain('CONFIDENTIAL_EXCLUDED_SENTINEL');
  await expect(preview.getByRole('heading', { name: '2 tarefas elegíveis' })).toBeVisible();
  await expect(preview).toContainText('Revisão 3');
  await expect(preview).toContainText('Revisão 2');
  await expect(preview).toContainText('Inglês · Informal · Detalhado');
  await expect(preview.getByRole('list', { name: 'Secções do relatório' }).getByRole('listitem'))
    .toHaveText(['Próximos passos', 'Conclusões', 'Bloqueios']);
  await expect(preview.locator('time').first()).toHaveAttribute('datetime', '2026-12-07T09:00:00.000Z');
  await expect(preview.locator('time').last()).toHaveAttribute('datetime', '2026-12-14T09:00:00.000Z');
  await expect(preview).toContainText('Período (UTC)');
  await expect(preview).toContainText('Rever a navegação do catálogo');
  await expect(preview).not.toContainText('Validar a entrega do Estúdio Sul');
  await expect(page.getByText('Exemplo com dados fictícios')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/CONFIDENTIAL_EXCLUDED_SENTINEL|v1\.aaaaaaaa/);
  expect((await state()).previewRequests).toEqual([{ body: {
    clientId, configVersionId: configId, window: 'latest_closed_week',
  }, authenticated: true }]);
  const afterFirst = await state();
  expect(afterFirst.tables).toEqual(beforeFirst.tables);
  expect(afterFirst.functionCalls.slice(beforeFirst.functionCalls.length)).toEqual(['preview-report']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (process.env.DP04_SCREENSHOTS) {
    await page.evaluate(() => document.fonts.ready);
    await fs.mkdir(process.env.DP04_SCREENSHOTS, { recursive: true });
    const path = `${process.env.DP04_SCREENSHOTS}/report-preview-${info.project.name}.png`;
    if (info.project.name === 'mobile') await preview.screenshot({ path, animations: 'disabled' });
    else {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path, animations: 'disabled', fullPage: true });
    }
  }

  if (info.project.name === 'mobile') await page.getByRole('button', { name: 'Abrir menu' }).click({ timeout: 10000 });
  await page.getByRole('link', { name: 'Visão geral', exact: true }).click({ timeout: 10000 });
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.locator(`a[href="/dashboard/clients/${siblingId}"]`).first().click({ timeout: 10000 });
  await expect(page).toHaveURL(new RegExp(`/dashboard/clients/${siblingId}$`));
  await page.getByRole('link', { name: 'Configuração de relatórios' }).click({ timeout: 10000 });
  await expect(page).toHaveURL(new RegExp(`${reportSettings(siblingId)}$`));
  await expect(preview).toContainText('Estúdio Sul');
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
  const beforeSecond = await state();
  await preview.getByRole('button', { name: 'Pré-visualizar tarefas' }).click();
  await expect(preview).toContainText('Validar a entrega do Estúdio Sul');
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
  const after = await state();
  expect(after.functionCalls.slice(beforeSecond.functionCalls.length)).toEqual(['preview-report']);
  expect(after.functionCalls.every((fn: string) => ['preview-report', 'github-sync'].includes(fn))).toBe(true);
  expect(after.tables).toEqual(beforeSecond.tables);
});

test('Pré-visualização · configuração em falta, resultado vazio e falhas distintas', async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: { seed: true } });
  await login(page, reportSettings());
  const preview = reportPreview(page);
  await expect(preview).toContainText('Guarda uma configuração');
  await expect(preview.getByRole('button')).toHaveCount(0);
  await request.post(`${fixture}/__test/reset`, { data: { preview: true } });
  await page.reload();
  const next = (data: object) => request.post(`${fixture}/__test/preview-next`, { data });
  await next({ empty: true });
  await preview.getByRole('button', { name: 'Pré-visualizar tarefas' }).click();
  await expect(preview.getByRole('heading', { name: '0 tarefas elegíveis' })).toBeVisible();
  await expect(preview).toContainText('Período (UTC)');
  await expect(preview.getByText('Atribuição ambígua', { exact: true })).toBeVisible();
  for (const [fixtureReply, message] of [
    [{ code: 'managed_assignment_required' }, 'ainda não tem uma atribuição ativa'],
    [{ code: 'assignment_mismatch' }, 'já não corresponde à configuração do cliente'],
    [{ code: 'selection_invalid' }, 'regra de seleção de tarefas é inválida'],
    [{ code: 'retrieval_failed', status: 503 }, 'ler todas as tarefas do board'],
    [{ code: 'status_unavailable' }, 'estados das tarefas não estão disponíveis'],
    [{ code: 'integration_unavailable' }, 'ligação ao GitHub não está disponível'],
    [{ code: 'rollout_disabled' }, 'ainda não está ativa neste ambiente'],
    [{ code: 'assignment_changed' }, 'atribuição mudou durante a consulta'],
    [{ code: 'preview_unavailable', status: 503 }, 'Não foi possível carregar a pré-visualização'],
    [{ malformed: true }, 'Não foi possível carregar a pré-visualização'],
  ] as const) {
    await next(fixtureReply);
    await preview.getByRole('button', { name: /Atualizar pré-visualização|Tentar novamente/ }).click();
    await expect(preview.getByRole('alert')).toContainText(message);
    await expect(preview).not.toContainText(/tarefas elegíveis|Período \(UTC\)|CONFIDENTIAL_EXCLUDED_SENTINEL/);
  }
  await preview.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(preview.getByRole('heading', { name: '2 tarefas elegíveis' })).toBeVisible();
  await next({ code: 'not_found', status: 404 });
  await preview.getByRole('button', { name: 'Atualizar pré-visualização' }).click();
  await expect(preview.getByRole('alert')).toContainText('Não tens acesso');
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
  await page.context().clearCookies();
  await preview.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(preview.getByRole('alert')).toContainText('A sessão terminou');
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
});

test('Pré-visualização · cancelamento, pedidos fora de ordem e títulos como texto', async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: { preview: true } });
  await login(page, reportSettings());
  const preview = reportPreview(page);
  const input = { clientId, configVersionId: configId, window: 'latest_closed_week' };
  const forged = await page.request.post('/api/report-preview', { data: { ...input, agencyId: 'private' } });
  expect(forged.status()).toBe(400);
  expect(await forged.json()).toEqual({ code: 'invalid_request' });
  const requests = async () => (await (await request.get(`${fixture}/__test/state`)).json()).previewRequests;
  expect(await requests()).toEqual([]);

  await request.post(`${fixture}/__test/preview-next`, { data: { gate: true, titles: ['Resposta antiga em trânsito'] } });
  await preview.getByRole('button', { name: 'Pré-visualizar tarefas' }).click();
  await expect(preview.locator('[aria-live="polite"]')).toContainText('A consultar as tarefas');
  await expect.poll(async () => (await requests()).length).toBe(1);
  await preview.getByRole('button', { name: 'Cancelar pedido' }).click();
  const title = '<strong>Texto sintético</strong> com um título suficientemente comprido para quebrar em mobile.';
  await request.post(`${fixture}/__test/preview-next`, { data: { titles: [title] } });
  await preview.getByRole('button', { name: 'Pré-visualizar tarefas' }).click();
  await expect(preview.getByRole('heading', { name: '1 tarefa elegível' })).toBeVisible();
  await request.post(`${fixture}/__test/preview-release`, { data: { sequence: 1 } });
  await expect(preview.getByText(title, { exact: true })).toBeVisible();
  await expect(preview.locator('strong')).toHaveCount(0);
  await expect(preview.getByRole('link')).toHaveCount(0);
  await expect(preview).not.toContainText('Resposta antiga em trânsito');
  expect((await requests()).map((entry: { body: unknown }) => entry.body)).toEqual([input, input]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('Pré-visualização · recarga e gravação serializadas, revisão desatualizada e conflito', async ({ page, request }) => {
  await request.post(`${fixture}/__test/reset`, { data: { preview: true } });
  await login(page, reportSettings());
  const preview = reportPreview(page);
  const tone = page.getByRole('combobox', { name: 'Tom', exact: true });
  const begin = () => preview.getByRole('button', { name: 'Pré-visualizar tarefas' }).click();
  const saveButton = page.getByRole('button', { name: 'Guardar configuração' });
  const templateButton = page.getByRole('button', { name: 'Criar revisão do modelo' });
  const save = () => saveButton.click();
  const gate = async (data: object = {}) => (await request.post(`${fixture}/__test/config-reload`, { data })).json();
  await begin();
  await expect(preview).toContainText('2 tarefas elegíveis');
  const concurrent = await request.post(`${fixture}/rest/v1/rpc/save_report_configuration`, { data: {
    p_client_id: clientId, p_expected_version_id: configId, p_template_version_id: '33333333-3333-4333-8333-333333333335',
    p_language: 'en', p_tone: 'formal', p_detail: 'detailed', p_weekly_day: 1, p_weekly_hour_utc: 9,
  } });
  expect(concurrent.ok()).toBe(true);
  const latest = await concurrent.json();
  await tone.selectOption('executive');
  await preview.getByRole('button', { name: 'Atualizar pré-visualização' }).click();
  await expect(preview.getByRole('alert')).toContainText('A configuração guardada mudou');
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
  await gate({ hold: true });
  await preview.getByRole('button', { name: 'Recarregar configuração' }).click();
  await expect.poll(async () => (await gate()).waiting).toBe(true);
  await expect(preview.locator('[aria-live="polite"]')).toContainText('A recarregar a configuração guardada');
  await expect(saveButton).toBeDisabled({ timeout: 2000 });
  await expect(templateButton).toBeDisabled();
  await page.locator('form').filter({ has: saveButton }).dispatchEvent('submit');
  await gate({ release: true });
  await expect(preview).toContainText('Pede uma pré-visualização');
  await expect(tone).toHaveValue('executive');
  await begin();
  await expect(preview).toContainText('Revisão 4');
  await expect(preview).toContainText('Inglês · Formal · Detalhado');
  const state = async () => (await (await request.get(`${fixture}/__test/state`)).json());
  expect((await state()).tables.report_config_versions).toHaveLength(3);
  expect((await state()).tables.report_template_versions).toHaveLength(1);
  expect((await state()).previewRequests.map((row: { body: { configVersionId: string } }) => row.body.configVersionId))
    .toEqual([configId, configId, latest]);

  await save();
  await expect(page.getByText('Configuração v5 guardada.')).toBeVisible();
  await expect(preview).toContainText('Pede uma pré-visualização');
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
  await begin();
  await expect(preview).toContainText('Revisão 5');
  await expect(preview).toContainText('Inglês · Executivo · Detalhado');
  await request.post(`${fixture}/__test/config-race`);
  await tone.selectOption('casual');
  await save();
  await expect(page.getByText('A configuração mudou enquanto editavas.', { exact: false })).toBeVisible();
  await expect(preview.getByRole('button', { name: 'Pré-visualizar tarefas' })).toBeDisabled();
  await expect(preview).not.toContainText('Rever a navegação do catálogo');
  await expect(tone).toHaveValue('casual');
  await page.getByRole('button', { name: 'Usar a revisão atual como base' }).click();
  await begin();
  await expect(preview).toContainText('Revisão 6');
  await expect(preview).toContainText('Inglês · Formal · Detalhado');
  await templateButton.click();
  await expect(page.getByText('Revisão do modelo criada.', { exact: false })).toBeVisible();
  await save();
  await expect(page.getByText('Configuração v7 guardada.')).toBeVisible();
  await begin();
  await expect(preview).toContainText('Revisão 7');
  await expect(preview).toContainText('Revisão 3');
  expect((await state()).functionCalls.every((fn: string) => fn === 'preview-report')).toBe(true);
});
