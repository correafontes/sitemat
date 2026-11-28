import { BUSCA_PADRAO, planejar, planejarDuplaModalidade } from './core/planejador.js';

self.addEventListener('message', (evento) => {
  const { id, params } = evento.data || {};
  if (!params || !Array.isArray(params.disciplinas)) {
    self.postMessage({ tipo: 'erro', id, mensagem: 'Parâmetros inválidos enviados ao planejador.' });
    return;
  }

  try {
    const disciplinas = params.disciplinas;
    const indice = new Map(disciplinas.map((d) => [d.id, d]));
    const tempoPadrao = params.caminho === 'comparar' ? 9000 : params.caminho ? 6000 : 5000;
    const normalizados = {
      ...params,
      disciplinas,
      indice,
      concluidas: new Set(params.concluidas || []),
      cursando: new Set(params.cursando || []),
      busca: { ...BUSCA_PADRAO, tempoMs: tempoPadrao, ...(params.busca || {}) }
    };

    const progresso = (info) => {
      self.postMessage({ tipo: 'progresso', id, info });
    };

    const resultado = params.caminho
      ? planejarDuplaModalidade(normalizados, progresso)
      : planejar(normalizados, progresso);

    self.postMessage({ tipo: 'resultado', id, resultado });
  } catch (err) {
    self.postMessage({ tipo: 'erro', id, mensagem: err?.message || 'Erro inesperado durante o planejamento.' });
  }
});
