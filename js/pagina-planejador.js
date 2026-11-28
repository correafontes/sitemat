import { el, limpar, normalizarBusca } from './dom.js';
import { iniciarAplicacao } from './app.js';
import { DIAS, NOMES_DIA, ABREV_DIA, horaValida, paraMinutos } from './core/tempo.js';
import { MODALIDADE_AMBAS, perfilDe, rotuloOferta } from './core/catalogo.js';
import { turmaPorId, descreverTurma } from './core/regras.js';
import { conjuntosDoHistorico, obrigatoriasDosSemestresAnteriores } from './core/progresso.js';
import { BUSCA_PADRAO, planejar, planejarDuplaModalidade } from './core/planejador.js';

const OBJETIVOS = [
  { id: 'licenciatura', titulo: 'Só Licenciatura', desc: 'Menor tempo ou ordem sugerida para concluir a Licenciatura.' },
  { id: 'bacharelado', titulo: 'Só Bacharelado', desc: 'Sem estágios; exige matérias puras e aplicadas do Bacharelado.' },
  { id: 'lic-bach', titulo: 'Lic → Bach', desc: 'Conclui Licenciatura primeiro e depois complementa o Bacharelado.' },
  { id: 'bach-lic', titulo: 'Bach → Lic', desc: 'Conclui Bacharelado primeiro e depois complementa a Licenciatura.' },
  { id: 'misto', titulo: 'Misto (Lic + Bach)', desc: 'Cursa disciplinas das duas habilitações juntas desde o início.' },
  { id: 'comparar', titulo: 'Comparar os 3 caminhos', desc: 'Compara Lic → Bach, Bach → Lic e Misto lado a lado.' }
];

function objetivoPadraoParaModalidade(mod) {
  if (mod === 'bacharelado') return 'bacharelado';
  if (mod === MODALIDADE_AMBAS) return 'comparar';
  return 'licenciatura';
}

function eObjetivoDuplo(objetivo) {
  return ['lic-bach', 'bach-lic', 'misto', 'comparar'].includes(objetivo);
}

function modalidadePerfilSemestre(objetivo) {
  if (objetivo === 'bacharelado' || objetivo === 'bach-lic') return 'bacharelado';
  if (objetivo === 'misto' || objetivo === 'comparar') return MODALIDADE_AMBAS;
  return 'licenciatura';
}

const ui = {
  modalidadeSincronizada: null,
  objetivo: 'licenciatura',
  pontoPartida: 'historico',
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
  objetivoUltimoCalculo: null,
  concluidasUltimoCalculo: new Set(),
  workerAtual: null,
  jobSeq: 0
};

const FASES_TEXTO = {
  sugerida: 'Montando grade sugerida adaptada ao seu histórico...',
  gulosa: 'Calculando heurística inicial...',
  busca: 'Refinando rota mais curta (beam search)...',
  leve: 'Buscando alternativa com carga semestral mais leve...',
  'lic-bach': 'Calculando caminho Licenciatura → Bacharelado...',
  'bach-lic': 'Calculando caminho Bacharelado → Licenciatura...',
  misto: 'Calculando caminho Misto (duas modalidades juntas)...'
};

function inicializarSemestreBase(app, sem) {
  const modSem = modalidadePerfilSemestre(ui.objetivo);
  const obgs = obrigatoriasDosSemestresAnteriores(app.catalogo.disciplinas, modSem, sem);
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
  const { concluidas, cursando } = obterConjuntoInicial(app);
  const maxCreditos = Number.isInteger(Number(ui.maxCreditos)) && Number(ui.maxCreditos) >= 1
    ? Number(ui.maxCreditos)
    : app.limiteCreditosAtual();

  const objetivo = ui.objetivo;
  const duplo = eObjetivoDuplo(objetivo);
  const prazoReg = app.curso.prazoMaximoSemestres || 12;
  const prazoDuplo = app.curso.duplaModalidade?.prazoPlanejamentoDuplo || 16;
  const modPorId = app.infoModalidadesPorId();

  ui.jobSeq += 1;
  const jobId = ui.jobSeq;
  ui.calculando = true;
  ui.erroCalculo = '';
  ui.statusCalculo = duplo ? 'Calculando caminhos de dupla modalidade...' : 'Preparando cálculo das rotas...';
  ui.objetivoUltimoCalculo = objetivo;
  ui.concluidasUltimoCalculo = new Set([...concluidas, ...cursando]);
  renderizarPagina(app);

  const tempoPadrao = objetivo === 'comparar' ? 9000 : duplo ? 6000 : 5000;
  const paramsWorker = duplo
    ? {
        disciplinas: app.catalogo.disciplinas,
        modalidadeInfos: modPorId,
        caminho: objetivo,
        concluidas: [...concluidas],
        cursando: [...cursando],
        periodoInicial: ui.periodoInicial,
        maxCreditos,
        indisponibilidades: ui.indisponibilidades.map((x) => ({ ...x })),
        querLogo: [...ui.querLogo],
        adiar: [...ui.adiar],
        permitirSemHorario: ui.permitirSemHorario,
        estrategia: ui.estrategia,
        maxSemestres: prazoDuplo,
        prazoRegulamentar: prazoReg,
        busca: { ...BUSCA_PADRAO, tempoMs: tempoPadrao }
      }
    : {
        disciplinas: app.catalogo.disciplinas,
        modalidade: objetivo,
        modalidadeInfo: modPorId[objetivo],
        concluidas: [...concluidas],
        cursando: [...cursando],
        periodoInicial: ui.periodoInicial,
        maxCreditos,
        indisponibilidades: ui.indisponibilidades.map((x) => ({ ...x })),
        querLogo: [...ui.querLogo],
        adiar: [...ui.adiar],
        permitirSemHorario: ui.permitirSemHorario,
        estrategia: ui.estrategia,
        maxSemestres: prazoReg,
        busca: { ...BUSCA_PADRAO, tempoMs: tempoPadrao }
      };

  try {
    const worker = new Worker('./js/planejador.worker.js', { type: 'module' });
    ui.workerAtual = worker;

    worker.addEventListener('message', (ev) => {
      if (ev.data?.id !== jobId) return;
      const { tipo, info, resultado, mensagem } = ev.data;
      if (tipo === 'progresso') {
        const textoFase = FASES_TEXTO[info?.fase] || 'Calculando...';
        ui.statusCalculo = info?.etapa ? `${textoFase} (Fase ${info.etapa})` : textoFase;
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
      executarFallbackLocal(app, paramsWorker, duplo);
    });

    worker.postMessage({ id: jobId, params: paramsWorker });
  } catch {
    executarFallbackLocal(app, paramsWorker, duplo);
  }
}

function executarFallbackLocal(app, paramsWorker, duplo) {
  ui.statusCalculo = 'Calculando na aba atual (fallback sem Web Worker)...';
  renderizarPagina(app);
  setTimeout(() => {
    try {
      const { indice } = app.catalogo;
      const normalizados = {
        ...paramsWorker,
        indice,
        concluidas: new Set(paramsWorker.concluidas),
        cursando: new Set(paramsWorker.cursando)
      };
      const resultado = duplo ? planejarDuplaModalidade(normalizados) : planejar(normalizados);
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

function badgeItemModalidade(disc, mostrar) {
  if (!mostrar || !disc) return null;
  const p = perfilDe(disc, MODALIDADE_AMBAS);
  if (!p?.abrangencia) return null;
  if (p.abrangencia === 'comum') return el('span', { class: 'badge badge-comum' }, 'Comum');
  if (p.abrangencia === 'licenciatura') return el('span', { class: 'badge badge-lic' }, 'Lic');
  if (p.abrangencia === 'bacharelado') return el('span', { class: 'badge badge-bach' }, 'Bach');
  return el('span', { class: 'badge badge-opt' }, 'Opt');
}

function descreverMarcosResumo(rota) {
  if (!rota?.marcos) return '—';
  const { marcoLicenciatura, marcoBacharelado } = rota.marcos;
  const fmt = (n) => (n === 0 ? 'já concluída' : n != null ? `${n}ª etapa` : '—');
  if (rota.caminho === 'lic-bach') return `Lic: ${fmt(marcoLicenciatura)} | Bach: ${fmt(marcoBacharelado)}`;
  if (rota.caminho === 'bach-lic') return `Bach: ${fmt(marcoBacharelado)} | Lic: ${fmt(marcoLicenciatura)}`;
  return `Lic: ${fmt(marcoLicenciatura)} | Bach: ${fmt(marcoBacharelado)}`;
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

  // Sincroniza modalidade global do montador caso a rota pertença a outro modo
  if (ui.objetivoUltimoCalculo === 'licenciatura' || ui.objetivoUltimoCalculo === 'bacharelado') {
    app.estado.aluno.modalidade = ui.objetivoUltimoCalculo;
  } else if (eObjetivoDuplo(ui.objetivoUltimoCalculo)) {
    app.estado.aluno.modalidade = MODALIDADE_AMBAS;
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
  const modGlobal = app.modalidadeAtual();

  if (ui.maxCreditos == null) {
    ui.maxCreditos = app.limiteCreditosAtual();
  }
  if (ui.modalidadeSincronizada !== modGlobal) {
    ui.modalidadeSincronizada = modGlobal;
    ui.objetivo = objetivoPadraoParaModalidade(modGlobal);
    inicializarSemestreBase(app, ui.semestreBase);
  }

  const duplo = eObjetivoDuplo(ui.objetivo);
  const modFiltro = modalidadePerfilSemestre(ui.objetivo);
  const { concluidas: concluidasAtuais, cursando: cursandoAtuais } = obterConjuntoInicial(app);
  const prazoReg = app.curso.prazoMaximoSemestres || 12;

  const cab = el('div', { class: 'cabecalho-pagina' },
    el('div', null,
      el('h1', null, 'Planejador de planos e rotas até a formatura'),
      el('p', { class: 'texto-suave' }, 'Compare rotas para Licenciatura, Bacharelado ou para concluir as duas habilitações (Lic → Bach, Bach → Lic e Misto).')
    )
  );

  const avisosTopo = el('div', { class: 'pilha', style: 'gap: 0.5rem; margin-bottom: 1rem;' },
    el('div', { class: 'aviso-caixa aviso-compacto aviso-info' },
      el('div', { class: 'aviso-conteudo' },
        el('strong', null, 'Horários futuros não são conhecidos: '),
        el('span', null, 'as rotas assumem que as turmas e períodos de oferta da minuta atual se repetem nos próximos semestres.')
      )
    ),
    duplo && app.curso.duplaModalidade?.notaOficial
      ? el('div', { class: 'aviso-caixa aviso-compacto aviso-info' },
          el('div', { class: 'aviso-conteudo' },
            el('strong', null, 'Regra de dupla modalidade: '),
            el('span', null, app.curso.duplaModalidade.notaOficial)
          )
        )
      : null,
    cursandoAtuais.size > 0
      ? el('div', { class: 'aviso-caixa aviso-aviso' },
          el('div', { class: 'aviso-conteudo' },
            el('strong', null, 'Suposição de aprovação: '),
            el('span', null, `você tem ${cursandoAtuais.size} disciplina(s) marcada(s) como "cursando" (${[...cursandoAtuais].join(', ')}). As rotas abaixo supõem aprovação nelas para os próximos semestres.`)
          )
        )
      : null
  );

  // Planos prontos (1 modalidade e 2 modalidades)
  const planosSimples = (app.planos || []).filter((p) => !p.modalidadeAlvo || p.modalidadeAlvo === 'atual' || p.modalidadeAlvo === 'licenciatura' || p.modalidadeAlvo === 'bacharelado');
  const planosDuplos = (app.planos || []).filter((p) => ['lic-bach', 'bach-lic', 'misto', 'comparar'].includes(p.modalidadeAlvo));

  const renderCardPlano = (plano) => el('div', { class: 'subbloco pilha', style: 'justify-content: space-between; gap: 0.6rem;' },
    el('div', null,
      el('strong', null, plano.nome),
      el('p', { class: 'texto-suave', style: 'margin: 0.3rem 0 0;' }, plano.descricao)
    ),
    el('button', {
      type: 'button',
      class: 'btn btn-secundario',
      disabled: ui.calculando,
      onClick: () => {
        if (plano.modalidadeAlvo && plano.modalidadeAlvo !== 'atual') {
          ui.objetivo = plano.modalidadeAlvo;
        } else {
          ui.objetivo = modGlobal === MODALIDADE_AMBAS
            ? (plano.estrategia === 'sugerida' ? 'misto' : 'comparar')
            : modGlobal;
        }
        ui.estrategia = plano.estrategia === 'sugerida' ? 'sugerida' : 'minimizarSemestres';
        const opCap = plano.opcoes?.maxCreditos;
        ui.maxCreditos = opCap === 'limite' || opCap == null
          ? app.limiteCreditosAtual()
          : Number(opCap);
        inicializarSemestreBase(app, ui.semestreBase);
        executarPlanejamento(app);
      }
    }, `Carregar "${plano.nome}"`)
  );

  const painelPlanos = el('section', { class: 'painel pilha', 'aria-label': 'Planos prontos do curso' },
    el('h2', null, 'Planos prontos'),
    el('p', { class: 'texto-suave', style: 'margin: 0;' }, 'Carregue uma estratégia pronta de 1 ou 2 modalidades; ela se adapta automaticamente ao histórico marcado.'),
    el('div', { class: 'form-grade' }, planosSimples.map(renderCardPlano)),
    planosDuplos.length > 0
      ? el('div', { class: 'pilha', style: 'gap: 0.45rem; margin-top: 0.25rem;' },
          el('strong', { class: 'texto-suave' }, 'Planos para fazer as 2 modalidades (Licenciatura + Bacharelado):'),
          el('div', { class: 'form-grade' }, planosDuplos.map(renderCardPlano))
        )
      : null
  );

  // Seletor dos 6 objetivos
  const painelObjetivos = el('section', { class: 'painel pilha', 'aria-label': 'Objetivo de formação' },
    el('h2', null, 'O que você quer planejar?'),
    el('div', { class: 'objetivos-grid', role: 'radiogroup', 'aria-label': 'Caminho de modalidades' },
      OBJETIVOS.map((obj) => {
        const ativo = ui.objetivo === obj.id;
        return el('button', {
          type: 'button',
          role: 'radio',
          class: `objetivo-card${ativo ? ' ativo' : ''}`,
          'aria-checked': String(ativo),
          onClick: () => {
            ui.objetivo = obj.id;
            if (ui.objetivo !== 'misto' && ui.objetivo !== 'licenciatura' && ui.objetivo !== 'bacharelado') {
              ui.estrategia = 'minimizarSemestres';
            }
            inicializarSemestreBase(app, ui.semestreBase);
            renderizarPagina(app);
          }
        },
        el('span', { class: 'objetivo-titulo' }, obj.titulo),
        el('span', { class: 'objetivo-desc' }, obj.desc)
        );
      })
    )
  );

  // Ponto de partida
  const boxSemestreBase = el('div', { class: 'subbloco pilha' });
  if (ui.pontoPartida === 'semestre') {
    const termoSem = normalizarBusca(ui.buscaSemestreBase);
    const todasMod = [...disciplinas]
      .filter((d) => perfilDe(d, modFiltro) != null)
      .sort((a, b) => {
        const sa = perfilDe(a, modFiltro)?.semestreSugerido ?? 99;
        const sb = perfilDe(b, modFiltro)?.semestreSugerido ?? 99;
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
      el('p', { class: 'texto-suave', style: 'margin: 0;' }, `${ui.concluidasSemestre.size} matéria(s) marcada(s) como concluídas antes deste ponto. Marque ou desmarque para corrigir.`),
      el('div', { class: 'checks-lista', style: 'max-height: 220px; overflow-y: auto; background: #fff; padding: 0.5rem; border: 1px solid var(--border); border-radius: 6px;' },
        todasMod.map((d) => {
          const p = perfilDe(d, modFiltro);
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
      .filter((d) => perfilDe(d, modFiltro) != null && !concluidasAtuais.has(d.id) && !cursandoAtuais.has(d.id))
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

  // Estratégia só se aplica a modos não comparativos/não sequenciais
  const permiteSugerida = ui.objetivo === 'licenciatura' || ui.objetivo === 'bacharelado' || ui.objetivo === 'misto';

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
      permiteSugerida
        ? el('div', { class: 'campo-bloco' },
            el('label', { for: 'plan-estrategia' }, 'Critério da rota'),
            el('select', {
              id: 'plan-estrategia',
              class: 'controle-select',
              onChange: (e) => { ui.estrategia = e.target.value; }
            },
            el('option', { value: 'minimizarSemestres', selected: ui.estrategia === 'minimizarSemestres' }, 'Menor número de semestres (comparar até 3 rotas)'),
            el('option', { value: 'sugerida', selected: ui.estrategia === 'sugerida' }, 'Seguir ordem sugerida')
            )
          )
        : null
    ),
    el('label', { class: 'check-rotulo' },
      el('input', {
        type: 'checkbox',
        checked: ui.permitirSemHorario,
        onChange: (e) => { ui.permitirSemHorario = e.target.checked; }
      }),
      el('span', null, 'Considerar matérias obrigatórias e optativas sem horário publicado na minuta 2027 (SC-CDI2, SC-EDFIN e rol de optativas)')
    ),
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
    const modoDuploResultado = Boolean(res.comparacao || res.caminho);

    if (res.semAcao) {
      areaResultados.appendChild(
        el('div', { class: 'painel aviso-sucesso' },
          el('h2', null, 'Curso integralizado nas disciplinas!'),
          el('p', null, 'Não há disciplinas obrigatórias nem créditos mínimos de optativas pendentes para este objetivo.')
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
          el('h2', null, res.comparacao
            ? `Comparação dos 3 caminhos de dupla modalidade (${res.rotas.length})`
            : `Comparação das rotas encontradas (${res.rotas.length})`
          ),
          det
            ? el('p', { class: 'texto-suave', style: 'margin: 0;' },
                `Limite inferior teórico${res.comparacao ? ' (Misto)' : ''}: ${det.total} semestre(s) (cadeia de pré-requisitos e oferta: ${det.porCadeia}; créditos restantes ÷ máximo: ${det.porCreditos}).`
              )
            : (res.limiteInferior != null
                ? el('p', { class: 'texto-suave', style: 'margin: 0;' }, `Limite inferior sequencial estimado: ${res.limiteInferior} semestre(s).`)
                : null),
          el('div', { class: 'tabela-wrapper' },
            el('table', { class: 'tabela' },
              el('thead', null,
                el('tr', null,
                  el('th', null, 'Rota / Caminho'),
                  el('th', null, 'Classificação'),
                  modoDuploResultado ? el('th', null, 'Formaturas') : null,
                  el('th', null, 'Semestres'),
                  el('th', null, 'Prazo (12 sem.)'),
                  el('th', null, 'Créditos por semestre'),
                  el('th', null, 'Pico')
                )
              ),
              el('tbody', null,
                res.rotas.map((r) => {
                  const selo = rotuloStatusRota(r.status);
                  const dentroPrazo = r.nSemestres <= prazoReg;
                  return el('tr', null,
                    el('td', null, el('strong', null, r.rotulo)),
                    el('td', null, el('span', { class: `badge ${selo.classe}` }, selo.texto)),
                    modoDuploResultado ? el('td', null, descreverMarcosResumo(r)) : null,
                    el('td', null, `${r.nSemestres}`),
                    el('td', null,
                      el('span', { class: `badge ${dentroPrazo ? 'badge-sucesso' : 'badge-aviso'}` },
                        dentroPrazo ? `Dentro (${r.nSemestres} ≤ ${prazoReg})` : `Acima (${r.nSemestres} > ${prazoReg})`
                      )
                    ),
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
        const dentroPrazo = rota.nSemestres <= prazoReg;
        const ehDuplaRota = Boolean(rota.marcos);

        const renderSemestreCard = (sem) => {
          const concluiLicNeste = ehDuplaRota && rota.marcos.marcoLicenciatura === sem.indice;
          const concluiBachNeste = ehDuplaRota && rota.marcos.marcoBacharelado === sem.indice;
          return el('div', { class: `semestre-box pilha${sem.fase === 2 ? ' fase2' : ''}`, style: 'gap: 0.45rem; justify-content: space-between;' },
            el('div', null,
              el('div', { class: 'card-topo' },
                el('h4', { style: 'margin: 0;' }, `Etapa ${sem.indice} (${sem.periodo}º sem.) — ${sem.creditos} cr (${sem.cargaHoraria}h)`),
                sem.fase === 2 ? el('span', { class: 'badge badge-bach' }, 'Complementação') : null
              ),
              concluiLicNeste || concluiBachNeste
                ? el('div', { class: 'card-badges', style: 'margin-top: 0.3rem;' },
                    concluiLicNeste ? el('span', { class: 'badge badge-lic' }, 'Conclui Licenciatura') : null,
                    concluiBachNeste ? el('span', { class: 'badge badge-bach' }, 'Conclui Bacharelado') : null
                  )
                : null,
              el('ul', { style: 'margin: 0.4rem 0 0 1.1rem; padding: 0; font-size: 0.84rem;' },
                sem.disciplinas.map((item) => {
                  const d = indice.get(item.id);
                  const turma = d && item.turmaId ? turmaPorId(d, item.turmaId) : null;
                  return el('li', null,
                    el('strong', null, item.id),
                    ' ',
                    badgeItemModalidade(d, ehDuplaRota),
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
          );
        };

        let corpoSemestres;
        if ((rota.caminho === 'lic-bach' || rota.caminho === 'bach-lic') && rota.fase1Semestres > 0 && rota.fase2Semestres > 0) {
          const semF1 = rota.semestres.slice(0, rota.fase1Semestres);
          const semF2 = rota.semestres.slice(rota.fase1Semestres);
          const nomeF1 = rota.primeiraModalidade === 'licenciatura' ? 'Licenciatura' : 'Bacharelado';
          const nomeF2 = rota.segundaModalidade === 'licenciatura' ? 'Licenciatura' : 'Bacharelado';
          corpoSemestres = el('div', { class: 'pilha', style: 'gap: 0.75rem;' },
            el('div', { class: 'semestres-grid' }, semF1.map(renderSemestreCard)),
            el('div', { class: 'marco-formatura' },
              el('span', null, `Formatura em ${nomeF1} concluída na Etapa ${rota.fase1Semestres} — início da complementação em ${nomeF2} (+${rota.fase2Semestres} etapa(s))`),
              el('span', { class: 'badge badge-comum' }, `${rota.fase1Semestres} + ${rota.fase2Semestres} semestres`)
            ),
            el('div', { class: 'semestres-grid' }, semF2.map(renderSemestreCard))
          );
        } else {
          corpoSemestres = el('div', { class: 'semestres-grid' }, rota.semestres.map(renderSemestreCard));
        }

        const cardRota = el('article', { class: `rota-card pilha${rota.status === 'otima' || rota.status === 'melhor-encontrada' ? ' recomendada' : ''}` },
          el('div', { class: 'card-topo' },
            el('div', null,
              el('h3', { style: 'margin: 0;' }, `${rota.rotulo} — ${rota.nSemestres} semestre(s)`),
              el('div', { class: 'card-detalhes' },
                `Carga por semestre: ${rota.creditosPorSemestre.join(' + ')} créditos (pico: ${rota.pico} cr)${ehDuplaRota ? ` • ${descreverMarcosResumo(rota)}` : ''}`
              )
            ),
            el('div', { class: 'card-badges' },
              el('span', { class: `badge ${selo.classe}` }, selo.texto),
              el('span', { class: `badge ${dentroPrazo ? 'badge-sucesso' : 'badge-aviso'}` },
                dentroPrazo ? `Até ${prazoReg} sem.` : `Excede ${prazoReg} sem.`
              )
            )
          ),
          rota.observacoes?.length
            ? el('ul', { class: 'lista-avisos' },
                rota.observacoes.map((obs) => el('li', { class: 'aviso-item aviso-info' }, obs))
              )
            : null,
          corpoSemestres
        );
        areaResultados.appendChild(cardRota);
      }
    }
  }

  root.append(
    cab,
    avisosTopo,
    el('div', { class: 'pilha' }, painelPlanos, painelObjetivos, painelConfig, areaResultados)
  );
}

iniciarAplicacao({
  paginaAtiva: 'planejador',
  aoAtualizar: renderizarPagina
});
