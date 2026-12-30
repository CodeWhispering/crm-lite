/**
 * Regras do CRM: contatos (com detecção de duplicados), oportunidades num funil de etapas
 * (com histórico e tempo em cada etapa), atividades e tarefas, e os números do funil.
 * Valores em centavos; datas/horas em ISO.
 */
import { openDatabase, transaction } from './db.js';
import { HttpError } from './http.js';
import { isDate, todayAt, addDays } from './shared/dates.js';
import { parseMoney } from './shared/money.js';
import { parseCsv, csvCell } from './csv.js';

const MIGRATIONS = [
  `CREATE TABLE contacts (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     company TEXT,
     role TEXT,
     email TEXT,
     phone TEXT,
     source TEXT NOT NULL DEFAULT 'outro',
     tags TEXT NOT NULL DEFAULT '[]',
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE UNIQUE INDEX contacts_email ON contacts(email) WHERE email IS NOT NULL;
   CREATE UNIQUE INDEX contacts_phone ON contacts(phone) WHERE phone IS NOT NULL;
   CREATE TABLE deals (
     id INTEGER PRIMARY KEY,
     title TEXT NOT NULL,
     contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
     value_cents INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
     stage TEXT NOT NULL,
     owner TEXT,
     expected_close TEXT,
     lost_reason TEXT,
     position REAL NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     closed_at TEXT
   );
   CREATE TABLE stage_log (
     id INTEGER PRIMARY KEY,
     deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
     stage TEXT NOT NULL,
     entered_at TEXT NOT NULL
   );
   CREATE TABLE activities (
     id INTEGER PRIMARY KEY,
     contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
     deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
     type TEXT NOT NULL,
     summary TEXT NOT NULL,
     due_date TEXT,
     done_at TEXT,
     created_at TEXT NOT NULL
   );
   CREATE INDEX activities_contact ON activities(contact_id);
   CREATE INDEX activities_due ON activities(due_date) WHERE done_at IS NULL;`,
];

export const STAGES = [
  { id: 'prospeccao', label: 'Prospecção', probability: 10 },
  { id: 'qualificacao', label: 'Qualificação', probability: 25 },
  { id: 'proposta', label: 'Proposta enviada', probability: 50 },
  { id: 'negociacao', label: 'Negociação', probability: 75 },
  { id: 'ganho', label: 'Ganho', probability: 100 },
  { id: 'perdido', label: 'Perdido', probability: 0 },
];
const STAGE = Object.fromEntries(STAGES.map((s) => [s.id, s]));
const OPEN = new Set(['prospeccao', 'qualificacao', 'proposta', 'negociacao']);
export const SOURCES = { indicacao: 'Indicação', site: 'Site', instagram: 'Instagram', whatsapp: 'WhatsApp', evento: 'Evento', prospeccao: 'Prospecção ativa', outro: 'Outro' };
export const ACTIVITY_TYPES = { ligacao: 'Ligação', email: 'E-mail', whatsapp: 'WhatsApp', reuniao: 'Reunião', visita: 'Visita', nota: 'Anotação', tarefa: 'Tarefa' };
export const LOST_REASONS = ['Preço', 'Escolheu concorrente', 'Sem orçamento agora', 'Sem resposta', 'Não era o perfil', 'Outro'];

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const fail = (details, message = 'Confira os campos destacados.') => {
  throw new HttpError(422, 'validation_failed', message, details);
};
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function normalizePhone(raw) {
  const d = String(raw ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (!/^[1-9][1-9]\d{8,9}$/.test(d) || (d.length === 11 && d[2] !== '9')) return null;
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
}
export const normalizeEmail = (raw) => {
  const e = text(raw, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
};

export function createCrm(file, { now = () => new Date(), utcOffsetMinutes = -180, staleDays = 14 } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const stamp = () => now().toISOString();
  const today = () => todayAt(utcOffsetMinutes, now().getTime());
  const dayOf = (iso) => todayAt(utcOffsetMinutes, Date.parse(iso));

  // ───── contatos
  const toContact = (r) => ({ id: r.id, name: r.name, company: r.company, role: r.role, email: r.email, phone: r.phone, source: r.source, tags: JSON.parse(r.tags), notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at });
  const contactRow = (id) => {
    const r = db.prepare('SELECT * FROM contacts WHERE id = ?').get(Number(id));
    if (!r) throw new HttpError(404, 'not_found', 'Contato não encontrado.');
    return r;
  };

  function validateContact(v, current = null) {
    const d = {};
    const merged = { ...(current ?? {}), ...v };
    const out = { name: text(merged.name, 120), company: text(merged.company, 120) || null, role: text(merged.role, 80) || null, notes: text(merged.notes, 4000), source: merged.source ?? 'outro' };
    if (!out.name) d.name = 'Informe o nome.';
    if (!(out.source in SOURCES)) d.source = 'Origem inválida.';
    out.email = merged.email ? normalizeEmail(merged.email) : null;
    if (merged.email && !out.email) d.email = 'E-mail inválido.';
    out.phone = merged.phone ? normalizePhone(merged.phone) : null;
    if (merged.phone && !out.phone) d.phone = 'Telefone com DDD, ex.: (19) 98765-4321.';
    const tags = Array.isArray(merged.tags) ? merged.tags : typeof merged.tags === 'string' ? merged.tags.split(',') : [];
    out.tags = [...new Set(tags.map((t) => text(String(t), 30).toLowerCase()).filter(Boolean))].slice(0, 20);
    if (Object.keys(d).length) fail(d);
    return out;
  }
  /** Mesmo e-mail ou telefone = mesmo contato. */
  function findDuplicate(c, exceptId = null) {
    const r = db.prepare('SELECT id, name FROM contacts WHERE ((email IS NOT NULL AND email = ?) OR (phone IS NOT NULL AND phone = ?)) AND id IS NOT ?').get(c.email, c.phone, exceptId);
    return r ?? null;
  }

  const api = {
    db,
    today,
    staleDays,

    createContact(input) {
      const c = validateContact(input);
      const dup = findDuplicate(c);
      if (dup) throw new HttpError(409, 'duplicate', `Já existe um contato com esse e-mail ou telefone: ${dup.name}.`, { existingId: dup.id });
      const ts = stamp();
      const r = db.prepare('INSERT INTO contacts (name, company, role, email, phone, source, tags, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(c.name, c.company, c.role, c.email, c.phone, c.source, JSON.stringify(c.tags), c.notes, ts, ts);
      return api.contact(Number(r.lastInsertRowid));
    },
    updateContact(id, input) {
      const cur = toContact(contactRow(id));
      const c = validateContact(input, cur);
      const dup = findDuplicate(c, cur.id);
      if (dup) throw new HttpError(409, 'duplicate', `Já existe um contato com esse e-mail ou telefone: ${dup.name}.`, { existingId: dup.id });
      db.prepare('UPDATE contacts SET name=?, company=?, role=?, email=?, phone=?, source=?, tags=?, notes=?, updated_at=? WHERE id=?').run(c.name, c.company, c.role, c.email, c.phone, c.source, JSON.stringify(c.tags), c.notes, stamp(), cur.id);
      return api.contact(cur.id);
    },
    removeContact(id) {
      const r = contactRow(id);
      db.prepare('DELETE FROM contacts WHERE id = ?').run(r.id);
      return { removed: r.id };
    },
    /** Contato com oportunidades, atividades e a data do último contato. */
    contact(id) {
      const c = toContact(contactRow(id));
      c.deals = db.prepare('SELECT * FROM deals WHERE contact_id = ? ORDER BY created_at DESC').all(c.id).map(toDeal);
      c.activities = db.prepare('SELECT * FROM activities WHERE contact_id = ? ORDER BY COALESCE(done_at, created_at) DESC, id DESC').all(c.id).map(toActivity);
      c.lastContactAt = lastTouch(c.id);
      return c;
    },
    contacts({ q, tag, source } = {}) {
      let list = db.prepare('SELECT * FROM contacts ORDER BY name COLLATE NOCASE').all().map(toContact);
      if (tag) list = list.filter((c) => c.tags.includes(tag));
      if (source) list = list.filter((c) => c.source === source);
      if (q) {
        const t = fold(q);
        const digits = q.replace(/\D/g, '');
        list = list.filter((c) => [c.name, c.company, c.email, c.role, ...c.tags].some((f) => fold(f).includes(t)) || (digits.length >= 4 && (c.phone ?? '').replace(/\D/g, '').includes(digits)));
      }
      const open = db.prepare(`SELECT contact_id, COUNT(*) AS n, SUM(value_cents) AS v FROM deals WHERE stage IN ('prospeccao','qualificacao','proposta','negociacao') GROUP BY contact_id`).all();
      const byId = new Map(open.map((o) => [o.contact_id, o]));
      return list.map((c) => ({ ...c, openDeals: byId.get(c.id)?.n ?? 0, openValueCents: byId.get(c.id)?.v ?? 0, lastContactAt: lastTouch(c.id) }));
    },
    tags: () => [...new Set(db.prepare('SELECT tags FROM contacts').all().flatMap((r) => JSON.parse(r.tags)))].sort(),

    /** Importa CSV (nome, empresa, cargo, e-mail, telefone, origem, etiquetas). Duplicados são pulados. */
    importContacts(csv) {
      const rows = parseCsv(csv);
      if (rows.length < 2) fail({ file: 'O arquivo precisa de cabeçalho e ao menos uma linha.' });
      const head = rows[0].map((h) => fold(h).trim());
      const col = (...names) => head.findIndex((h) => names.includes(h));
      const idx = { name: col('nome', 'name'), company: col('empresa', 'company'), role: col('cargo', 'role'), email: col('e-mail', 'email'), phone: col('telefone', 'celular', 'whatsapp', 'phone'), source: col('origem', 'source'), tags: col('etiquetas', 'tags') };
      if (idx.name < 0) fail({ file: 'Falta a coluna "nome".' });
      const result = { created: 0, duplicates: [], errors: [] };
      const sourceByLabel = Object.fromEntries(Object.entries(SOURCES).map(([k, l]) => [fold(l), k]));
      transaction(db, () => {
        rows.slice(1).forEach((r, i) => {
          const get = (k) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
          const src = fold(get('source'));
          const data = { name: get('name'), company: get('company'), role: get('role'), email: get('email'), phone: get('phone'), source: SOURCES[src] ? src : sourceByLabel[src] ?? 'outro', tags: get('tags').split(/[,;|]/) };
          try {
            api.createContact(data);
            result.created += 1;
          } catch (e) {
            if (e.code === 'duplicate') result.duplicates.push({ line: i + 2, name: data.name });
            else result.errors.push({ line: i + 2, message: e.details ? Object.values(e.details).join(' ') : e.message });
          }
        });
      });
      return result;
    },
    exportContacts() {
      const head = ['nome', 'empresa', 'cargo', 'email', 'telefone', 'origem', 'etiquetas', 'negócios abertos', 'último contato'];
      const rows = api.contacts().map((c) => [c.name, c.company ?? '', c.role ?? '', c.email ?? '', c.phone ?? '', SOURCES[c.source], c.tags.join(', '), c.openDeals, c.lastContactAt ? dayOf(c.lastContactAt).split('-').reverse().join('/') : '']);
      return `﻿${[head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
    },
  };

  // ───── oportunidades
  function toDeal(r) {
    const log = db.prepare('SELECT stage, entered_at FROM stage_log WHERE deal_id = ? ORDER BY id').all(r.id);
    const last = lastTouch(r.contact_id, r.id) ?? r.created_at;
    const idleDays = Math.floor((now().getTime() - Date.parse(last)) / 86_400_000);
    return {
      id: r.id,
      title: r.title,
      contactId: r.contact_id,
      contactName: db.prepare('SELECT name FROM contacts WHERE id = ?').get(r.contact_id)?.name,
      company: db.prepare('SELECT company FROM contacts WHERE id = ?').get(r.contact_id)?.company,
      valueCents: r.value_cents,
      stage: r.stage,
      probability: STAGE[r.stage].probability,
      weightedCents: Math.round((r.value_cents * STAGE[r.stage].probability) / 100),
      owner: r.owner,
      expectedClose: r.expected_close,
      overdue: Boolean(r.expected_close && OPEN.has(r.stage) && r.expected_close < today()),
      lostReason: r.lost_reason,
      position: r.position,
      createdAt: r.created_at,
      closedAt: r.closed_at,
      enteredStageAt: log.at(-1)?.entered_at ?? r.created_at,
      daysInStage: Math.floor((now().getTime() - Date.parse(log.at(-1)?.entered_at ?? r.created_at)) / 86_400_000),
      idleDays,
      stale: OPEN.has(r.stage) && idleDays >= staleDays,
      history: log.map((l) => ({ stage: l.stage, at: l.entered_at })),
    };
  }
  /** Data da última atividade feita (do negócio, ou do contato quando não se pede o negócio). */
  function lastTouch(contactId, dealId = null) {
    const r = dealId
      ? db.prepare('SELECT MAX(done_at) AS t FROM activities WHERE contact_id = ? AND (deal_id = ? OR deal_id IS NULL) AND done_at IS NOT NULL').get(contactId, dealId)
      : db.prepare('SELECT MAX(done_at) AS t FROM activities WHERE contact_id = ? AND done_at IS NOT NULL').get(contactId);
    return r?.t ?? null;
  }
  const dealRow = (id) => {
    const r = db.prepare('SELECT * FROM deals WHERE id = ?').get(Number(id));
    if (!r) throw new HttpError(404, 'not_found', 'Oportunidade não encontrada.');
    return r;
  };

  Object.assign(api, {
    createDeal(input) {
      const d = {};
      const title = text(input.title, 160);
      if (!title) d.title = 'Dê um nome à oportunidade.';
      const contactId = Number(input.contactId);
      if (!db.prepare('SELECT 1 FROM contacts WHERE id = ?').get(contactId)) d.contactId = 'Escolha um contato.';
      const value = typeof input.valueCents === 'number' ? input.valueCents : parseMoney(input.value ?? '0');
      if (!Number.isSafeInteger(value) || value < 0) d.valueCents = 'Valor inválido.';
      const stage = input.stage ?? 'prospeccao';
      if (!OPEN.has(stage)) d.stage = 'Comece numa etapa em aberto.';
      if (input.expectedClose && !isDate(input.expectedClose)) d.expectedClose = 'Data inválida.';
      if (Object.keys(d).length) fail(d);
      const ts = stamp();
      return transaction(db, () => {
        const pos = (db.prepare('SELECT MAX(position) AS p FROM deals WHERE stage = ?').get(stage).p ?? 0) + 1;
        const r = db.prepare('INSERT INTO deals (title, contact_id, value_cents, stage, owner, expected_close, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(title, contactId, value, stage, text(input.owner, 60) || null, input.expectedClose || null, pos, ts, ts);
        const id = Number(r.lastInsertRowid);
        db.prepare('INSERT INTO stage_log (deal_id, stage, entered_at) VALUES (?,?,?)').run(id, stage, ts);
        return api.deal(id);
      });
    },
    deal: (id) => toDeal(dealRow(id)),
    updateDeal(id, input) {
      const r = dealRow(id);
      const d = {};
      const sets = {};
      if ('title' in input) {
        sets.title = text(input.title, 160);
        if (!sets.title) d.title = 'Dê um nome à oportunidade.';
      }
      if ('valueCents' in input) {
        if (!Number.isSafeInteger(input.valueCents) || input.valueCents < 0) d.valueCents = 'Valor inválido.';
        sets.value_cents = input.valueCents;
      }
      if ('owner' in input) sets.owner = text(input.owner, 60) || null;
      if ('expectedClose' in input) {
        if (input.expectedClose && !isDate(input.expectedClose)) d.expectedClose = 'Data inválida.';
        sets.expected_close = input.expectedClose || null;
      }
      if (Object.keys(d).length) fail(d);
      const keys = Object.keys(sets);
      if (keys.length) db.prepare(`UPDATE deals SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => sets[k]), stamp(), r.id);
      return api.deal(r.id);
    },
    removeDeal(id) {
      const r = dealRow(id);
      db.prepare('DELETE FROM deals WHERE id = ?').run(r.id);
      return { removed: r.id };
    },
    /**
     * Move no funil (arrastar ou escolher a etapa). `beforeId` posiciona antes de outro card.
     * Perder exige motivo; reabrir um negócio fechado volta para a etapa escolhida.
     */
    moveDeal(id, { stage, beforeId = null, lostReason }) {
      const r = dealRow(id);
      if (!STAGE[stage]) fail({ stage: 'Etapa desconhecida.' });
      if (stage === 'perdido' && !text(lostReason, 200)) fail({ lostReason: 'Informe por que foi perdida.' });
      const ts = stamp();
      return transaction(db, () => {
        let pos;
        const before = beforeId ? db.prepare('SELECT position FROM deals WHERE id = ? AND stage = ?').get(Number(beforeId), stage) : null;
        if (before) {
          const prev = db.prepare('SELECT MAX(position) AS p FROM deals WHERE stage = ? AND position < ? AND id != ?').get(stage, before.position, r.id).p;
          pos = prev === null ? before.position - 1 : (prev + before.position) / 2;
        } else pos = (db.prepare('SELECT MAX(position) AS p FROM deals WHERE stage = ? AND id != ?').get(stage, r.id).p ?? 0) + 1;
        const closing = !OPEN.has(stage);
        db.prepare('UPDATE deals SET stage = ?, position = ?, lost_reason = ?, closed_at = ?, updated_at = ? WHERE id = ?').run(stage, pos, stage === 'perdido' ? text(lostReason, 200) : null, closing ? (r.closed_at && !OPEN.has(r.stage) ? r.closed_at : ts) : null, ts, r.id);
        if (stage !== r.stage) db.prepare('INSERT INTO stage_log (deal_id, stage, entered_at) VALUES (?,?,?)').run(r.id, stage, ts);
        return api.deal(r.id);
      });
    },
    /** Funil: oportunidades por etapa, em ordem. Fechadas só dos últimos 30 dias. */
    board({ owner } = {}) {
      const since = new Date(now().getTime() - 30 * 86_400_000).toISOString();
      let deals = db.prepare("SELECT * FROM deals WHERE stage IN ('prospeccao','qualificacao','proposta','negociacao') OR closed_at >= ? ORDER BY position, id").all(since).map(toDeal);
      if (owner) deals = deals.filter((d) => d.owner === owner);
      return STAGES.map((s) => {
        const list = deals.filter((d) => d.stage === s.id);
        return { ...s, deals: list, totalCents: list.reduce((a, d) => a + d.valueCents, 0), weightedCents: list.reduce((a, d) => a + d.weightedCents, 0) };
      });
    },
  });

  // ───── atividades
  function toActivity(r) {
    return { id: r.id, contactId: r.contact_id, dealId: r.deal_id, type: r.type, summary: r.summary, dueDate: r.due_date, doneAt: r.done_at, createdAt: r.created_at, overdue: Boolean(!r.done_at && r.due_date && r.due_date < today()) };
  }
  Object.assign(api, {
    /** Registra algo feito (done=true, padrão) ou agenda uma tarefa (dueDate). */
    addActivity(input) {
      const d = {};
      const contact = db.prepare('SELECT id FROM contacts WHERE id = ?').get(Number(input.contactId));
      if (!contact) d.contactId = 'Escolha um contato.';
      if (!(input.type in ACTIVITY_TYPES)) d.type = 'Tipo inválido.';
      const summary = text(input.summary, 2000);
      if (!summary) d.summary = 'Descreva a atividade.';
      if (input.dueDate && !isDate(input.dueDate)) d.dueDate = 'Data inválida.';
      let dealId = input.dealId ? Number(input.dealId) : null;
      if (dealId && !db.prepare('SELECT 1 FROM deals WHERE id = ? AND contact_id = ?').get(dealId, Number(input.contactId))) d.dealId = 'Essa oportunidade não é deste contato.';
      if (Object.keys(d).length) fail(d);
      const pending = Boolean(input.dueDate) && input.done !== true;
      const ts = stamp();
      const r = db.prepare('INSERT INTO activities (contact_id, deal_id, type, summary, due_date, done_at, created_at) VALUES (?,?,?,?,?,?,?)').run(contact.id, dealId, input.type, summary, input.dueDate || null, pending ? null : ts, ts);
      return toActivity(db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(r.lastInsertRowid)));
    },
    completeActivity(id, { done = true } = {}) {
      const r = db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(id));
      if (!r) throw new HttpError(404, 'not_found', 'Atividade não encontrada.');
      db.prepare('UPDATE activities SET done_at = ? WHERE id = ?').run(done ? stamp() : null, r.id);
      return toActivity(db.prepare('SELECT * FROM activities WHERE id = ?').get(r.id));
    },
    removeActivity(id) {
      const res = db.prepare('DELETE FROM activities WHERE id = ?').run(Number(id));
      if (!res.changes) throw new HttpError(404, 'not_found', 'Atividade não encontrada.');
      return { removed: Number(id) };
    },
    /** Tarefas em aberto: atrasadas, de hoje e próximas (7 dias). */
    tasks() {
      const t = today();
      const rows = db
        .prepare('SELECT a.*, c.name AS contact_name, d.title AS deal_title FROM activities a JOIN contacts c ON c.id = a.contact_id LEFT JOIN deals d ON d.id = a.deal_id WHERE a.done_at IS NULL ORDER BY a.due_date, a.id')
        .all()
        .map((r) => ({ ...toActivity(r), contactName: r.contact_name, dealTitle: r.deal_title }));
      return { overdue: rows.filter((r) => r.dueDate < t), today: rows.filter((r) => r.dueDate === t), upcoming: rows.filter((r) => r.dueDate > t && r.dueDate <= addDays(t, 7)), later: rows.filter((r) => r.dueDate > addDays(t, 7)) };
    },

    /** Números do funil num período (padrão: 90 dias). */
    report({ days = 90 } = {}) {
      const since = new Date(now().getTime() - days * 86_400_000).toISOString();
      const all = db.prepare('SELECT * FROM deals').all().map(toDeal);
      const closed = all.filter((d) => d.closedAt && d.closedAt >= since);
      const won = closed.filter((d) => d.stage === 'ganho');
      const lost = closed.filter((d) => d.stage === 'perdido');
      const open = all.filter((d) => OPEN.has(d.stage));
      const cycle = won.map((d) => (Date.parse(d.closedAt) - Date.parse(d.createdAt)) / 86_400_000);
      const contacts = db.prepare('SELECT id, source FROM contacts').all();
      const bySource = Object.entries(SOURCES)
        .map(([k, label]) => {
          const ids = new Set(contacts.filter((c) => c.source === k).map((c) => c.id));
          const w = won.filter((d) => ids.has(d.contactId));
          const l = lost.filter((d) => ids.has(d.contactId));
          return { source: k, label, contacts: ids.size, won: w.length, lost: l.length, wonCents: w.reduce((a, d) => a + d.valueCents, 0), winRate: w.length + l.length ? Math.round((w.length / (w.length + l.length)) * 100) : null };
        })
        .filter((s) => s.contacts);
      const reasons = {};
      for (const d of lost) reasons[d.lostReason] = (reasons[d.lostReason] ?? 0) + 1;
      // conversão entre etapas: quantos negócios que passaram por uma etapa chegaram à seguinte
      const reached = (stage) => all.filter((d) => d.history.some((h) => h.stage === stage) || STAGES.findIndex((s) => s.id === d.stage) > STAGES.findIndex((s) => s.id === stage) && d.stage !== 'perdido').length;
      const funnel = STAGES.slice(0, 5).map((s) => ({ stage: s.id, label: s.label, reached: reached(s.id) }));
      return {
        days,
        open: { count: open.length, totalCents: open.reduce((a, d) => a + d.valueCents, 0), weightedCents: open.reduce((a, d) => a + d.weightedCents, 0) },
        won: { count: won.length, totalCents: won.reduce((a, d) => a + d.valueCents, 0) },
        lost: { count: lost.length, totalCents: lost.reduce((a, d) => a + d.valueCents, 0) },
        winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
        avgTicketCents: won.length ? Math.round(won.reduce((a, d) => a + d.valueCents, 0) / won.length) : null,
        avgCycleDays: cycle.length ? Math.round(cycle.reduce((a, b) => a + b, 0) / cycle.length) : null,
        stale: open.filter((d) => d.stale).map((d) => ({ id: d.id, title: d.title, contactName: d.contactName, idleDays: d.idleDays, stage: d.stage })),
        lostReasons: Object.entries(reasons).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
        bySource,
        funnel,
        owners: [...new Set(all.map((d) => d.owner).filter(Boolean))].sort(),
      };
    },
    close: () => db.close(),
  });
  return api;
}
