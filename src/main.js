import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/dm-mono/400.css';
import './style.css';
import { $, $$, h, fill, toast } from './dom.js';
import { formatMoney, moneyInput, parseMoney } from '../server/shared/money.js';
import { formatDate } from '../server/shared/dates.js';

let config;
let tab = 'funil';
const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const ago = (iso) => {
  if (!iso) return 'nunca';
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`;
};

// ───────────────────────────────────────── API
let key = '';
try {
  key = sessionStorage.getItem('crm:chave') ?? '';
} catch {
  /* sem armazenamento */
}
class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Erro ${status}`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details ?? null;
  }
}
async function api(path, { method = 'GET', body, type, raw } = {}) {
  const headers = {};
  if (key) headers['X-Api-Key'] = key;
  if (body !== undefined) headers['Content-Type'] = type ?? 'application/json';
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : type ? body : JSON.stringify(body) });
  if (res.status === 401) {
    $('#keybar').hidden = false;
    $('#key-msg').textContent = key ? 'Chave recusada.' : 'Este painel exige chave de acesso.';
  }
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return raw ? res : res.json();
}

// ───────────────────────────────────────── abas
const tabs = $$('[role="tab"]');
function select(t) {
  for (const x of tabs) {
    x.setAttribute('aria-selected', String(x === t));
    x.tabIndex = x === t ? 0 : -1;
    $(`#${x.getAttribute('aria-controls')}`).hidden = x !== t;
  }
  tab = t.id.slice(4);
  load();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => select(t));
  t.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const n = tabs[(i + d + tabs.length) % tabs.length];
    n.focus();
    select(n);
  });
});
const loaders = () => ({ funil: loadBoard, contatos: loadContacts, tarefas: loadTasks, relatorio: loadReport });
const load = () => loaders()[tab]().then(loadTaskCount).catch((err) => toast(err.message));

// ───────────────────────────────────────── funil
let dragged = null;
function dealCard(d) {
  const card = h(
    'article',
    { class: `deal${d.stale ? ' is-stale' : ''}`, draggable: 'true', tabindex: '0', dataset: { id: String(d.id) }, 'aria-label': `${d.title}, ${d.contactName}, ${formatMoney(d.valueCents)}` },
    h('b', { class: 'deal__title' }, d.title),
    h('span', { class: 'deal__who' }, d.company ? `${d.contactName} · ${d.company}` : d.contactName),
    h('span', { class: 'deal__foot' }, h('span', { class: 'mono' }, formatMoney(d.valueCents)), d.owner ? h('span', { class: 'owner' }, d.owner) : null),
    d.stale || d.overdue || d.lostReason
      ? h('span', { class: 'deal__flags' }, d.stale ? h('span', { class: 'flag flag--stale' }, `parado há ${d.idleDays} d`) : null, d.overdue ? h('span', { class: 'flag flag--late' }, `previsão ${formatDate(d.expectedClose)}`) : null, d.lostReason ? h('span', { class: 'flag' }, d.lostReason) : null)
      : null,
  );
  card.addEventListener('click', () => openDeal(d.id));
  card.addEventListener('keydown', (e) => e.key === 'Enter' && openDeal(d.id));
  card.addEventListener('dragstart', (e) => {
    dragged = d;
    card.classList.add('is-dragging');
    e.dataTransfer?.setData('text/plain', String(d.id));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('is-dragging');
    $$('.col.is-over').forEach((c) => c.classList.remove('is-over'));
  });
  return card;
}
async function moveDeal(d, stage, beforeId = null, lostReason) {
  if (stage === 'perdido' && !lostReason) return lostForm(d, beforeId);
  try {
    const r = await api(`/oportunidades/${d.id}/mover`, { method: 'POST', body: { stage, beforeId, lostReason } });
    if (stage === 'ganho' && d.stage !== 'ganho') toast(`🎉 Ganho: ${r.title} (${formatMoney(r.valueCents)})`);
    await loadBoard();
  } catch (err) {
    toast(err.message);
    loadBoard();
  }
}
async function loadBoard() {
  const owner = $('#owner').value;
  const cols = await api(`/funil${owner ? `?responsavel=${encodeURIComponent(owner)}` : ''}`);
  const open = cols.filter((c) => !['ganho', 'perdido'].includes(c.id));
  fill($('#sums'), h('span', {}, 'Em aberto ', h('b', {}, formatMoney(open.reduce((a, c) => a + c.totalCents, 0)))), h('span', {}, 'Previsão ponderada ', h('b', {}, formatMoney(open.reduce((a, c) => a + c.weightedCents, 0)))));
  fill(
    $('#board'),
    cols.map((c) => {
      const list = h('div', { class: 'col__list' }, c.deals.map(dealCard));
      const col = h('section', { class: `col col--${c.id}`, dataset: { stage: c.id }, 'aria-label': c.label }, h('header', {}, h('h2', {}, c.label, h('span', { class: 'n' }, String(c.deals.length))), h('span', { class: 'col__sum' }, formatMoney(c.totalCents), ['ganho', 'perdido'].includes(c.id) ? h('small', {}, ' · 30 dias') : h('small', {}, ` · ${c.probability}%`))), list);
      col.addEventListener('dragover', (e) => {
        if (!dragged) return;
        e.preventDefault();
        col.classList.add('is-over');
      });
      col.addEventListener('dragleave', (e) => !col.contains(e.relatedTarget) && col.classList.remove('is-over'));
      col.addEventListener('drop', (e) => {
        e.preventDefault();
        col.classList.remove('is-over');
        if (!dragged) return;
        const target = e.target.closest?.('.deal');
        const beforeId = target && target.dataset.id !== String(dragged.id) ? Number(target.dataset.id) : null;
        const d = dragged;
        dragged = null;
        if (d.stage !== c.id || beforeId) moveDeal(d, c.id, beforeId);
      });
      return col;
    }),
  );
  const cur = $('#owner').value;
  const owners = (await api('/relatorio?dias=365')).owners;
  fill($('#owner'), h('option', { value: '' }, 'Todos os responsáveis'), owners.map((o) => h('option', { value: o, selected: o === cur }, o)));
}
$('#owner').addEventListener('change', loadBoard);

// ───────────────────────────────────────── contatos
async function loadContacts() {
  const p = new URLSearchParams();
  if ($('#cq').value.trim()) p.set('q', $('#cq').value.trim());
  if ($('#ctag').value) p.set('etiqueta', $('#ctag').value);
  const list = await api(`/contatos?${p}`);
  fill(
    $('#contacts'),
    h('thead', {}, h('tr', {}, h('th', {}, 'Contato'), h('th', {}, 'Telefone / e-mail'), h('th', {}, 'Origem'), h('th', { class: 'num' }, 'Em aberto'), h('th', {}, 'Último contato'))),
    h(
      'tbody',
      {},
      list.length
        ? list.map((c) =>
            h(
              'tr',
              { class: 'row', tabindex: '0', onclick: () => openContact(c.id), onkeydown: (e) => e.key === 'Enter' && openContact(c.id) },
              h('td', {}, h('b', {}, c.name), h('span', { class: 'sub' }, [c.role, c.company].filter(Boolean).join(' · ')), c.tags.length ? h('span', { class: 'tags' }, c.tags.map((t) => h('span', { class: 'tag' }, t))) : null),
              h('td', {}, c.phone ? h('span', { class: 'mono' }, c.phone) : null, c.email ? h('span', { class: 'sub' }, c.email) : null),
              h('td', {}, config.sources[c.source]),
              h('td', { class: 'num' }, c.openDeals ? [formatMoney(c.openValueCents), h('span', { class: 'sub' }, `${c.openDeals} oportunidade(s)`)] : '—'),
              h('td', {}, ago(c.lastContactAt)),
            ),
          )
        : h('tr', {}, h('td', { colspan: '5', class: 'empty' }, 'Nenhum contato encontrado.')),
    ),
  );
}
let ct;
$('#cq').addEventListener('input', () => {
  clearTimeout(ct);
  ct = setTimeout(loadContacts, 200);
});
$('#ctag').addEventListener('change', loadContacts);
$('#import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const r = await api('/contatos/importar', { method: 'POST', body: await file.text(), type: 'text/csv' });
    toast(`${r.created} contato(s) importado(s)${r.duplicates.length ? `, ${r.duplicates.length} já existia(m)` : ''}${r.errors.length ? `, ${r.errors.length} com erro (linha ${r.errors.map((x) => x.line).join(', ')})` : ''}.`);
    await refreshConfig();
    loadContacts();
  } catch (err) {
    toast(err.message);
  }
});
$('#export').addEventListener('click', async () => {
  try {
    const res = await api('/contatos.csv', { raw: true });
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: 'contatos.csv' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) {
    toast(err.message);
  }
});

// ───────────────────────────────────────── tarefas
async function loadTaskCount() {
  const t = await api('/tarefas');
  const n = t.overdue.length + t.today.length;
  $('#task-count').hidden = !n;
  $('#task-count').textContent = String(n);
  $('#task-count').classList.toggle('pill--bad', t.overdue.length > 0);
  return t;
}
async function loadTasks() {
  const t = await loadTaskCount();
  const group = (title, list, cls) =>
    h(
      'section',
      { class: `tgroup ${cls}` },
      h('h2', {}, title, h('span', { class: 'n' }, String(list.length))),
      list.length
        ? h(
            'ul',
            {},
            list.map((a) =>
              h(
                'li',
                { class: 'task' },
                h('input', { type: 'checkbox', 'aria-label': `Concluir: ${a.summary}`, onchange: async () => {
                    await api(`/atividades/${a.id}/concluir`, { method: 'POST', body: { done: true } }).catch((err) => toast(err.message));
                    toast('Tarefa concluída e registrada no histórico do contato.');
                    loadTasks();
                  } }),
                h('div', {}, h('span', { class: 'task__sum' }, a.summary), h('span', { class: 'sub' }, `${config.activityTypes[a.type]} · `, h('button', { type: 'button', class: 'linkbtn', onclick: () => openContact(a.contactId) }, a.contactName), a.dealTitle ? ` · ${a.dealTitle}` : '')),
                h('span', { class: 'task__date' }, formatDate(a.dueDate)),
              ),
            ),
          )
        : h('p', { class: 'muted' }, 'Nada aqui.'),
    );
  fill($('#tasks'), group('Atrasadas', t.overdue, 'tgroup--late'), group('Hoje', t.today, 'tgroup--today'), group('Próximos 7 dias', t.upcoming, ''), t.later.length ? group('Mais adiante', t.later, '') : null);
}

// ───────────────────────────────────────── relatório
async function loadReport() {
  const r = await api(`/relatorio?dias=${$('#period').value}`);
  const tile = (label, value, sub) => h('div', { class: 'tile' }, h('span', { class: 'tile__l' }, label), h('strong', {}, value), sub ? h('span', { class: 'sub' }, sub) : null);
  const maxReached = Math.max(1, ...r.funnel.map((f) => f.reached));
  fill(
    $('#report'),
    h(
      'div',
      { class: 'tiles' },
      tile('Em aberto (ponderado)', formatMoney(r.open.weightedCents), `${r.open.count} oportunidade(s) · ${formatMoney(r.open.totalCents)} no total`),
      tile('Ganho no período', formatMoney(r.won.totalCents), `${r.won.count} negócio(s)`),
      tile('Taxa de conversão', r.winRate === null ? '—' : `${r.winRate}%`, `${r.won.count} ganhos × ${r.lost.count} perdidos`),
      tile('Ticket médio', r.avgTicketCents === null ? '—' : formatMoney(r.avgTicketCents), r.avgCycleDays === null ? null : `ciclo médio de ${r.avgCycleDays} dias`),
    ),
    h(
      'div',
      { class: 'rgrid' },
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Funil de conversão'),
        h('p', { class: 'sub' }, 'Quantas oportunidades chegaram a cada etapa (todas as já cadastradas).'),
        h(
          'ol',
          { class: 'funnel' },
          r.funnel.map((f, i) => {
            const prev = i ? r.funnel[i - 1].reached : null;
            return h('li', {}, h('span', { class: 'funnel__l' }, f.label), h('span', { class: 'funnel__bar' }, h('i', { style: `width:${(f.reached / maxReached) * 100}%` })), h('span', { class: 'funnel__n' }, String(f.reached), prev ? h('small', {}, ` ${Math.round((f.reached / prev) * 100)}%`) : null));
          }),
        ),
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Por que perdemos'),
        r.lostReasons.length ? h('ul', { class: 'reasons' }, r.lostReasons.map((x) => h('li', {}, h('span', {}, x.reason), h('b', {}, String(x.count))))) : h('p', { class: 'muted' }, 'Nenhuma perda no período.'),
        h('h2', { class: 'mt' }, `Paradas (sem atividade há ${config.staleDays}+ dias)`),
        r.stale.length ? h('ul', { class: 'reasons' }, r.stale.map((s) => h('li', {}, h('button', { type: 'button', class: 'linkbtn', onclick: () => openDeal(s.id) }, `${s.title} — ${s.contactName}`), h('b', {}, `${s.idleDays} d`)))) : h('p', { class: 'muted' }, 'Nenhuma. Bom trabalho!'),
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Por origem do contato'),
      h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, 'Origem'), h('th', { class: 'num' }, 'Contatos'), h('th', { class: 'num' }, 'Ganhos'), h('th', { class: 'num' }, 'Perdidos'), h('th', { class: 'num' }, 'Conversão'), h('th', { class: 'num' }, 'Valor ganho'))), h('tbody', {}, r.bySource.map((s) => h('tr', {}, h('td', {}, s.label), h('td', { class: 'num' }, String(s.contacts)), h('td', { class: 'num' }, String(s.won)), h('td', { class: 'num' }, String(s.lost)), h('td', { class: 'num' }, s.winRate === null ? '—' : `${s.winRate}%`), h('td', { class: 'num' }, formatMoney(s.wonCents))))))),
    ),
  );
}
$('#period').addEventListener('change', loadReport);

// ───────────────────────────────────────── gaveta e formulários
const openDrawer = (title) => {
  $('#d-title').textContent = title;
  $('#drawer').hidden = false;
  $('#scrim').hidden = false;
};
const closeDrawer = () => {
  $('#drawer').hidden = true;
  $('#scrim').hidden = true;
};
$('#d-close').addEventListener('click', closeDrawer);
$('#scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('#drawer').hidden && closeDrawer());
const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
function showErrors(form, err) {
  $$('.field__err', form).forEach((n) => n.remove());
  $$('[aria-invalid]', form).forEach((n) => n.removeAttribute('aria-invalid'));
  if (!err.details || err.code === 'duplicate') return false;
  for (const [name, msg] of Object.entries(err.details)) {
    const input = form.elements[name];
    if (!input) continue;
    input.setAttribute('aria-invalid', 'true');
    input.closest('label').append(h('span', { class: 'field__err' }, msg));
  }
  form.querySelector('[aria-invalid]')?.focus();
  return true;
}

function contactForm(c = null) {
  openDrawer(c ? `Editar ${c.name}` : 'Novo contato');
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    h('div', { class: 'grid2' }, field('Nome', h('input', { name: 'name', value: c?.name ?? '' })), field('Empresa', h('input', { name: 'company', value: c?.company ?? '' }))),
    h('div', { class: 'grid2' }, field('Cargo', h('input', { name: 'role', value: c?.role ?? '' })), field('Origem', h('select', { name: 'source' }, Object.entries(config.sources).map(([k, l]) => h('option', { value: k, selected: k === (c?.source ?? 'outro') }, l))))),
    h('div', { class: 'grid2' }, field('E-mail', h('input', { name: 'email', type: 'email', value: c?.email ?? '' })), field('Telefone / WhatsApp', h('input', { name: 'phone', inputmode: 'tel', value: c?.phone ?? '' }))),
    field('Etiquetas (separadas por vírgula)', h('input', { name: 'tags', value: c?.tags.join(', ') ?? '', list: 'tag-list' })),
    h('datalist', { id: 'tag-list' }, config.tags.map((t) => h('option', { value: t }))),
    field('Observações', h('textarea', { name: 'notes', rows: '3' }, c?.notes ?? '')),
    h('div', { class: 'dup', id: 'dup' }),
    h('div', { class: 'actions' }, h('button', { class: 'btn' }, c ? 'Salvar' : 'Cadastrar'), h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => (c ? openContact(c.id) : closeDrawer()) }, 'Cancelar')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const body = { name: f.name.value, company: f.company.value, role: f.role.value, source: f.source.value, email: f.email.value, phone: f.phone.value, tags: f.tags.value, notes: f.notes.value };
    try {
      const saved = c ? await api(`/contatos/${c.id}`, { method: 'PATCH', body }) : await api('/contatos', { method: 'POST', body });
      toast(c ? 'Contato atualizado.' : 'Contato cadastrado.');
      await refreshConfig();
      if (tab === 'contatos') loadContacts();
      openContact(saved.id);
    } catch (err) {
      if (err.code === 'duplicate') fill($('#dup'), h('p', { class: 'warn' }, err.message, ' ', h('button', { type: 'button', class: 'linkbtn', onclick: () => openContact(err.details.existingId) }, 'Abrir o contato existente')));
      else if (!showErrors(form, err)) toast(err.message);
    }
  });
  fill($('#d-body'), form);
  form.elements.name.focus();
}

async function openContact(id) {
  let c;
  try {
    c = await api(`/contatos/${id}`);
  } catch (err) {
    return toast(err.message);
  }
  openDrawer(c.name);
  const actForm = h(
    'form',
    { class: 'form act', novalidate: true },
    h('div', { class: 'grid2' }, field('Tipo', h('select', { name: 'type' }, Object.entries(config.activityTypes).map(([k, l]) => h('option', { value: k }, l)))), field('Oportunidade', h('select', { name: 'dealId' }, h('option', { value: '' }, '—'), c.deals.filter((d) => !['ganho', 'perdido'].includes(d.stage)).map((d) => h('option', { value: String(d.id) }, d.title))))),
    field('O que aconteceu / o que fazer', h('textarea', { name: 'summary', rows: '2' })),
    h('div', { class: 'grid2' }, field('Agendar para (deixe vazio se já foi feito)', h('input', { name: 'dueDate', type: 'date' })), h('div', { class: 'actions end' }, h('button', { class: 'btn btn--sm' }, 'Registrar'))),
  );
  actForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = actForm.elements;
    try {
      await api('/atividades', { method: 'POST', body: { contactId: c.id, type: f.type.value, summary: f.summary.value, dueDate: f.dueDate.value || undefined, dealId: f.dealId.value || undefined } });
      toast(f.dueDate.value ? 'Tarefa agendada.' : 'Atividade registrada.');
      openContact(c.id);
      loadTaskCount();
    } catch (err) {
      if (!showErrors(actForm, err)) toast(err.message);
    }
  });
  const stageLabel = Object.fromEntries(config.stages.map((s) => [s.id, s.label]));
  fill(
    $('#d-body'),
    h('div', { class: 'd-top' }, h('div', {}, h('h3', {}, c.name), h('p', { class: 'sub' }, [c.role, c.company].filter(Boolean).join(' · ') || '—')), h('button', { type: 'button', class: 'btn btn--sm btn--ghost', onclick: () => contactForm(c) }, 'Editar')),
    h('dl', { class: 'info' }, c.phone ? [h('dt', {}, 'Telefone'), h('dd', {}, h('a', { href: `https://wa.me/55${c.phone.replace(/\D/g, '')}`, target: '_blank', rel: 'noopener' }, c.phone))] : null, c.email ? [h('dt', {}, 'E-mail'), h('dd', {}, h('a', { href: `mailto:${c.email}` }, c.email))] : null, h('dt', {}, 'Origem'), h('dd', {}, config.sources[c.source]), c.tags.length ? [h('dt', {}, 'Etiquetas'), h('dd', {}, h('span', { class: 'tags' }, c.tags.map((t) => h('span', { class: 'tag' }, t))))] : null, h('dt', {}, 'Último contato'), h('dd', {}, ago(c.lastContactAt)), c.notes ? [h('dt', {}, 'Observações'), h('dd', {}, c.notes)] : null),
    h('section', { class: 'd-sec' }, h('div', { class: 'sec-head' }, h('h4', {}, 'Oportunidades'), h('button', { type: 'button', class: 'btn btn--sm', onclick: () => dealForm(c.id) }, '+ Oportunidade')), c.deals.length ? h('ul', { class: 'mini' }, c.deals.map((d) => h('li', {}, h('button', { type: 'button', class: 'linkbtn', onclick: () => openDeal(d.id) }, d.title), h('span', { class: `stage stage--${d.stage}` }, stageLabel[d.stage]), h('span', { class: 'mono' }, formatMoney(d.valueCents))))) : h('p', { class: 'muted' }, 'Nenhuma ainda.')),
    h('section', { class: 'd-sec' }, h('h4', {}, 'Registrar atividade ou agendar tarefa'), actForm),
    h(
      'section',
      { class: 'd-sec' },
      h('h4', {}, 'Histórico'),
      c.activities.length
        ? h(
            'ol',
            { class: 'timeline' },
            c.activities.map((a) =>
              h('li', { class: a.doneAt ? '' : 'pending' }, h('span', { class: 'tl__meta' }, `${config.activityTypes[a.type]} · ${a.doneAt ? dayOf(a.doneAt) : `agendada para ${formatDate(a.dueDate)}`}`), h('span', {}, a.summary), !a.doneAt ? h('button', { type: 'button', class: 'linkbtn', onclick: async () => {
                    await api(`/atividades/${a.id}/concluir`, { method: 'POST', body: { done: true } });
                    openContact(c.id);
                    loadTaskCount();
                  } }, 'marcar como feita') : null),
            ),
          )
        : h('p', { class: 'muted' }, 'Sem atividades.'),
    ),
    h('div', { class: 'danger' }, h('button', { type: 'button', class: 'linkbtn', onclick: (e) => {
          const b = e.currentTarget;
          if (b.dataset.armed !== 'true') {
            b.dataset.armed = 'true';
            b.textContent = `Confirmar: apagar ${c.name}, oportunidades e histórico`;
            return;
          }
          api(`/contatos/${c.id}`, { method: 'DELETE' }).then(() => {
            toast('Contato excluído.');
            closeDrawer();
            load();
          });
        } }, 'Excluir contato (LGPD: apaga todos os dados dele)')),
  );
}

async function dealForm(contactId = null) {
  const contacts = await api('/contatos');
  if (!contacts.length) return toast('Cadastre um contato primeiro.');
  openDrawer('Nova oportunidade');
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    field('Título', h('input', { name: 'title', placeholder: 'ex.: Site institucional' })),
    field('Contato', h('select', { name: 'contactId' }, contacts.map((c) => h('option', { value: String(c.id), selected: c.id === contactId }, c.company ? `${c.name} — ${c.company}` : c.name)))),
    h('div', { class: 'grid2' }, field('Valor (R$)', h('input', { name: 'valueCents', inputmode: 'decimal', placeholder: '0,00' })), field('Etapa', h('select', { name: 'stage' }, config.stages.filter((s) => s.probability > 0 && s.probability < 100).map((s) => h('option', { value: s.id }, s.label))))),
    h('div', { class: 'grid2' }, field('Responsável', h('input', { name: 'owner' })), field('Previsão de fechamento', h('input', { name: 'expectedClose', type: 'date' }))),
    h('div', { class: 'actions' }, h('button', { class: 'btn' }, 'Criar oportunidade')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const cents = parseMoney(f.valueCents.value || '0');
    if (cents === null) return showErrors(form, { details: { valueCents: 'Valor inválido.' } });
    try {
      const d = await api('/oportunidades', { method: 'POST', body: { title: f.title.value, contactId: Number(f.contactId.value), valueCents: cents, stage: f.stage.value, owner: f.owner.value, expectedClose: f.expectedClose.value || undefined } });
      toast('Oportunidade criada.');
      if (tab === 'funil') loadBoard();
      openDeal(d.id);
    } catch (err) {
      if (!showErrors(form, err)) toast(err.message);
    }
  });
  fill($('#d-body'), form);
  form.elements.title.focus();
}

async function openDeal(id) {
  let d;
  try {
    d = await api(`/oportunidades/${id}`);
  } catch (err) {
    return toast(err.message);
  }
  openDrawer(d.title);
  const stageLabel = Object.fromEntries(config.stages.map((s) => [s.id, s.label]));
  const value = h('input', { name: 'value', value: moneyInput(d.valueCents), inputmode: 'decimal', 'aria-label': 'Valor' });
  const owner = h('input', { name: 'owner', value: d.owner ?? '', 'aria-label': 'Responsável' });
  const close = h('input', { name: 'expectedClose', type: 'date', value: d.expectedClose ?? '', 'aria-label': 'Previsão' });
  const save = async () => {
    const cents = parseMoney(value.value);
    if (cents === null) return toast('Valor inválido.');
    try {
      await api(`/oportunidades/${d.id}`, { method: 'PATCH', body: { valueCents: cents, owner: owner.value, expectedClose: close.value || null } });
      toast('Oportunidade atualizada.');
      if (tab === 'funil') loadBoard();
    } catch (err) {
      toast(err.message);
    }
  };
  fill(
    $('#d-body'),
    h('div', { class: 'd-top' }, h('div', {}, h('h3', {}, d.title), h('p', { class: 'sub' }, h('button', { type: 'button', class: 'linkbtn', onclick: () => openContact(d.contactId) }, d.contactName), d.company ? ` · ${d.company}` : '')), h('span', { class: `stage stage--${d.stage}` }, stageLabel[d.stage])),
    d.stale ? h('p', { class: 'warn' }, `Parada há ${d.idleDays} dias sem nenhuma atividade. Que tal um contato?`) : null,
    d.lostReason ? h('p', { class: 'warn' }, `Perdida: ${d.lostReason}`) : null,
    h('div', { class: 'grid3' }, field('Valor (R$)', value), field('Responsável', owner), field('Previsão', close)),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn--sm btn--ghost', onclick: save }, 'Salvar')),
    h('section', { class: 'd-sec' }, h('h4', {}, 'Mover para'), h('div', { class: 'moves' }, config.stages.filter((s) => s.id !== d.stage).map((s) => h('button', { type: 'button', class: `btn btn--sm ${s.id === 'ganho' ? 'btn--win' : s.id === 'perdido' ? 'btn--lose' : 'btn--ghost'}`, onclick: async () => {
            await moveDeal(d, s.id);
            if (s.id !== 'perdido') openDeal(d.id);
          } }, s.label))), h('div', { id: 'lost' })),
    h('section', { class: 'd-sec' }, h('h4', {}, 'Etapas percorridas'), h('ol', { class: 'timeline' }, d.history.map((x) => h('li', {}, h('span', { class: 'tl__meta' }, dayOf(x.at)), h('span', {}, stageLabel[x.stage]))))),
    h('p', { class: 'sub' }, `Criada em ${dayOf(d.createdAt)} · ${d.daysInStage} dia(s) na etapa atual · probabilidade ${d.probability}% · ponderado ${formatMoney(d.weightedCents)}`),
    h('div', { class: 'danger' }, h('button', { type: 'button', class: 'linkbtn', onclick: async (e) => {
          const b = e.currentTarget;
          if (b.dataset.armed !== 'true') {
            b.dataset.armed = 'true';
            b.textContent = 'Confirmar exclusão da oportunidade';
            return;
          }
          await api(`/oportunidades/${d.id}`, { method: 'DELETE' });
          toast('Oportunidade excluída.');
          closeDrawer();
          load();
        } }, 'Excluir oportunidade')),
  );
}

async function lostForm(d, beforeId) {
  if ($('#drawer').hidden || !$('#lost') || $('#d-title').textContent !== d.title) await openDeal(d.id);
  const box = $('#lost');
  const form = h('form', { class: 'form act' }, field('Por que foi perdida?', h('select', { name: 'reason' }, config.lostReasons.map((r) => h('option', { value: r }, r)))), h('div', { class: 'actions' }, h('button', { class: 'btn btn--sm btn--lose' }, 'Marcar como perdida'), h('button', { type: 'button', class: 'btn btn--sm btn--ghost', onclick: () => fill(box) }, 'Cancelar')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await moveDeal(d, 'perdido', beforeId, form.elements.reason.value);
    openDeal(d.id);
  });
  fill(box, form);
  form.elements.reason.focus();
}

$('#new-deal').addEventListener('click', () => dealForm());
$('#new-contact').addEventListener('click', () => contactForm());
$('#keybar').addEventListener('submit', (e) => {
  e.preventDefault();
  key = $('#key').value;
  try {
    sessionStorage.setItem('crm:chave', key);
  } catch {
    /* só na memória */
  }
  $('#keybar').hidden = true;
  start();
});

async function refreshConfig() {
  config = await api('/config');
  const cur = $('#ctag').value;
  fill($('#ctag'), h('option', { value: '' }, 'Todas as etiquetas'), config.tags.map((t) => h('option', { value: t, selected: t === cur }, t)));
}
async function start() {
  try {
    await refreshConfig();
    await loaders()[tab]();
    await loadTaskCount();
    document.body.dataset.state = 'pronto';
  } catch (err) {
    document.body.dataset.state = 'erro';
    if (err.status !== 401) fill($('#board'), h('p', { class: 'error' }, `Servidor indisponível: ${err.message}. Rode npm run dev ou npm start.`));
  }
}
start();
