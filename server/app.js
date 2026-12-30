/**
 * API do CRM. Com API_KEY definida, toda rota /api exige X-Api-Key (são dados pessoais).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, createHttpServer, createRouter, readJson, readText, sendJson, sendText } from './http.js';
import { STAGES, SOURCES, ACTIVITY_TYPES, LOST_REASONS } from './crm.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();

export function createCrmServer({ crm, apiKey = '', staticDir = null, corsOrigins = [], rateLimit = { limit: 300, windowMs: 60_000 }, now = () => new Date() }) {
  const expected = apiKey ? digest(apiKey) : null;
  const guard = (handler) => async (ctx) => {
    if (expected) {
      const given = ctx.req.headers['x-api-key'];
      if (!given) throw new HttpError(401, 'missing_key', 'Informe a chave de acesso (cabeçalho X-Api-Key).');
      if (!timingSafeEqual(digest(given), expected)) throw new HttpError(401, 'invalid_key', 'Chave de acesso inválida.');
    }
    return handler(ctx);
  };
  const router = createRouter()
    .get('/api/config', guard(({ res }) => sendJson(res, 200, { stages: STAGES, sources: SOURCES, activityTypes: ACTIVITY_TYPES, lostReasons: LOST_REASONS, today: crm.today(), staleDays: crm.staleDays, tags: crm.tags() })))
    .get('/api/contatos', guard(({ res, query }) => sendJson(res, 200, crm.contacts({ q: query.get('q') || undefined, tag: query.get('etiqueta') || undefined, source: query.get('origem') || undefined }))))
    .post('/api/contatos', guard(async ({ req, res }) => sendJson(res, 201, crm.createContact(await readJson(req)))))
    .get('/api/contatos.csv', guard(({ res }) => sendText(res, 200, crm.exportContacts(), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="contatos.csv"' })))
    .post(
      '/api/contatos/importar',
      guard(async ({ req, res }) => {
        if (!/^text\/(csv|plain)\b/i.test(String(req.headers['content-type'] ?? ''))) throw new HttpError(415, 'unsupported_media_type', 'Envie o arquivo como text/csv.');
        sendJson(res, 200, crm.importContacts(await readText(req, { limit: 2 * 1024 * 1024 })));
      }),
    )
    .get('/api/contatos/:id', guard(({ res, params }) => sendJson(res, 200, crm.contact(params.id))))
    .patch('/api/contatos/:id', guard(async ({ req, res, params }) => sendJson(res, 200, crm.updateContact(params.id, await readJson(req)))))
    .delete('/api/contatos/:id', guard(({ res, params }) => sendJson(res, 200, crm.removeContact(params.id))))
    .get('/api/funil', guard(({ res, query }) => sendJson(res, 200, crm.board({ owner: query.get('responsavel') || undefined }))))
    .post('/api/oportunidades', guard(async ({ req, res }) => sendJson(res, 201, crm.createDeal(await readJson(req)))))
    .get('/api/oportunidades/:id', guard(({ res, params }) => sendJson(res, 200, crm.deal(params.id))))
    .patch('/api/oportunidades/:id', guard(async ({ req, res, params }) => sendJson(res, 200, crm.updateDeal(params.id, await readJson(req)))))
    .delete('/api/oportunidades/:id', guard(({ res, params }) => sendJson(res, 200, crm.removeDeal(params.id))))
    .post('/api/oportunidades/:id/mover', guard(async ({ req, res, params }) => sendJson(res, 200, crm.moveDeal(params.id, await readJson(req)))))
    .post('/api/atividades', guard(async ({ req, res }) => sendJson(res, 201, crm.addActivity(await readJson(req)))))
    .post('/api/atividades/:id/concluir', guard(async ({ req, res, params }) => sendJson(res, 200, crm.completeActivity(params.id, await readJson(req)))))
    .delete('/api/atividades/:id', guard(({ res, params }) => sendJson(res, 200, crm.removeActivity(params.id))))
    .get('/api/tarefas', guard(({ res }) => sendJson(res, 200, crm.tasks())))
    .get('/api/relatorio', guard(({ res, query }) => {
      const days = Number(query.get('dias') ?? 90);
      if (![30, 90, 180, 365].includes(days)) throw new HttpError(400, 'invalid_parameter', '"dias" deve ser 30, 90, 180 ou 365.');
      sendJson(res, 200, crm.report({ days }));
    }));
  return createHttpServer({ router, staticDir, corsOrigins, rateLimit, now });
}
