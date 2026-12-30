// Sobe a API real (SQLite em memória) com os dados de exemplo para os testes de interface.
process.emitWarning = () => {};
const { createCrm } = await import('../../server/crm.js');
const { createCrmServer } = await import('../../server/app.js');
const { seed } = await import('../../scripts/exemplos.mjs');

const clock = { now: null };
const crm = createCrm(':memory:', { now: () => clock.now ?? new Date() });
seed(crm, clock);
const server = createCrmServer({ crm, apiKey: process.env.TEST_API_KEY ?? '', rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
