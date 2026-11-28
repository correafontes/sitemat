import { el, limpar, normalizarBusca } from './dom.js';
import { iniciarAplicacao } from './app.js';
import { DIAS, NOMES_DIA, ABREV_DIA, horaValida, paraMinutos } from './core/tempo.js';
import { perfilDe, rotuloOferta } from './core/catalogo.js';
import { turmaPorId, descreverTurma } from './core/regras.js';
import { conjuntosDoHistorico, obrigatoriasDosSemestresAnteriores } from './core/progresso.js';
import { BUSCA_PADRAO, planejar } from './core/planejador.js';

const ui = {
  modalidadeInicializada: null,
  pontoPartida: 'historico', // 'historico' | 'semestre'
  semestreBase: 3,
  concluidasSemestre: new Set(),
  periodoInicial: '1',
  maxCreditos: null,
  estrategia: 'minimizarSemestres',
  permitirSemHorario: true,
  indisponibilidades: [],
  novoBloqDia: 'todos-uteis',
  novoBloqInicio: '18:00',
  novoBloqFim: '23:00',
  querLogo: [],
  adiar: [],
  buscaPref: '',
  buscaSemestreBase: '',
  calculando: false,
  statusCalculo: '',
  erroCalculo: '',
  resultado: null,
  concluidasUltimoCalculo: new Set(),
  workerAtual: null,
  jobSeq: 0
};

const FASES_TEXTO = {
  sugerida: 'Montando grade sugerida adaptada ao seu histórico...',
  gulosa: 'Calculando heurística inicial...',
  busca: 'Refinando rota mais curta (beam search)...',
  leve: 'Buscando alternativa com carga semestral mais leve...'
};

function inicializarSemestreBase(app, sem) {
  const obgs = obrigatoriasDosSemestresAnteriores(app.catalogo.disciplinas, app.modalidadeAtual(), sem);
  ui.concluidasSemestre = new Set(obgs.map((d) => d.id));
}

function obterConjuntoInicial(app) {
  const { indice } = app.catalogo;
  if (ui.pontoPartida === 'historico') {
    return conjuntosDoHistorico(app.estado.historico, indice);
  }
  return {
    concluidas: new Set([...ui.concluidasSemestre].filter((id) => indice.has(id))),
    cursando: new Set()
  };
}

function cancelarWorker() {
  if (ui.workerAtual) {
    ui.workerAtual.terminate();
    ui.workerAtual = null;
  }
}

function executarPlanejamento(app) {
  cancelarWorker();
  const modalidade = app.modalidadeAtual();
  const modalidadeInfo = app.infoModalidadeAtual();
  const { concluidas, cursando } = obterConjuntoInicial(app);
  const maxCreditos = Number.isInteger(Number(ui.maxCreditos)) && Number(ui.maxCreditos) >= 1
    ? Number(ui.maxCreditos)
    : app.limiteCreditosAtual();

  ui.jobSeq += 1;
  const jobId = ui.jobSeq;
  ui.calculando = true;
  ui.erroCalculo = '';
  ui.statusCalculo = 'Preparando cálculo das rotas...';
  ui.concluidasUltimoCalculo = new Set([...concluidas, ...cursando]);
  renderizarPagina(app);

  const paramsWorker = {
    disciplinas: app.catalogo.disciplinas,
    modalidade,
    modalidadeInfo,
    concluidas: [...concluidas],
    cursando: [...cursando],
    periodoInicial: ui.periodoInicial,
    maxCreditos,
    indisponibilidades: ui.indisponibilidades.map((x) => ({ ...x })),
    querLogo: [...ui.querLogo],
    adiar: [...ui.adiar],
    permitirSemHorario: ui.permitirSemHorario,
    estrategia: ui.estrategia,
    maxSemestres: app.curso.prazoMaximoSemestres || 12,
    busca: { ...BUSCA_PADRAO, tempoMs: 5000 }
  };

  try {
    const worker = new Worker('./js/planejador.worker.js', { type: 'module' });
    ui.workerAtual = worker;

    worker.addEventListener('message', (ev) => {
      if (ev.data?.id !== jobId) return;
      const { tipo, info, resultado, mensagem } = ev.data;
      if (tipo === 'progresso') {
        ui.statusCalculo = FASES_TEXTO[info?.fase] || 'Calculando...';
        renderizarPagina(app);
      } else if (tipo === 'resultado') {
        cancelarWorker();
        ui.calculando = false;
        ui.statusCalculo = '';
        ui.resultado = resultado;
        renderizarPagina(app);
      } else if (tipo === 'erro') {
        cancelarWorker();
        ui.calculando = false;
        ui.statusCalculo = '';
        ui.erroCalculo = mensagem || 'Erro ao calcular rotas.';
        renderizarPagina(app);
      }
    });

    worker.addEventListener('error', () => {
      if (jobId !== ui.jobSeq) return;
      cancelarWorker();
      executarFallbackLocal(app, paramsWorker);
    });

    worker.postMessage({ id: jobId, params: paramsWorker });
  } catch {
    executarFallbackLocal(app, paramsWorker);
  }
}

function executarFallbackLocal(app, paramsWorker) {
  ui.statusCalculo = 'Calculando na aba atual (fallback sem Web Worker)...';
  renderizarPagina(app);
  setTimeout(() => {
    try {
      const { indice } = app.catalogo;
      const resultado = planejar({
        ...paramsWorker,
        indice,
        concluidas: new Set(paramsWorker.concluidas),
        cursando: new Set(paramsWorker.cursando)
      });
      ui.calculando = false;
      ui.statusCalculo = '';
      ui.resultado = resultado;
    } catch (err) {
      ui.calculando = false;
      ui.statusCalculo = '';
      ui.erroCalculo = err?.message || 'Erro ao calcular rotas.';
    }
    renderizarPagina(app);
  }, 20);
}

function adicionarBloqueioHorario(diaOpcao, inicio, fim, app) {
  if (!horaValida(inicio) || !horaValida(fim) || paraMinutos(inicio) >= paraMinutos(fim)) {
    app.notificar('Informe horários válidos (HH:MM com início anterior ao fim).', 'aviso');
    return;
  }
  const diasAlvo = diaOpcao === 'todos-uteis'
    ? ['seg', 'ter', 'qua', 'qui', 'sex']
    : [diaOpcao];
  for (const dia of diasAlvo) {
    const jaExiste = ui.indisponibilidades.some(
      (b) => b.dia === dia && b.inicio === inicio && b.fim === fim
    );
    if (!jaExiste) {
      ui.indisponibilidades.push({ dia, inicio, fim });
    }
  }
  renderizarPagina(app);
}

function rotuloStatusRota(status) {
  if (status === 'otima') return { classe: 'badge-sucesso', texto: 'Ótima' };
  if (status === 'melhor-encontrada') return { classe: 'badge-info', texto: 'Melhor encontrada' };
  if (status === 'plano') return { classe: 'badge-info', texto: 'Plano sugerido' };
  return { classe: '', texto: 'Alternativa' };
}

function abrirSemestreNoMontador(app, rota, semestreItem) {
  const historicoRealConcluidas = new Set(
    Object.entries(app.estado.historico || {})
      .filter(([, sit]) => sit === 'concluida')
      .map(([id]) => id)
  );

  const suposicoesSet = new Set();
  for (const id of ui.concluidasUltimoCalculo) {
    if (!historicoRealConcluidas.has(id)) {
      suposicoesSet.add(id);
    }
  }
  for (const semAnt of rota.semestres) {
    if (semAnt.indice >= semestreItem.indice) continue;
    for (const item of semAnt.disciplinas) {
      if (!historicoRealConcluidas.has(item.id)) {
        suposicoesSet.add(item.id);
      }
    }
  }

  app.estado.rascunho = {
    periodo: semestreItem.periodo === '2' ? '2' : '1',
    selecao: semestreItem.disciplinas.map((item) => ({
      id: item.id,
      turmaId: item.turmaId ?? null
    })),
    suposicoes: [...suposicoesSet],
    origem: 'planejador'
  };
  app.salvar({ renderizar: false });
  window.location.href = './index.html';
}

function renderizarPagina(app) {
  const root = document.getElementById('conteudo');
  limpar(root);

  const { disciplinas, indice } = app.catalogo;
  const modalidade = app.modalidadeAtual();

  if (ui.maxCreditos == null) {
    ui.maxCreditos = app.limiteCreditosAtual();
  }
  if (ui.modalidadeInicializada !== modalidade) {
    ui.modalidadeInicializada = modalidade;
    inicializarSemestreBase(app, ui.semestreBase);
  }

  const { concluidas: concluidasAtuais, cursando: cursandoAtuais } = obterConjuntoInicial(app);

  const cab = el('div', { class: 'cabecalho-pagina' },
    el('div', null,
      el('h1', null, 'Planejador de planos e rotas até a formatura'),
      el('p', { class: 'texto-suave' }, 'Escolha um plano pronto ou configure suas restrições para comparar até 3 rotas válidas.')
    )
  );

  const avisosTopo = el('div', { class: 'pilha', style: 'gap: 0.5rem; margin-bottom: 1rem;' },
    el('div', { class: 'aviso-caixa aviso-info' },
      el('div', { class: 'aviso-conteudo' },
        el('strong', null, 'Horários futuros não são conhecidos: '),
        el('span', null, 'as rotas assumem que as turmas e períodos de oferta da minuta atual se repetem nos próximos semestres.')
      )
    ),
    cursandoAtuais.size > 0
      ? el('div', { class: 'aviso-caixa aviso-aviso' },
          el('div', { class: 'aviso-conteudo' },
            el('strong', null, 'Suposição de aprovação: '),
            el('span', null, `você tem ${cursandoAtuais.size} disciplina(s) marcada(s) como "cursando" (${[...cursandoAtuais].join(', ')}). As rotas abaixo supõem aprovação nelas para os próximos semestres.`)
          )
        )
      : null
  );

  // Planos prontos de data/planos.json
  const painelPlanos = el('section', { class: 'painel pilha', 'aria-label': 'Planos prontos do curso' },
    el('h2', null, 'Planos prontos'),
    el('p', { class: 'texto-suave', style: 'margin: 0;' }, 'Carrega a configuração recomendada e adapta automaticamente às matérias que você já concluiu.'),
    el('div', { class: 'form-grade' },
      (app.planos || []).map((plano) =>
        el('div', { class: 'subbloco pilha', style: 'justify-content: space-between;' },
          el('div', null,
            el('strong', null, plano.nome),
            el('p', { class: 'texto-suave', style: 'margin: 0.35rem 0 0;' }, plano.descricao)
          ),
          el('button', {
            type: 'button',
            class: 'btn btn-secundario',
            disabled: ui.calculando,
            onClick: () => {
              ui.estrategia = plano.estrategia === 'sugerida' ? 'sugerida' : 'minimizarSemestres';
              const opCap = plano.opcoes?.maxCreditos;
              ui.maxCreditos = opCap === 'limite' || opCap == null
                ? app.limiteCreditosAtual()
                : Number(opCap);
              executarPlanejamento(app);
            }
          }, `Carregar "${plano.nome}"`)
        )
      )
    )
  );

  // Ponto de partida
  const boxSemestreBase = el('div', { class: 'subbloco pilha' });
  if (ui.pontoPartida === 'semestre') {
    const termoSem = normalizarBusca(ui.buscaSemestreBase);
    const todasMod = [...disciplinas]
      .filter((d) => perfilDe(d, modalidade) != null)
      .sort((a, b) => {
        const sa = perfilDe(a, modalidade)?.semestreSugerido ?? 99;
        const sb = perfilDe(b, modalidade)?.semestreSugerido ?? 99;
        return sa - sb || a.id.localeCompare(b.id);
      })
      .filter((d) => !termoSem || `${normalizarBusca(d.id)} ${normalizarBusca(d.nome)}`.includes(termoSem));

    boxSemestreBase.append(
      el('div', { class: 'barra-campos' },
        el('div', { class: 'campo-bloco' },
          el('label', { for: 'plan-semestre-base' }, 'Em qual semestre você vai entrar?'),
          el('select', {
            id: 'plan-semestre-base',
            class: 'controle-select',
            onChange: (e) => {
              ui.semestreBase = Number(e.target.value);
              inicializarSemestreBase(app, ui.semestreBase);
              renderizarPagina(app);
            }
          }, [2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
            el('option', { value: String(n), selected: ui.semestreBase === n }, `${n}º semestre em diante`)
          ))
        ),
        el('div', { class: 'campo-bloco', style: 'flex: 1 1 220px;' },
          el('label', { for: 'busca-semestre-base' }, 'Corrigir lista de matérias já concluídas'),
          el('input', {
            id: 'busca-semestre-base',
            type: 'search',
            class: 'controle-input',
            placeholder: 'Filtrar código ou nome...',
            value: ui.buscaSemestreBase,
            onInput: (e) => {
              ui.buscaSemestreBase = e.target.value;
              renderizarPagina(app);
            }
          })
        )
      ),
      el('p', { class: 'texto-suave', style: 'margin: 0;' }, `${ui.concluidasSemestre.size} matéria(s) marcada(s) como concluídas antes deste ponto. Marque ou desmarque para corrigir (dependências em aberto).`),
      el('div', { class: 'checks-lista', style: 'max-height: 220px; overflow-y: auto; background: #fff; padding: 0.5rem; border: 1px solid var(--border); border-radius: 6px;' },
        todasMod.map((d) => {
          const p = perfilDe(d, modalidade);
          const marc = ui.concluidasSemestre.has(d.id);
          return el('label', { class: 'check-rotulo' },
            el('input', {
              type: 'checkbox',
              checked: marc,
              onChange: (e) => {
                if (e.target.checked) ui.concluidasSemestre.add(d.id);
                else ui.concluidasSemestre.delete(d.id);
                renderizarPagina(app);
              }
            }),
            el('span', null, `${d.id} — ${d.nome} (${p?.semestreSugerido ? `${p.semestreSugerido}º sem.` : 'Optativa'})`)
          );
        })
      )
    );
  }

  // Preferências (querLogo / adiar)
  const listaPrefBox = el('div', { class: 'subbloco', style: 'max-height: 210px; overflow-y: auto;' });
  function renderPreferencias() {
    limpar(listaPrefBox);
    const termo = normalizarBusca(ui.buscaPref);
    const candidatas = disciplinas
      .filter((d) => perfilDe(d, modalidade) != null && !concluidasAtuais.has(d.id) && !cursandoAtuais.has(d.id))
      .filter((d) => !termo || `${normalizarBusca(d.id)} ${normalizarBusca(d.nome)}`.includes(termo));

    if (!candidatas.length) {
      listaPrefBox.appendChild(el('p', { class: 'texto-suave' }, 'Nenhuma matéria pendente com essa busca.'));
      return;
    }

    listaPrefBox.appendChild(
      el('table', { class: 'tabela' },
        el('thead', null,
          el('tr', null,
            el('th', null, 'Matéria'),
            el('th', null, 'Quero logo'),
            el('th', null, 'Adiar')
          )
        ),
        el('tbody', null,
          candidatas.slice(0, 50).map((d) =>
            el('tr', null,
              el('td', null, `${d.id} — ${d.nome}`),
              el('td', null,
                el('input', {
                  type: 'checkbox',
                  'aria-label': `Cursar logo ${d.id}`,
                  checked: ui.querLogo.includes(d.id),
                  onChange: (e) => {
                    if (e.target.checked) {
                      if (!ui.querLogo.includes(d.id)) ui.querLogo.push(d.id);
                      ui.adiar = ui.adiar.filter((x) => x !== d.id);
                    } else {
                      ui.querLogo = ui.querLogo.filter((x) => x !== d.id);
                    }
                    renderPreferencias();
                  }
                })
              ),
              el('td', null,
                el('input', {
                  type: 'checkbox',
                  'aria-label': `Adiar ${d.id}`,
                  checked: ui.adiar.includes(d.id),
                  onChange: (e) => {
                    if (e.target.checked) {
                      if (!ui.adiar.includes(d.id)) ui.adiar.push(d.id);
                      ui.querLogo = ui.querLogo.filter((x) => x !== d.id);
                    } else {
                      ui.adiar = ui.adiar.filter((x) => x !== d.id);
                    }
                    renderPreferencias();
                  }
                })
              )
            )
          )
        )
      )
    );
  }
  renderPreferencias();

  // Configuração principal
  const painelConfig = el('section', { class: 'painel pilha', 'aria-label': 'Configuração do cálculo' },
    el('h2', null, 'Configurar simulação'),
    el('div', { class: 'checks-lista' },
      el('label', { class: 'check-rotulo' },
        el('input', {
          type: 'radio',
          name: 'ponto-partida',
          checked: ui.pontoPartida === 'historico',
          onChange: () => { ui.pontoPartida = 'historico'; renderizarPagina(app); }
        }),
        el('span', null, `Usar meu histórico salvo (${concluidasAtuais.size} concluída(s) / ${cursandoAtuais.size} cursando)`)
      ),
      el('label', { class: 'check-rotulo' },
        el('input', {
          type: 'radio',
          name: 'ponto-partida',
          checked: ui.pontoPartida === 'semestre',
          onChange: () => { ui.pontoPartida = 'semestre'; renderizarPagina(app); }
        }),
        el('span', null, 'Informar semestre de partida (marca automaticamente obrigatórias anteriores)')
      )
    ),
    ui.pontoPartida === 'semestre' ? boxSemestreBase : null,
    el('div', { class: 'form-grade' },
      el('div', { class: 'campo-bloco' },
        el('label', { for: 'plan-periodo' }, 'Período do próximo semestre'),
        el('select', {
          id: 'plan-periodo',
          class: 'controle-select',
          onChange: (e) => { ui.periodoInicial = e.target.value === '2' ? '2' : '1'; }
        },
        el('option', { value: '1', selected: ui.periodoInicial === '1' }, '1º semestre do ano'),
        el('option', { value: '2', selected: ui.periodoInicial === '2' }, '2º semestre do ano')
        )
      ),
      el('div', { class: 'campo-bloco' },
        el('label', { for: 'plan-max-cred' }, 'Máximo de créditos por semestre'),
        el('input', {
          id: 'plan-max-cred',
          type: 'number',
          min: 1,
          max: 60,
          step: 1,
          class: 'controle-input',
          value: ui.maxCreditos,
          onChange: (e) => { ui.maxCreditos = Number(e.target.value) || app.limiteCreditosAtual(); }
        })
      ),
      el('div', { class: 'campo-bloco' },
        el('label', { for: 'plan-estrategia' }, 'Objetivo principal'),
        el('select', {
          id: 'plan-estrategia',
          class: 'controle-select',
          onChange: (e) => { ui.estrategia = e.target.value; }
        },
        el('option', { value: 'minimizarSemestres', selected: ui.estrategia === 'minimizarSemestres' }, 'Menor número de semestres (comparar até 3 rotas)'),
        el('option', { value: 'sugerida', selected: ui.estrategia === 'sugerida' }, 'Seguir ordem sugerida do curso')
        )
      )
    ),
    el('label', { class: 'check-rotulo' },
      el('input', {
        type: 'checkbox',
        checked: ui.permitirSemHorario,
        onChange: (e) => { ui.permitirSemHorario = e.target.checked; }
      }),
      el('span', null, 'Considerar matérias obrigatórias e optativas sem horário publicado na minuta 2027 (SC-CDI2, SC-EDFIN e rol de optativas)')
    ),
    // Indisponibilidades
    el('div', { class: 'subbloco pilha', style: 'gap: 0.5rem;' },
      el('strong', null, 'Dias e horários indisponíveis'),
      el('div', { class: 'acoes-backup' },
        el('button', {
          type: 'button',
          class: 'btn btn-pequeno',
          onClick: () => adicionarBloqueioHorario('todos-uteis', '08:00', '12:00', app)
        }, 'Bloquear Manhãs (Seg–Sex 08–12h)'),
        el('button', {
          type: 'button',
          class: 'btn btn-pequeno',
          onClick: () => adicionarBloqueioHorario('todos-uteis', '14:00', '18:00', app)
        }, 'Bloquear Tardes (Seg–Sex 14–18h)'),
        el('button', {
          type: 'button',
          class: 'btn btn-pequeno',
          onClick: () => adicionarBloqueioHorario('todos-uteis', '18:00', '23:00', app)
        }, 'Bloquear Noites (Seg–Sex 18–23h)')
      ),
      el('div', { class: 'horario-linha' },
        el('select', {
          class: 'controle-select',
          'aria-label': 'Dia indisponível',
          onChange: (e) => { ui.novoBloqDia = e.target.value; }
        },
        el('option', { value: 'todos-uteis', selected: ui.novoBloqDia === 'todos-uteis' }, 'Seg a Sex'),
        DIAS.map((d) => el('option', { value: d, selected: ui.novoBloqDia === d }, NOMES_DIA[d]))
        ),
        el('input', {
          type: 'time',
          class: 'controle-input',
          'aria-label': 'Início da indisponibilidade',
          value: ui.novoBloqInicio,
          onChange: (e) => { ui.novoBloqInicio = e.target.value; }
        }),
        el('span', { class: 'texto-suave' }, 'até'),
        el('input', {
          type: 'time',
          class: 'controle-input',
          'aria-label': 'Fim da indisponibilidade',
          value: ui.novoBloqFim,
          onChange: (e) => { ui.novoBloqFim = e.target.value; }
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-secundario btn-pequeno',
          onClick: () => adicionarBloqueioHorario(ui.novoBloqDia, ui.novoBloqInicio, ui.novoBloqFim, app)
        }, '+ Bloquear horário')
      ),
      ui.indisponibilidades.length > 0
        ? el('div', { class: 'chips-lista' },
            ui.indisponibilidades.map((b, idx) =>
              el('span', { class: 'chip' },
                el('span', null, `${ABREV_DIA[b.dia]} ${b.inicio}–${b.fim}`),
                el('button', {
                  type: 'button',
                  class: 'btn btn-pequeno',
                  style: 'min-height: 26px; padding: 0 0.4rem;',
                  'aria-label': `Remover bloqueio ${ABREV_DIA[b.dia]} ${b.inicio}-${b.fim}`,
                  onClick: () => {
                    ui.indisponibilidades.splice(idx, 1);
                    renderizarPagina(app);
                  }
                }, '✕')
              )
            )
          )
        : el('p', { class: 'texto-suave', style: 'margin: 0;' }, 'Nenhum horário bloqueado.')
    ),
    // Preferências
    el('div', { class: 'pilha', style: 'gap: 0.45rem;' },
      el('strong', null, `Preferências — Quero logo: ${ui.querLogo.join(', ') || 'nenhuma'} • Adiar: ${ui.adiar.join(', ') || 'nenhuma'}`),
      el('input', {
        type: 'search',
        class: 'controle-input',
        placeholder: 'Filtrar matérias pendentes para marcar preferências...',
        value: ui.buscaPref,
        'aria-label': 'Filtrar matérias para preferências do planejador',
        onInput: (e) => {
          ui.buscaPref = e.target.value;
          renderPreferencias();
        }
      }),
      listaPrefBox
    ),
    el('div', { class: 'acoes-backup' },
      el('button', {
        type: 'button',
        class: 'btn btn-primario',
        disabled: ui.calculando,
        onClick: () => executarPlanejamento(app)
      }, ui.calculando ? 'Calculando...' : 'Calcular rotas'),
      ui.calculando
        ? el('button', {
            type: 'button',
            class: 'btn btn-perigo',
            onClick: () => {
              ui.jobSeq += 1;
              cancelarWorker();
              ui.calculando = false;
              ui.statusCalculo = 'Cálculo cancelado pelo usuário.';
              renderizarPagina(app);
            }
          }, 'Cancelar cálculo')
        : null
    ),
    ui.statusCalculo
      ? el('div', { class: 'aviso-caixa aviso-info', role: 'status', 'aria-live': 'polite' },
          el('div', { class: 'aviso-conteudo' }, ui.statusCalculo)
        )
      : null,
    ui.erroCalculo
      ? el('div', { class: 'aviso-caixa aviso-erro', role: 'alert' },
          el('div', { class: 'aviso-conteudo' }, ui.erroCalculo)
        )
      : null
  );

  // Resultados
  const areaResultados = el('section', { class: 'pilha', 'aria-live': 'polite', 'aria-label': 'Rotas calculadas' });
  const res = ui.resultado;
  if (res) {
    if (res.semAcao) {
      areaResultados.appendChild(
        el('div', { class: 'painel aviso-sucesso' },
          el('h2', null, 'Curso integralizado nas disciplinas!'),
          el('p', null, 'Não há disciplinas obrigatórias nem créditos mínimos de optativas pendentes para planejar nesta modalidade.')
        )
      );
    } else if (res.bloqueios?.length > 0 && res.rotas.length === 0) {
      areaResultados.appendChild(
        el('div', { class: 'painel' },
          el('h2', null, 'Não existe rota possível com as restrições escolhidas'),
          el('ul', { class: 'lista-avisos' },
            res.bloqueios.map((b) =>
              el('li', { class: 'aviso-item aviso-erro' },
                el('span', null, `⚠ ${b.mensagem}${b.afetadas?.length ? ` (Afeta: ${b.afetadas.join(', ')})` : ''}`)
              )
            )
          )
        )
      );
    } else if (res.rotas.length > 0) {
      const det = res.limiteInferiorDetalhes;
      areaResultados.appendChild(
        el('div', { class: 'painel pilha' },
          el('h2', null, `Comparação das rotas encontradas (${res.rotas.length})`),
          det
            ? el('p', { class: 'texto-suave', style: 'margin: 0;' },
                `Limite inferior teórico: ${det.total} semestre(s) (cadeia de pré-requisitos e oferta: ${det.porCadeia}; créditos restantes ÷ máximo: ${det.porCreditos}).`
              )
            : null,
          el('div', { class: 'tabela-wrapper' },
            el('table', { class: 'tabela' },
              el('thead', null,
                el('tr', null,
                  el('th', null, 'Rota'),
                  el('th', null, 'Classificação'),
                  el('th', null, 'Semestres'),
                  el('th', null, 'Créditos por semestre'),
                  el('th', null, 'Pico')
                )
              ),
              el('tbody', null,
                res.rotas.map((r) => {
                  const selo = rotuloStatusRota(r.status);
                  return el('tr', null,
                    el('td', null, el('strong', null, r.rotulo)),
                    el('td', null, el('span', { class: `badge ${selo.classe}` }, selo.texto)),
                    el('td', null, `${r.nSemestres}`),
                    el('td', null, r.creditosPorSemestre.join(' • ')),
                    el('td', null, `${r.pico} cr`)
                  );
                })
              )
            )
          )
        )
      );

      for (const rota of res.rotas) {
        const selo = rotuloStatusRota(rota.status);
        const cardRota = el('article', { class: `rota-card pilha${rota.status === 'otima' || rota.status === 'melhor-encontrada' ? ' recomendada' : ''}` },
          el('div', { class: 'card-topo' },
            el('div', null,
              el('h3', { style: 'margin: 0;' }, `${rota.rotulo} — ${rota.nSemestres} semestre(s)`),
              el('div', { class: 'card-detalhes' },
                `Carga por semestre: ${rota.creditosPorSemestre.join(' + ')} créditos (pico: ${rota.pico} cr)`
              )
            ),
            el('span', { class: `badge ${selo.classe}` }, selo.texto)
          ),
          rota.observacoes?.length
            ? el('ul', { class: 'lista-avisos' },
                rota.observacoes.map((obs) => el('li', { class: 'aviso-item aviso-info' }, obs))
              )
            : null,
          el('div', { class: 'semestres-grid' },
            rota.semestres.map((sem) =>
              el('div', { class: 'semestre-box pilha', style: 'gap: 0.45rem; justify-content: space-between;' },
                el('div', null,
                  el('h4', null, `Etapa ${sem.indice} (${sem.periodo}º sem. do ano) — ${sem.creditos} cr (${sem.cargaHoraria}h)`),
                  el('ul', { style: 'margin: 0.35rem 0 0 1.1rem; padding: 0; font-size: 0.84rem;' },
                    sem.disciplinas.map((item) => {
                      const d = indice.get(item.id);
                      const turma = d && item.turmaId ? turmaPorId(d, item.turmaId) : null;
                      return el('li', null,
                        el('strong', null, item.id),
                        ` — ${d?.nome || item.id} `,
                        el('span', { class: 'texto-suave' },
                          `(${d?.creditos || 0} cr; ${turma ? `T.${turma.id} ${descreverTurma(turma)}` : (d?.turmas?.length ? `T.${item.turmaId}` : rotuloOferta(d || { oferta: sem.periodo }) + ', sem horário 2027')})`
                        )
                      );
                    })
                  )
                ),
                el('button', {
                  type: 'button',
                  class: 'btn btn-secundario btn-pequeno',
                  onClick: () => abrirSemestreNoMontador(app, rota, sem)
                }, 'Abrir no montador')
              )
            )
          )
        );
        areaResultados.appendChild(cardRota);
      }
    }
  }

  root.append(
    cab,
    avisosTopo,
    el('div', { class: 'pilha' }, painelPlanos, painelConfig, areaResultados)
  );
}

iniciarAplicacao({
  paginaAtiva: 'planejador',
  aoAtualizar: renderizarPagina
});
