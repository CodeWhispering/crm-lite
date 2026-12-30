import { describe, expect, it } from 'vitest';
import { createCrm, normalizePhone, normalizeEmail } from '../server/crm.js';
import { seed } from '../scripts/exemplos.mjs';

process.emitWarning = () => {};
const at = (iso) => ({ now: new Date(iso) });
const open = (clock = at('2026-12-10T15:00:00Z')) => ({ crm: createCrm(':memory:', { now: () => clock.now }), clock });
const ana = { name: 'Ana Souza', company: 'Padaria Estrela', email: 'Ana@Exemplo.com ', phone: '19 99812-0001', source: 'indicacao', tags: 'Varejo, cliente, varejo' };

describe('contatos', () => {
  it('normaliza e-mail, telefone e etiquetas', () => {
    const { crm } = open();
    const c = crm.createContact(ana);
    expect(c).toMatchObject({ email: 'ana@exemplo.com', phone: '(19) 99812-0001', tags: ['varejo', 'cliente'] });
    expect(normalizePhone('+55 11 3333-4444')).toBe('(11) 3333-4444');
    expect(normalizeEmail('x@y')).toBeNull();
  });
  it('mesmo e-mail ou telefone é duplicado (409 com o id existente)', () => {
    const { crm } = open();
    const c = crm.createContact(ana);
    for (const dup of [{ name: 'Outra', email: 'ANA@exemplo.com' }, { name: 'Outra', phone: '(19) 99812-0001' }]) {
      let err;
      try {
        crm.createContact(dup);
      } catch (e) {
        err = e;
      }
      expect(err).toMatchObject({ status: 409, code: 'duplicate', details: { existingId: c.id } });
    }
    const b = crm.createContact({ name: 'Bruno', email: 'bruno@exemplo.com' });
    expect(() => crm.updateContact(b.id, { email: 'ana@exemplo.com' })).toThrow(/Já existe/);
    expect(crm.updateContact(c.id, { role: 'Sócia' }).email).toBe('ana@exemplo.com'); // editar sem mudar não acusa a si mesmo
  });
  it('validação', () => {
    const { crm } = open();
    let err;
    try {
      crm.createContact({ name: ' ', email: 'x', phone: '123', source: 'tv' });
    } catch (e) {
      err = e;
    }
    expect(Object.keys(err.details).sort()).toEqual(['email', 'name', 'phone', 'source']);
  });
  it('importa CSV com cabeçalho em português, pulando duplicados e linhas com erro', () => {
    const { crm } = open();
    crm.createContact(ana);
    const csv = '﻿Nome;Empresa;E-mail;Telefone;Origem;Etiquetas\nCarla Dias;Loja X;carla@exemplo.com;19 99999-0001;Instagram;moda,varejo\nAna de novo;;ana@exemplo.com;;;\n;Sem nome;;;;\n"Dias; Pedro";;pedro@exemplo.com;;site;\n';
    const r = crm.importContacts(csv);
    expect(r).toEqual({ created: 2, duplicates: [{ line: 3, name: 'Ana de novo' }], errors: [{ line: 4, message: 'Informe o nome.' }] });
    const carla = crm.contacts({ q: 'carla' })[0];
    expect(carla).toMatchObject({ source: 'instagram', tags: ['moda', 'varejo'] });
    expect(crm.contacts({ q: 'Dias; Pedro' })[0].source).toBe('site');
    expect(() => crm.importContacts('empresa;email\nX;y')).toThrow();
  });
  it('exporta CSV para o Excel', () => {
    const { crm } = open();
    crm.createContact({ ...ana, name: '=SOMA(1)' });
    const lines = crm.exportContacts().split('\r\n');
    expect(lines[0]).toBe('﻿nome;empresa;cargo;email;telefone;origem;etiquetas;negócios abertos;último contato');
    expect(lines[1].startsWith("'=SOMA(1);Padaria Estrela;;ana@exemplo.com;(19) 99812-0001;Indicação;varejo, cliente;0;")).toBe(true);
  });
});

describe('funil', () => {
  it('cria, move, reordena e registra cada etapa', () => {
    const { crm, clock } = open();
    const c = crm.createContact(ana);
    const a = crm.createDeal({ title: 'Site', contactId: c.id, value: '1.500,00' });
    const b = crm.createDeal({ title: 'App', contactId: c.id, valueCents: 900000 });
    expect(a).toMatchObject({ stage: 'prospeccao', valueCents: 150000, probability: 10, weightedCents: 15000 });
    clock.now = new Date('2026-12-12T15:00:00Z');
    crm.moveDeal(a.id, { stage: 'proposta' });
    crm.moveDeal(b.id, { stage: 'proposta', beforeId: a.id });
    expect(crm.board()[2].deals.map((d) => d.title)).toEqual(['App', 'Site']);
    clock.now = new Date('2026-12-15T15:00:00Z');
    const moved = crm.moveDeal(a.id, { stage: 'proposta', beforeId: b.id });
    expect(moved.history.map((x) => x.stage)).toEqual(['prospeccao', 'proposta']); // reordenar na mesma etapa não duplica
    expect(crm.board()[2].deals.map((d) => d.title)).toEqual(['Site', 'App']);
    expect(moved.daysInStage).toBe(3);
  });
  it('perder exige motivo; ganhar/perder fecha; reabrir volta ao funil', () => {
    const { crm } = open();
    const c = crm.createContact(ana);
    const d = crm.createDeal({ title: 'Site', contactId: c.id, valueCents: 100 });
    expect(() => crm.moveDeal(d.id, { stage: 'perdido' })).toThrow();
    const lost = crm.moveDeal(d.id, { stage: 'perdido', lostReason: 'Preço' });
    expect(lost).toMatchObject({ stage: 'perdido', lostReason: 'Preço', probability: 0 });
    expect(lost.closedAt).toBeTruthy();
    const reopened = crm.moveDeal(d.id, { stage: 'negociacao' });
    expect(reopened).toMatchObject({ lostReason: null, closedAt: null });
    expect(() => crm.createDeal({ title: 'X', contactId: c.id, stage: 'ganho' })).toThrow();
    expect(() => crm.createDeal({ title: '', contactId: 999 })).toThrow();
  });
  it('parada: sem atividade há 14 dias; previsão vencida', () => {
    const { crm, clock } = open(at('2026-11-01T15:00:00Z'));
    const c = crm.createContact(ana);
    const d = crm.createDeal({ title: 'Site', contactId: c.id, valueCents: 100, expectedClose: '2026-11-20' });
    clock.now = new Date('2026-11-14T15:00:00Z');
    expect(crm.deal(d.id).stale).toBe(false);
    clock.now = new Date('2026-11-15T15:00:00Z');
    expect(crm.deal(d.id)).toMatchObject({ stale: true, idleDays: 14 });
    crm.addActivity({ contactId: c.id, dealId: d.id, type: 'ligacao', summary: 'Retomei o contato.' });
    expect(crm.deal(d.id).stale).toBe(false);
    clock.now = new Date('2026-11-21T15:00:00Z');
    expect(crm.deal(d.id).overdue).toBe(true);
  });
});

describe('atividades e tarefas', () => {
  it('registrar (feita) ou agendar; tarefas por prazo', () => {
    const { crm } = open();
    const c = crm.createContact(ana);
    const done = crm.addActivity({ contactId: c.id, type: 'reuniao', summary: 'Reunião inicial.' });
    expect(done.doneAt).toBeTruthy();
    crm.addActivity({ contactId: c.id, type: 'ligacao', summary: 'Ligar', dueDate: '2026-12-08' });
    crm.addActivity({ contactId: c.id, type: 'email', summary: 'Mandar proposta', dueDate: '2026-12-10' });
    const later = crm.addActivity({ contactId: c.id, type: 'tarefa', summary: 'Revisar', dueDate: '2026-12-25' });
    const t = crm.tasks();
    expect([t.overdue.length, t.today.length, t.upcoming.length, t.later.length]).toEqual([1, 1, 0, 1]);
    expect(t.overdue[0]).toMatchObject({ overdue: true, contactName: 'Ana Souza' });
    crm.completeActivity(later.id);
    expect(crm.tasks().later).toHaveLength(0);
    expect(crm.contact(c.id).lastContactAt).toBeTruthy();
    expect(() => crm.addActivity({ contactId: c.id, type: 'sinal de fumaça', summary: '' })).toThrow();
    const other = crm.createContact({ name: 'Outro' });
    const deal = crm.createDeal({ title: 'X', contactId: other.id });
    let e2;
    try {
      crm.addActivity({ contactId: c.id, dealId: deal.id, type: 'nota', summary: 'x' });
    } catch (e) {
      e2 = e;
    }
    expect(e2.details.dealId).toBe('Essa oportunidade não é deste contato.');
  });
  it('excluir o contato apaga oportunidades e atividades (LGPD)', () => {
    const { crm } = open();
    const c = crm.createContact(ana);
    crm.createDeal({ title: 'X', contactId: c.id });
    crm.addActivity({ contactId: c.id, type: 'nota', summary: 'x' });
    crm.removeContact(c.id);
    expect(crm.db.prepare('SELECT COUNT(*) AS n FROM deals').get().n).toBe(0);
    expect(crm.db.prepare('SELECT COUNT(*) AS n FROM activities').get().n).toBe(0);
  });
});

describe('relatório (exemplos)', () => {
  it('conversão, ticket, ciclo, perdas, paradas e origem', () => {
    const clock = { now: null };
    const crm = createCrm(':memory:', { now: () => clock.now ?? new Date() });
    seed(crm, clock);
    const r = crm.report({ days: 90 });
    expect(r).toMatchObject({ won: { count: 4, totalCents: 4410000 }, lost: { count: 3 }, winRate: 57, avgTicketCents: 1102500, open: { count: 7 } });
    expect(r.stale.map((s) => s.title).sort()).toEqual(['Catálogo online + WhatsApp', 'Site institucional']);
    expect(r.lostReasons.map((x) => x.reason).sort()).toEqual(['Escolheu concorrente', 'Preço', 'Sem orçamento agora']);
    expect(r.bySource.find((s) => s.source === 'indicacao')).toMatchObject({ won: 2, lost: 0, winRate: 100 });
    expect(r.funnel.map((f) => f.reached)).toEqual([14, 11, 9, 5, 4]);
    expect(crm.report({ days: 30 }).won.count).toBe(1);
  });
});
