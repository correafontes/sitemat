import { BUSCA_PADRAO, planejar } from './core/planejador.js';

self.addEventListener('message', (evento) => {
  const { id, params } = evento.data || {};
  if (!params || !Array.isArray(params.disciplinas)) {
    self.postMessage({ tipo: 'erro', id, mensagem: 'Parâmetros inválidos enviados ao planejador.' });
    return;
  }

  try {
    const disciplinas = params.disciplinas;
    const indice = new Map(disciplinas.map((d) => [d.id, d]));
    const normalizados = {
      ...params,
      disciplinas,
      indice,
      concluidas: new Set(params.concluidas || []),
      cursando: new Set(params.cursando || []),
      busca: { ...BUSCA_PADRAO, tempoMs: 5000, ...(params.busca || {}) }
    };

    const resultado = planejar(normalizados, (info) => {
      self.postMessage({ tipo: 'progresso', id, info });
    });
    self.postMessage({ tipo: 'resultado', id, resultado });
  } catch (err) {
    self.postMessage({ tipo: 'erro', id, mensagem: err?.message || 'Erro inesperado durante o planejamento.' });
  }
});
