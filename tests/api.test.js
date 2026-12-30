import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCrm } from '../server/crm.js';
import { createCrmServer } from '../server/app.js';

process.emitWarning = () => {};
const KEY = 'chave-de-teste-123456';
let server, base;
const call = async (method, path, { body, key = KEY, type } = {}) => {
  const headers = {};
  if (key) headers['X-Api-Key'] = key;
  if (body !== undefined) headers['Content-Type'] = type ?? 'application/json';
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : type ? body : JSON.stringify(body) });
  const text = await res.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, body: parsed };
};
beforeAll(async () => {
  const crm = createCrm(':memory:', { now: () => new Date('2026-12-10T15:00:00Z') });
  server = createCrmServer({ crm, apiKey: KEY, rateLimit: { limit: 10_000, windowMs: 60_000 } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

describe('API', () => {
  let contact, deal;
  it('chave em todas as rotas', async () => {
    expect((await call('GET', '/api/contatos', { key: '' })).status).toBe(401);
    expect((await call('GET', '/api/config')).body.stages).toHaveLength(6);
  });
  it('contato, duplicado, oportunidade e movimento', async () => {
    contact = (await call('POST', '/api/contatos', { body: { name: 'Helena Costa', email: 'helena@exemplo.com' } })).body;
    const dup = await call('POST', '/api/contatos', { body: { name: 'Outra', email: 'HELENA@exemplo.com' } });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details.existingId).toBe(contact.id);
    deal = (await call('POST', '/api/oportunidades', { body: { title: 'Sistema', contactId: contact.id, valueCents: 500000 } })).body;
    expect((await call('POST', `/api/oportunidades/${deal.id}/mover`, { body: { stage: 'perdido' } })).body.error.details.lostReason).toBeTruthy();
    expect((await call('POST', `/api/oportunidades/${deal.id}/mover`, { body: { stage: 'ganho' } })).body.stage).toBe('ganho');
    expect((await call('GET', '/api/funil')).body.find((c) => c.id === 'ganho').totalCents).toBe(500000);
  });
  it('atividades, tarefas, relatório e período inválido', async () => {
    const t = await call('POST', '/api/atividades', { body: { contactId: contact.id, type: 'ligacao', summary: 'Retornar', dueDate: '2026-12-10' } });
    expect((await call('GET', '/api/tarefas')).body.today).toHaveLength(1);
    await call('POST', `/api/atividades/${t.body.id}/concluir`, { body: { done: true } });
    expect((await call('GET', '/api/tarefas')).body.today).toHaveLength(0);
    expect((await call('GET', '/api/relatorio?dias=30')).body.won.count).toBe(1);
    expect((await call('GET', '/api/relatorio?dias=7')).status).toBe(400);
  });
  it('importação e exportação CSV', async () => {
    expect((await call('POST', '/api/contatos/importar', { body: 'nome\nx', type: 'application/json' })).status).toBe(415);
    const r = await call('POST', '/api/contatos/importar', { body: 'nome,email\nCarla,carla@exemplo.com\nHelena,helena@exemplo.com\n', type: 'text/csv' });
    expect(r.body).toMatchObject({ created: 1, duplicates: [{ line: 3 }] });
    const csv = await call('GET', '/api/contatos.csv');
    expect(csv.headers.get('content-disposition')).toContain('contatos.csv');
    expect(csv.body.split('\r\n')).toHaveLength(4);
  });
  it('excluir contato', async () => {
    expect((await call('DELETE', `/api/contatos/${contact.id}`)).status).toBe(200);
    expect((await call('GET', `/api/oportunidades/${deal.id}`)).status).toBe(404);
  });
});
