// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const text = (el) => (typeof el === 'string' ? $(el) : el)?.textContent.replace(/\s+/g, ' ').trim();
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = fn();
      if (v) return v;
    } catch {}
    if (Date.now() > end) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 15));
  }
};
const titles = (stage) => $$(`.col--${stage} .deal__title`).map(text);
const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
let server;
beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  globalThis.fetch = (u, o) => nodeFetch(server.base + u, o);
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  await import('../src/main.js');
  await until(() => document.body.dataset.state === 'pronto');
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 400)); // deixa terminar as requisições em andamento
  globalThis.fetch = nodeFetch;
  await server?.stop();
});

describe('funil', () => {
  it('colunas com totais e cards marcados', () => {
    expect($$('.col h2').map(text)).toEqual(['Prospecção2', 'Qualificação2', 'Proposta enviada2', 'Negociação1', 'Ganho1', 'Perdido1']);
    expect(text('#sums')).toBe('Em aberto R$ 41.400,00Previsão ponderada R$ 15.525,00');
    const stale = $$('.deal.is-stale .deal__title').map(text).sort();
    expect(stale).toEqual(['Catálogo online + WhatsApp', 'Site institucional']);
    expect(text($('.col--proposta .flag--late'))).toMatch(/^previsão \d{2}\/\d{2}\/\d{4}$/);
    expect(text('#task-count')).toBe('3');
    expect($('#task-count').classList.contains('pill--bad')).toBe(true);
  });

  it('arrastar para outra etapa move a oportunidade', async () => {
    const card = $$('.deal').find((d) => text(d.querySelector('.deal__title')) === 'Reservas online');
    fire(card, 'dragstart');
    fire($('.col--proposta'), 'dragover');
    expect($('.col--proposta').classList.contains('is-over')).toBe(true);
    fire($('.col--proposta'), 'drop');
    await until(() => titles('proposta').includes('Reservas online'));
    expect(titles('qualificacao')).toEqual(['Agenda e prontuário']);
  });

  it('arrastar para Perdido pede o motivo', async () => {
    const card = $$('.deal').find((d) => text(d.querySelector('.deal__title')) === 'Lembretes por WhatsApp');
    fire(card, 'dragstart');
    fire($('.col--perdido'), 'drop');
    await until(() => $('#lost form'));
    expect(titles('perdido')).not.toContain('Lembretes por WhatsApp');
    $('#lost form').elements.reason.value = 'Sem resposta';
    $('#lost form').requestSubmit();
    await until(() => titles('perdido').includes('Lembretes por WhatsApp'));
    await until(() => text('.d-top .stage') === 'Perdido');
    expect(text('.warn')).toBe('Perdida: Sem resposta');
  });

  it('ganhar pela gaveta', async () => {
    $$('.deal').find((d) => text(d.querySelector('.deal__title')) === 'Sistema de ordens de serviço').click();
    await until(() => text('.d-top h3') === 'Sistema de ordens de serviço');
    $$('.moves button').find((b) => b.textContent === 'Ganho').click();
    await until(() => text('#toast').startsWith('🎉 Ganho: Sistema de ordens de serviço'));
    await until(() => titles('ganho').includes('Sistema de ordens de serviço'));
  });
});

describe('contatos', () => {
  it('lista, busca sem acento e duplicado aponta o existente', async () => {
    $('#tab-contatos').click();
    await until(() => $$('#contacts tbody tr').length === 12);
    $('#cq').value = 'clinica';
    $('#cq').dispatchEvent(new Event('input'));
    await until(() => $$('#contacts tbody tr').length === 2);
    $('#new-contact').click();
    const f = $('#d-body form');
    f.elements.name.value = 'Helena de novo';
    f.elements.email.value = 'HELENA@padaria-estrela.exemplo.com';
    f.requestSubmit();
    await until(() => $('#dup .warn'));
    expect(text('#dup .warn')).toBe('Já existe um contato com esse e-mail ou telefone: Helena Costa. Abrir o contato existente');
    $('#dup .linkbtn').click();
    await until(() => text('#d-title') === 'Helena Costa');
    expect($$('.mini li')).toHaveLength(2);
  });

  it('agendar uma tarefa pelo contato aparece em Tarefas', async () => {
    const f = $('.act');
    f.elements.summary.value = 'Mandar novidades do módulo de delivery';
    f.elements.dueDate.value = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
    f.requestSubmit();
    await until(() => text('#toast') === 'Tarefa agendada.');
    $('#tab-tarefas').click();
    await until(() => $$('.tgroup--today li').length === 3);
    const box = $$('.tgroup--today li').find((li) => li.textContent.includes('módulo de delivery')).querySelector('input');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await until(() => $$('.tgroup--today li').length === 2);
  });
});

describe('relatório', () => {
  it('números e funil', async () => {
    $('#tab-relatorio').click();
    await until(() => $('.funnel'));
    expect($$('.tile strong').map(text)[2]).toMatch(/^\d+%$/);
    expect($$('.funnel li')).toHaveLength(5);
    expect($('.funnel__bar i').getAttribute('style')).toBe('width:100%');
    $('#period').value = '365';
    $('#period').dispatchEvent(new Event('change'));
    await until(() => $$('.card .tbl tbody tr').length >= 5);
  });
});
