![Gerenciador de clientes (CRM simples)](.github/banner.png)

# Gerenciador de clientes (CRM simples)

[![Testes](https://github.com/CodeWhispering/crm-lite/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/crm-lite/actions/workflows/testes.yml)

Um CRM enxuto para pequenas empresas e freelancers. Ele junta os **contatos**, o **funil de vendas** em colunas com cards que se arrastam, o histórico de **ligações, e-mails e reuniões**, as **tarefas** do dia e um **relatório de conversão** que mostra de onde vêm os negócios e por que eles se perdem.

![Funil de vendas](screenshots/desktop.png)

## O que faz

- **Contatos**
  - Nome, empresa, cargo, e-mail e telefone (normalizados), origem e etiquetas.
  - **Duplicados são barrados**: mesmo e-mail (sem diferenciar maiúsculas) ou mesmo telefone. O aviso tem um link para o contato que já existe.
  - Busca sem acento por nome, empresa, e-mail, etiqueta ou parte do telefone.
  - **Importação de CSV** de planilhas em português:
    - aceita `;` ou `,`, aspas e BOM;
    - cabeçalhos como "Nome", "E-mail", "Telefone", "Origem" e "Etiquetas";
    - duplicados e linhas com erro são listados, sem derrubar a importação.
  - **Exportação de CSV** para o Excel, com proteção contra injeção de fórmulas.
- **Funil de vendas**: Prospecção → Qualificação → Proposta enviada → Negociação → Ganho / Perdido.
  - **Arraste os cards** entre etapas, ou dentro da mesma etapa para reordenar. Quem não usa mouse escolhe a etapa no card.
  - Cada etapa mostra o total e a **previsão ponderada**: valor × probabilidade da etapa (10%, 25%, 50%, 75%).
  - Perder exige **motivo**. Reabrir um negócio fechado volta para o funil.
  - O **histórico de etapas** fica salvo, com a data em que entrou em cada uma e há quantos dias está na etapa atual.
  - **Oportunidades paradas**: sem nenhuma atividade há 14 dias ou mais (configurável). Previsão de fechamento vencida também fica marcada.
- **Atividades e tarefas**
  - Registre o que aconteceu (ligação, e-mail, WhatsApp, reunião, visita, anotação) ou **agende** uma tarefa com data.
  - A aba Tarefas separa atrasadas, hoje, próximos 7 dias e mais adiante. Concluir uma tarefa a registra no histórico do contato.
- **Relatório** (30, 90, 180 ou 365 dias)
  - Em aberto (total e ponderado), ganho no período, **taxa de conversão**, ticket médio e **ciclo médio de venda**.
  - **Funil de conversão** por etapa.
  - **Motivos de perda** e oportunidades paradas.
  - **Resultado por origem do contato**: indicação, site, Instagram etc.
- **LGPD**: excluir um contato apaga junto as oportunidades e atividades dele.

| Contato com histórico | Relatório | Tarefas no celular |
|---|---|---|
| ![Contato](screenshots/contato.png) | ![Relatório](screenshots/relatorio.png) | ![Celular](screenshots/mobile.png) |

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Requer **Node.js 22.13 ou mais novo**. O banco é o SQLite embutido no Node, sem dependências de produção.

```bash
npm install
npm run build && npm start      # http://127.0.0.1:3034
# desenvolvimento: npm run dev  (API + Vite em http://localhost:5173)
```

| `.env` | Padrão | |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `3034` | fora do localhost exige `API_KEY` |
| `API_KEY` | — | 16+ caracteres, exigida em todas as rotas (contatos são dados pessoais) |
| `DIAS_SEM_CONTATO` | `14` | a partir de quantos dias sem atividade a oportunidade é marcada como "parada" |
| `FUSO` / `DATABASE_FILE` | `-03:00` / `data/crm.db` | |

### Demonstração

```bash
npm run build && npm run demo   # http://127.0.0.1:3034
```

Usa um banco em memória com 12 contatos e 14 oportunidades inventados, com e-mails no domínio reservado `exemplo.com` e telefones fictícios. Há negócios ganhos e perdidos nos últimos meses e tarefas atrasadas, de hoje e futuras.

## API

| Método | Rota | |
|---|---|---|
| GET/POST | `/api/contatos` | lista (`?q=&etiqueta=&origem=`) / cadastra (409 se duplicado) |
| GET/PATCH/DELETE | `/api/contatos/:id` | com oportunidades e histórico |
| POST | `/api/contatos/importar` | corpo `text/csv` |
| GET | `/api/contatos.csv` | exportação |
| GET | `/api/funil` | etapas com os cards (`?responsavel=`) |
| POST/GET/PATCH/DELETE | `/api/oportunidades[/:id]` | |
| POST | `/api/oportunidades/:id/mover` | `{ "stage": "proposta", "beforeId": 12, "lostReason": "Preço" }` |
| POST | `/api/atividades` · `/api/atividades/:id/concluir` | registrar, agendar, concluir |
| GET | `/api/tarefas` · `/api/relatorio?dias=90` | |

## Testes

```bash
npm test
```

São 23 testes:

- **contatos**: normalização, duplicados (inclusive na edição), validação, importação CSV com duplicados e erros, exportação;
- **funil**: movimento, reordenação sem duplicar o histórico, perda com motivo, reabertura, oportunidade parada e previsão vencida;
- **tarefas**: classificação por prazo e exclusão em cascata (LGPD);
- **relatório** com os dados de exemplo;
- **API**;
- **painel em jsdom** contra o servidor real, incluindo **arrastar e soltar** entre etapas, pedido de motivo ao arrastar para Perdido e duplicado com link para o existente.

## Estrutura

```
server/crm.js     regras: contatos, funil, atividades, tarefas, relatório, CSV
server/app.js     API        server/db.js   SQLite + migrações     server/csv.js   CSV
src/main.js       painel (Vite, sem framework)
scripts/exemplos.mjs  dados de exemplo     scripts/demo.mjs
```

## Licença

MIT
