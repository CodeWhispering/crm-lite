// Contatos, oportunidades e atividades de exemplo (pessoas e empresas inventadas, e-mails no
// domínio reservado exemplo.com e telefones fictícios), com datas no passado para o funil, as
// tarefas e o relatório terem o que mostrar.
export function seed(crm, clock) {
  const day = 86_400_000;
  const at = (daysAgo, hour = 10) => {
    const d = new Date(Date.now() - daysAgo * day);
    d.setUTCHours(hour + 3, 0, 0, 0);
    clock.now = d;
  };
  const isoDay = (daysFromNow) => new Date(Date.now() - 3 * 3_600_000 + daysFromNow * day).toISOString().slice(0, 10);
  const C = {};
  const contact = (key, daysAgo, data) => {
    at(daysAgo);
    C[key] = crm.createContact(data);
  };
  contact('padaria', 120, { name: 'Helena Costa', company: 'Padaria Estrela', role: 'Sócia', email: 'helena@padaria-estrela.exemplo.com', phone: '(19) 99812-0001', source: 'indicacao', tags: ['varejo', 'cliente'] });
  contact('clinica', 100, { name: 'Dr. André Souza', company: 'Clínica Vida Plena', role: 'Diretor', email: 'andre@vidaplena.exemplo.com', phone: '(19) 3411-0002', source: 'site', tags: ['saúde'] });
  contact('escola', 95, { name: 'Patrícia Lima', company: 'Escola Aprender', role: 'Coordenadora', email: 'patricia@aprender.exemplo.com', phone: '(19) 99812-0003', source: 'evento', tags: ['educação'] });
  contact('mercado', 90, { name: 'Jorge Almeida', company: 'Mercadinho Bom Preço', role: 'Proprietário', phone: '(19) 99812-0004', source: 'prospeccao', tags: ['varejo'] });
  contact('academia', 80, { name: 'Camila Ribeiro', company: 'Academia Movimento', role: 'Gerente', email: 'camila@movimento.exemplo.com', phone: '(19) 99812-0005', source: 'instagram', tags: ['fitness'] });
  contact('contab', 75, { name: 'Roberto Nunes', company: 'Escritório Contábil Exato', role: 'Contador', email: 'roberto@exato.exemplo.com', source: 'indicacao', tags: ['parceiro'] });
  contact('pet', 60, { name: 'Larissa Martins', company: 'Pet Shop Amigo Fiel', email: 'larissa@amigofiel.exemplo.com', phone: '(19) 99812-0007', source: 'whatsapp', tags: ['varejo'] });
  contact('oficina', 45, { name: 'Marcos Pereira', company: 'Auto Center Pereira', role: 'Dono', phone: '(19) 99812-0008', source: 'site' });
  contact('loja', 40, { name: 'Bianca Ferreira', company: 'Loja Bella Moda', role: 'Compradora', email: 'bianca@bellamoda.exemplo.com', phone: '(19) 99812-0009', source: 'instagram', tags: ['varejo', 'moda'] });
  contact('hotel', 30, { name: 'Eduardo Ramos', company: 'Pousada Recanto', role: 'Gerente', email: 'eduardo@recanto.exemplo.com', source: 'evento', tags: ['turismo'] });
  contact('arq', 20, { name: 'Sofia Mendes', company: 'Mendes Arquitetura', email: 'sofia@mendesarq.exemplo.com', phone: '(19) 99812-0011', source: 'indicacao' });
  contact('dent', 6, { name: 'Gustavo Teixeira', company: 'Sorriso Clínica Odontológica', phone: '(19) 99812-0012', source: 'site', tags: ['saúde'] });

  const deal = (key, daysAgo, data, moves = []) => {
    at(daysAgo);
    let d = crm.createDeal({ contactId: C[key].id, ...data });
    for (const m of moves) {
      at(m.daysAgo, 15);
      if (m.act) crm.addActivity({ contactId: C[key].id, dealId: d.id, type: m.act, summary: m.summary });
      if (m.stage) d = crm.moveDeal(d.id, { stage: m.stage, lostReason: m.reason });
    }
    return d;
  };
  // fechados (para o relatório)
  deal('padaria', 110, { title: 'Sistema de vendas e estoque', valueCents: 1200000, owner: 'Ana' }, [{ daysAgo: 105, act: 'reuniao', summary: 'Levantamento de requisitos.', stage: 'qualificacao' }, { daysAgo: 98, act: 'email', summary: 'Proposta enviada.', stage: 'proposta' }, { daysAgo: 90, act: 'ligacao', summary: 'Ajuste de prazo de pagamento.', stage: 'negociacao' }, { daysAgo: 86, stage: 'ganho' }]);
  deal('clinica', 95, { title: 'Agendamento online', valueCents: 850000, owner: 'Bruno' }, [{ daysAgo: 90, act: 'reuniao', summary: 'Demonstração.', stage: 'qualificacao' }, { daysAgo: 80, stage: 'proposta' }, { daysAgo: 60, act: 'email', summary: 'Aprovado pela diretoria.', stage: 'ganho' }]);
  deal('mercado', 85, { title: 'Aplicativo de pedidos', valueCents: 1800000, owner: 'Ana' }, [{ daysAgo: 80, act: 'visita', summary: 'Visita na loja.', stage: 'qualificacao' }, { daysAgo: 70, stage: 'proposta' }, { daysAgo: 55, act: 'ligacao', summary: 'Fechado com desconto de 5%.', stage: 'ganho' }]);
  deal('escola', 90, { title: 'Portal de matrículas', valueCents: 950000, owner: 'Bruno' }, [{ daysAgo: 85, stage: 'qualificacao' }, { daysAgo: 70, act: 'email', summary: 'Proposta enviada.', stage: 'proposta' }, { daysAgo: 50, act: 'ligacao', summary: 'Escolheram outra empresa.', stage: 'perdido', reason: 'Escolheu concorrente' }]);
  deal('academia', 75, { title: 'Controle de alunos', valueCents: 420000, owner: 'Ana' }, [{ daysAgo: 70, stage: 'qualificacao' }, { daysAgo: 40, act: 'ligacao', summary: 'Sem verba este ano.', stage: 'perdido', reason: 'Sem orçamento agora' }]);
  deal('pet', 55, { title: 'Loja virtual', valueCents: 680000, owner: 'Bruno' }, [{ daysAgo: 50, act: 'whatsapp', summary: 'Pediu proposta.', stage: 'proposta' }, { daysAgo: 25, act: 'whatsapp', summary: 'Achou caro.', stage: 'perdido', reason: 'Preço' }]);
  deal('contab', 70, { title: 'Integração com o sistema fiscal', valueCents: 560000, owner: 'Bruno' }, [{ daysAgo: 65, act: 'reuniao', summary: 'Reunião técnica.', stage: 'qualificacao' }, { daysAgo: 30, stage: 'proposta' }, { daysAgo: 12, act: 'ligacao', summary: 'Aceitou a proposta.', stage: 'ganho' }]);
  // em aberto
  deal('oficina', 40, { title: 'Sistema de ordens de serviço', valueCents: 750000, owner: 'Ana', expectedClose: isoDay(10) }, [{ daysAgo: 35, act: 'visita', summary: 'Conheceu a demonstração.', stage: 'qualificacao' }, { daysAgo: 20, act: 'email', summary: 'Proposta enviada com 2 opções.', stage: 'proposta' }, { daysAgo: 3, act: 'ligacao', summary: 'Quer parcelar em 6x.', stage: 'negociacao' }]);
  deal('loja', 35, { title: 'Catálogo online + WhatsApp', valueCents: 480000, owner: 'Bruno', expectedClose: isoDay(-3) }, [{ daysAgo: 30, act: 'whatsapp', summary: 'Pediu orçamento.', stage: 'qualificacao' }, { daysAgo: 21, act: 'email', summary: 'Proposta enviada.', stage: 'proposta' }]);
  deal('hotel', 28, { title: 'Reservas online', valueCents: 920000, owner: 'Ana', expectedClose: isoDay(25) }, [{ daysAgo: 24, act: 'reuniao', summary: 'Reunião por vídeo.', stage: 'qualificacao' }, { daysAgo: 8, act: 'email', summary: 'Enviou dúvidas sobre integração com Booking.' }]);
  deal('arq', 18, { title: 'Site institucional', valueCents: 320000, owner: 'Bruno' }, [{ daysAgo: 16, act: 'ligacao', summary: 'Primeiro contato.' }]);
  deal('dent', 5, { title: 'Agenda e prontuário', valueCents: 1100000, owner: 'Ana', expectedClose: isoDay(40) }, [{ daysAgo: 4, act: 'whatsapp', summary: 'Pediu demonstração.', stage: 'qualificacao' }]);
  deal('padaria', 15, { title: 'Módulo de delivery', valueCents: 390000, owner: 'Ana' }, [{ daysAgo: 10, act: 'reuniao', summary: 'Quer integrar com o iFood.', stage: 'proposta' }]);
  deal('clinica', 9, { title: 'Lembretes por WhatsApp', valueCents: 180000, owner: 'Bruno' });

  // tarefas
  clock.now = null;
  const task = (key, days, summary, type = 'tarefa') => crm.addActivity({ contactId: C[key].id, type, summary, dueDate: isoDay(days) });
  task('loja', -2, 'Ligar para saber se avaliou a proposta', 'ligacao');
  task('oficina', 0, 'Enviar proposta com parcelamento em 6x', 'email');
  task('dent', 0, 'Demonstração por vídeo às 15h', 'reuniao');
  task('hotel', 3, 'Responder dúvidas sobre a integração', 'email');
  task('arq', 9, 'Retomar contato (pediu para falar depois das férias)', 'ligacao');
}
