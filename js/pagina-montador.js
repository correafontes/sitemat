import { el, limpar, normalizarBusca } from './dom.js';
import { iniciarAplicacao } from './app.js';
import {
  MODALIDADE_AMBAS,
  perfilDe,
  tipoDe,
  rotuloOferta,
  turmaInicial
} from './core/catalogo.js';
import {
  analisarGrade,
  situacaoDisciplina,
  podeCursarNoPeriodo,
  turmaCabeNaGrade,
  descreverTurma,
  turmaPorId,
  conflitosEntreTurmas
} from './core/regras.js';
import { conjuntosDoHistorico } from './core/progresso.js';
import { renderizarGradeSemanal, mapaCoresGrade, PALETA_CORES } from './grade-ui.js';
import { LIMITES } from './core/validacao.js';

const ui = {
  busca: '',
  filtroSemestre: 'todos',
  filtroTipo: 'todos',
  soPossoCursar: false,
  soCabemHorario: false,
  idFocada: null,
  estadoGrade: { modoMobile: 'dias', diaAtivo: null }
};

function limparSuposicoesSeNecessario(estado) {
  estado.rascunho.suposicoes = [];
  estado.rascunho.origem = null;
}

function badgeAbrangencia(perfil, modalidade) {
  if (modalidade !== MODALIDADE_AMBAS || !perfil?.abrangencia) return null;
  if (perfil.abrangencia === 'comum') return el('span', { class: 'badge badge-comum' }, 'Comum (Lic+Bach)');
  if (perfil.abrangencia === 'licenciatura') return el('span', { class: 'badge badge-lic' }, 'Só Licenciatura');
  if (perfil.abrangencia === 'bacharelado') return el('span', { class: 'badge badge-bach' }, 'Só Bacharelado');
  if (perfil.abrangencia === 'optativa-bach') return el('span', { class: 'badge badge-bach' }, 'Opt. Bach.');
  return el('span', { class: 'badge badge-opt' }, 'Opt. Lic+Bach');
}

function adicionarDisciplinaNaGrade(app, disc) {
  const selecao = app.estado.rascunho.selecao;
  if (selecao.some((item) => item.id === disc.id)) return;
  const turmaId = turmaInicial(disc, (t) => !turmaCabeNaGrade(disc, t, selecao, app.catalogo.indice));
  selecao.push({ id: disc.id, turmaId: turmaId || null });
  ui.idFocada = disc.id;
  app.salvar();
}

function removerDisciplinaDaGrade(app, id) {
  app.estado.rascunho.selecao = app.estado.rascunho.selecao.filter((item) => item.id !== id);
  if (ui.idFocada === id) ui.idFocada = null;
  app.salvar();
}

function alterarTurmaNaGrade(app, id, turmaId) {
  const alvo = app.estado.rascunho.selecao.find((item) => item.id === id);
  if (!alvo) return;
  alvo.turmaId = turmaId || null;
  ui.idFocada = id;
  app.salvar();
}

function descreverRequisitosLista(disc, indice) {
  const partes = [];
  if (disc.prerequisitos?.length) {
    partes.push(`Pré-req.: ${disc.prerequisitos.map((id) => indice.get(id)?.id || id).join(', ')}`);
  }
  if (disc.correquisitos?.length) {
    partes.push(`Correq.: ${disc.correquisitos.map((id) => indice.get(id)?.id || id).join(', ')}`);
  }
  if (disc.creditosMinimos > 0) {
    partes.push(`Mín.: ${disc.creditosMinimos} créditos concluídos`);
  }
  return partes.join(' • ');
}

function obterSemestresDisponiveis(disciplinas, modalidade) {
  const sems = new Set();
  for (const d of disciplinas) {
    const p = perfilDe(d, modalidade);
    if (p?.semestreSugerido) sems.add(p.semestreSugerido);
  }
  return [...sems].sort((a, b) => a - b);
}

function renderizarPagina(app) {
  const root = document.getElementById('conteudo');
  limpar(root);

  const { indice, disciplinas } = app.catalogo;
  const modalidade = app.modalidadeAtual();
  const rascunho = app.estado.rascunho;
  const periodo = rascunho.periodo === '2' ? '2' : '1';
  const limite = app.limiteCreditosAtual();
  const { concluidas, cursando } = conjuntosDoHistorico(app.estado.historico, indice);
  const assumidas = new Set(rascunho.suposicoes || []);
  const naGrade = new Set(rascunho.selecao.map((s) => s.id));

  // Remover silenciosamente seleção de IDs que eventualmente deixaram de existir no catálogo
  const selecaoValida = rascunho.selecao.filter((s) => indice.has(s.id));
  if (selecaoValida.length !== rascunho.selecao.length) {
    rascunho.selecao = selecaoValida;
    app.salvar({ renderizar: false });
  }

  const analise = analisarGrade({
    indice,
    selecao: rascunho.selecao,
    concluidas,
    cursando,
    assumidas,
    limiteCreditos: limite,
    periodo
  });

  const cores = mapaCoresGrade(rascunho.selecao);
  const excesso = analise.totais.creditos > limite;

  const modInfo = app.infoModalidadeAtual();
  const tituloBloco = el('div', { class: 'cabecalho-pagina' },
    el('div', null,
      el('h1', null, 'Montador de grade horária'),
      el('p', { class: 'texto-suave' },
        `Habilitação em foco: ${modInfo?.nome || modalidade} — adicione disciplinas para conferir horários, pré-requisitos e créditos.`
      )
    )
  );

  // Controles do montador (período, limite, limpar, exportar PDF)
  const inputLimite = el('input', {
    id: 'montador-limite-creditos',
    type: 'number',
    min: 1,
    max: 60,
    step: 1,
    class: 'controle-input controle-input-numero',
    value: limite,
    onChange: (e) => {
      const val = Number(e.target.value);
      if (Number.isInteger(val) && val >= 1 && val <= 60) {
        app.estado.aluno.limiteCreditos = val;
        app.salvar();
      } else {
        e.target.value = String(limite);
      }
    }
  });

  const selPeriodo = el('select', {
    id: 'montador-periodo',
    class: 'controle-select',
    onChange: (e) => {
      rascunho.periodo = e.target.value === '2' ? '2' : '1';
      app.salvar();
    }
  },
  el('option', { value: '1', selected: periodo === '1' }, '1º semestre do ano'),
  el('option', { value: '2', selected: periodo === '2' }, '2º semestre do ano')
  );

  const btnExportarPdf = el('button', {
    type: 'button',
    class: 'btn btn-primario',
    disabled: rascunho.selecao.length === 0,
    onClick: async () => {
      try {
        const modPdf = await import('./pdf.js');
        if (typeof modPdf.exportarGradePdf !== 'function') {
          app.notificar('Exportação em PDF ainda não configurada.', 'info');
          return;
        }
        const modInfo = app.infoModalidadeAtual();
        const gradeAtiva = app.estado.grades.find(
          (g) => g.periodo === periodo && JSON.stringify(g.selecao) === JSON.stringify(rascunho.selecao)
        );
        modPdf.exportarGradePdf({
          curso: app.curso,
          modalidadeNome: modInfo?.nome || modalidade,
          nomeGrade: gradeAtiva?.nome || 'Grade atual',
          periodo,
          selecao: rascunho.selecao,
          indice,
          totais: analise.totais,
          avisos: analise.avisos,
          limiteCreditos: limite
        });
        app.notificar('PDF gerado em A4 paisagem.', 'sucesso');
      } catch (err) {
        app.notificar(`Não foi possível gerar o PDF: ${err.message}`, 'erro');
      }
    }
  }, 'Exportar PDF');

  const btnLimpar = el('button', {
    type: 'button',
    class: 'btn btn-perigo',
    disabled: rascunho.selecao.length === 0 && !rascunho.origem && assumidas.size === 0,
    onClick: () => {
      rascunho.selecao = [];
      limparSuposicoesSeNecessario(app.estado);
      ui.idFocada = null;
      app.salvar();
    }
  }, 'Limpar grade');

  const painelControles = el('section', { class: 'painel', 'aria-label': 'Configurações e resumo da grade' },
    el('div', { class: 'barra-montador' },
      el('div', { class: 'barra-campos' },
        el('div', { class: 'campo-bloco' },
          el('label', { for: 'montador-periodo' }, 'Período da grade'),
          selPeriodo
        ),
        el('div', { class: 'campo-bloco' },
          el('label', { for: 'montador-limite-creditos' }, 'Máximo de créditos'),
          inputLimite
        )
      ),
      el('div', { class: 'acoes-backup' },
        btnExportarPdf,
        btnLimpar
      )
    ),
    !app.curso.limiteCreditosConfirmado && app.curso.limiteCreditosNota
      ? el('p', { class: 'texto-suave', style: 'margin: 0.55rem 0 0;' }, app.curso.limiteCreditosNota)
      : null,
    el('div', { class: 'resumo-metricas' },
      el('div', { class: 'metrica-card' },
        el('span', { class: 'metrica-rotulo' }, 'Matérias'),
        el('span', { class: 'metrica-valor' }, String(analise.totais.disciplinas))
      ),
      el('div', { class: `metrica-card${excesso ? ' excesso' : ''}` },
        el('span', { class: 'metrica-rotulo' }, 'Créditos'),
        el('span', { class: 'metrica-valor' }, `${analise.totais.creditos} / ${limite}`),
        el('div', { class: 'metrica-barra-trilha' },
          el('div', {
            class: 'metrica-barra-fill',
            style: `width: ${Math.min(100, limite > 0 ? Math.round((analise.totais.creditos / limite) * 100) : 0)}%;`
          })
        )
      ),
      el('div', { class: 'metrica-card' },
        el('span', { class: 'metrica-rotulo' }, 'Carga horária'),
        el('span', { class: 'metrica-valor' }, `${analise.totais.cargaHoraria}h`)
      )
    )
  );

  // Banner quando veio do planejador com suposições
  let bannerOrigem = null;
  if (rascunho.origem === 'planejador' || assumidas.size > 0) {
    bannerOrigem = el('div', { class: 'aviso-caixa aviso-info' },
      el('div', { class: 'aviso-conteudo' },
        el('strong', null, 'Grade aberta a partir do planejador: '),
        assumidas.size > 0
          ? el('span', null, `esta simulação supõe conclusão prévia de ${assumidas.size} disciplina(s) de etapas anteriores (${[...assumidas].slice(0, 6).join(', ')}${assumidas.size > 6 ? '…' : ''}).`)
          : el('span', null, 'ajustes feitos aqui não alteram seu histórico real.')
      ),
      el('button', {
        type: 'button',
        class: 'btn btn-secundario btn-pequeno',
        onClick: () => {
          limparSuposicoesSeNecessario(app.estado);
          app.salvar();
        }
      }, 'Usar apenas meu histórico real')
    );
  }

  // Grade visual semanal
  const containerGrade = el('div');
  renderizarGradeSemanal(containerGrade, {
    selecao: rascunho.selecao,
    indice,
    analise,
    estadoUi: ui.estadoGrade,
    aoFocarDisciplina: (id) => {
      ui.idFocada = id;
      const elCard = document.getElementById(`selecionada-${id}`);
      if (elCard) {
        elCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        elCard.focus();
      }
      renderizarSelecionadas();
    }
  });
  const painelGrade = el('section', { class: 'painel', 'aria-label': 'Grade semanal' },
    el('h2', null, 'Grade semanal'),
    containerGrade
  );

  // Painel de avisos imediatos
  const painelAvisos = el('section', { class: 'painel', 'aria-live': 'polite', 'aria-label': 'Verificação de regras' },
    el('h2', null, 'Verificação de choques e requisitos'),
    analise.avisos.length === 0
      ? el('p', { class: 'texto-suave' },
          rascunho.selecao.length === 0
            ? 'Adicione matérias para verificar requisitos e choques.'
            : 'Nenhum choque de horário, requisito pendente ou excesso de créditos nesta grade.'
        )
      : el('ul', { class: 'lista-avisos' },
          analise.avisos.map((av) => {
            const cls = av.gravidade === 'erro' ? 'aviso-erro' : (av.gravidade === 'aviso' ? 'aviso-aviso' : 'aviso-info');
            const icone = av.gravidade === 'erro' ? '⚠ ' : (av.gravidade === 'aviso' ? '! ' : 'ℹ ');
            let acaoExtra = null;
            if (av.tipo === 'correquisito' && av.faltando && indice.has(av.faltando) && !naGrade.has(av.faltando)) {
              acaoExtra = el('button', {
                type: 'button',
                class: 'btn btn-pequeno',
                onClick: () => adicionarDisciplinaNaGrade(app, indice.get(av.faltando))
              }, `Adicionar ${av.faltando}`);
            }
            return el('li', { class: `aviso-item ${cls}` },
              el('span', null, `${icone}${av.mensagem}`),
              acaoExtra
            );
          })
        )
  );

  // Lista de matérias selecionadas com escolha de turma
  const listaSelecionadasEl = el('ul', { class: 'lista-cards' });
  function renderizarSelecionadas() {
    limpar(listaSelecionadasEl);
    if (!rascunho.selecao.length) {
      listaSelecionadasEl.appendChild(el('li', { class: 'texto-suave' }, 'Nenhuma matéria adicionada.'));
      return;
    }

    for (const item of rascunho.selecao) {
      const disc = indice.get(item.id);
      if (!disc) continue;
      const cor = cores.get(disc.id) || PALETA_CORES[0];
      const info = analise.porDisciplina.get(disc.id);
      const turmaAtual = turmaPorId(disc, item.turmaId);
      const outras = rascunho.selecao.filter((s) => s.id !== disc.id);

      let controleTurma;
      if (!disc.turmas?.length) {
        controleTurma = el('span', { class: 'badge badge-aviso' }, 'Sem turma/horário publicado');
      } else {
        controleTurma = el('select', {
          class: 'controle-select',
          'aria-label': `Turma de ${disc.id}`,
          onChange: (e) => alterarTurmaNaGrade(app, disc.id, e.target.value)
        },
        disc.turmas.map((t) => {
          let bate = false;
          for (const out of outras) {
            const od = indice.get(out.id);
            const ot = od ? turmaPorId(od, out.turmaId) : null;
            if (ot && conflitosEntreTurmas(t, ot).length > 0) {
              bate = true;
              break;
            }
          }
          return el('option', { value: t.id, selected: t.id === (turmaAtual?.id || item.turmaId) },
            `Turma ${t.id} — ${descreverTurma(t)}${bate ? ' (choque)' : ''}`
          );
        }));
      }

      const badgesAvisos = (info?.avisos || []).map((a) =>
        el('span', { class: `badge ${a.gravidade === 'erro' ? 'badge-erro' : (a.gravidade === 'aviso' ? 'badge-aviso' : 'badge-info')}` },
          a.tipo === 'conflito-horario' ? '⚠ Choque'
            : a.tipo === 'prerequisito' ? 'Falta pré-req.'
              : a.tipo === 'correquisito' ? 'Falta correq.'
                : a.tipo === 'creditos-minimos' ? 'Faltam créditos'
                  : a.tipo === 'ja-concluida' ? 'Já concluída'
                    : a.tipo === 'oferta-periodo' ? 'Outro período'
                      : a.tipo === 'sem-horario' ? 'Sem horário 2027'
                        : 'Aviso'
        )
      );

      listaSelecionadasEl.appendChild(
        el('li', {
          id: `selecionada-${disc.id}`,
          tabIndex: -1,
          class: `card-disciplina${ui.idFocada === disc.id ? ' destacada' : ''}`,
          style: `border-left: 6px solid ${cor.borda};`
        },
        el('div', { class: 'card-topo' },
          el('div', { class: 'card-titulo' },
            el('strong', null, `${disc.id} — ${disc.nome}`),
            el('div', { class: 'card-detalhes' }, `${disc.creditos} cr • ${disc.cargaHoraria}h • ${rotuloOferta(disc)}`)
          ),
          el('div', { class: 'card-badges' }, badgesAvisos)
        ),
        el('div', { class: 'card-acoes' },
          controleTurma,
          el('button', {
            type: 'button',
            class: 'btn btn-perigo btn-pequeno',
            onClick: () => removerDisciplinaDaGrade(app, disc.id)
          }, 'Remover')
        )
        )
      );
    }
  }
  renderizarSelecionadas();

  const painelSelecionadas = el('section', { class: 'painel', 'aria-label': 'Matérias na grade' },
    el('h2', null, `Matérias na grade (${rascunho.selecao.length})`),
    listaSelecionadasEl
  );

  // Grades salvas
  const inputNomeGrade = el('input', {
    id: 'nome-nova-grade',
    type: 'text',
    class: 'controle-input',
    placeholder: 'Ex.: Plano ideal 2027.1',
    maxLength: LIMITES.nomeGrade,
    'aria-label': 'Nome para salvar a grade'
  });

  const btnSalvarGrade = el('button', {
    type: 'button',
    class: 'btn btn-primario',
    disabled: rascunho.selecao.length === 0,
    onClick: () => {
      const nome = inputNomeGrade.value.trim();
      if (!nome) {
        app.notificar('Digite um nome para salvar a grade.', 'aviso');
        inputNomeGrade.focus();
        return;
      }
      if (app.estado.grades.length >= LIMITES.gradesSalvas) {
        app.notificar(`Limite de ${LIMITES.gradesSalvas} grades salvas atingido. Exclua alguma antiga antes de salvar.`, 'erro');
        return;
      }
      const id = `grade-${Date.now().toString(36)}`;
      app.estado.grades.unshift({
        id,
        nome,
        criadaEm: new Date().toISOString(),
        periodo,
        selecao: rascunho.selecao.map((s) => ({ id: s.id, turmaId: s.turmaId })),
        suposicoes: [...(rascunho.suposicoes || [])]
      });
      inputNomeGrade.value = '';
      app.salvar();
      app.notificar(`Grade "${nome}" salva neste navegador.`, 'sucesso');
    }
  }, 'Salvar grade');

  const painelSalvas = el('section', { class: 'painel', 'aria-label': 'Grades salvas' },
    el('h2', null, `Grades salvas (${app.estado.grades.length})`),
    el('div', { class: 'grades-salvas-linha', style: 'margin-bottom: 0.75rem;' },
      inputNomeGrade,
      btnSalvarGrade
    ),
    app.estado.grades.length === 0
      ? el('p', { class: 'texto-suave' }, 'Nenhuma grade salva ainda.')
      : el('ul', { class: 'lista-cards' },
          app.estado.grades.map((g) => {
            const totalCr = g.selecao.reduce((acc, s) => acc + (indice.get(s.id)?.creditos || 0), 0);
            return el('li', { class: 'card-disciplina' },
              el('div', { class: 'card-topo' },
                el('div', { class: 'card-titulo' },
                  el('strong', null, g.nome),
                  el('div', { class: 'card-detalhes' }, `${g.periodo}º semestre • ${g.selecao.length} matéria(s) • ${totalCr} créditos`)
                ),
                el('div', { class: 'acoes-backup' },
                  el('button', {
                    type: 'button',
                    class: 'btn btn-pequeno',
                    onClick: () => {
                      rascunho.periodo = g.periodo === '2' ? '2' : '1';
                      rascunho.selecao = g.selecao.map((s) => ({ id: s.id, turmaId: s.turmaId }));
                      rascunho.suposicoes = [...(g.suposicoes || [])];
                      rascunho.origem = rascunho.suposicoes.length ? 'planejador' : null;
                      ui.idFocada = null;
                      app.salvar();
                      app.notificar(`Grade "${g.nome}" carregada no montador.`, 'sucesso');
                    }
                  }, 'Carregar'),
                  el('button', {
                    type: 'button',
                    class: 'btn btn-perigo btn-pequeno',
                    onClick: () => {
                      app.estado.grades = app.estado.grades.filter((x) => x.id !== g.id);
                      app.salvar();
                    }
                  }, 'Excluir')
                )
              )
            );
          })
        )
  );

  // Coluna direita: Catálogo com busca e filtros
  const inputBusca = el('input', {
    id: 'busca-catalogo',
    type: 'search',
    class: 'controle-input',
    placeholder: 'Buscar por código ou nome...',
    value: ui.busca,
    'aria-label': 'Buscar disciplina no catálogo',
    onInput: (e) => {
      ui.busca = e.target.value;
      renderCatalogo();
    }
  });

  const semestresDisp = obterSemestresDisponiveis(disciplinas, modalidade);
  const selSemestre = el('select', {
    id: 'filtro-semestre',
    class: 'controle-select',
    'aria-label': 'Filtrar por semestre sugerido',
    onChange: (e) => {
      ui.filtroSemestre = e.target.value;
      renderCatalogo();
    }
  },
  el('option', { value: 'todos', selected: ui.filtroSemestre === 'todos' }, 'Todos os semestres'),
  semestresDisp.map((n) => el('option', { value: String(n), selected: ui.filtroSemestre === String(n) }, `${n}º semestre sugerido`)),
  el('option', { value: 'optativas', selected: ui.filtroSemestre === 'optativas' }, 'Sem semestre fixo (optativas)')
  );

  const selTipo = el('select', {
    id: 'filtro-tipo',
    class: 'controle-select',
    'aria-label': 'Filtrar por tipo',
    onChange: (e) => {
      ui.filtroTipo = e.target.value;
      renderCatalogo();
    }
  },
  el('option', { value: 'todos', selected: ui.filtroTipo === 'todos' }, 'Todos os tipos'),
  el('option', { value: 'obrigatoria', selected: ui.filtroTipo === 'obrigatoria' }, 'Obrigatórias'),
  el('option', { value: 'optativa', selected: ui.filtroTipo === 'optativa' }, 'Optativas')
  );

  const chkPossoCursar = el('input', {
    id: 'chk-posso-cursar',
    type: 'checkbox',
    checked: ui.soPossoCursar,
    onChange: (e) => {
      ui.soPossoCursar = e.target.checked;
      renderCatalogo();
    }
  });

  const chkCabem = el('input', {
    id: 'chk-cabem-horario',
    type: 'checkbox',
    checked: ui.soCabemHorario,
    onChange: (e) => {
      ui.soCabemHorario = e.target.checked;
      renderCatalogo();
    }
  });

  const resumoCatalogo = el('p', { class: 'texto-suave', style: 'margin: 0 0 0.5rem;' });
  const listaCatalogoEl = el('ul', { class: 'lista-cards' });
  const concluidasComAssumidas = new Set([...concluidas, ...assumidas]);
  const ctxSituacao = { indice, concluidas: concluidasComAssumidas, cursando };

  function renderCatalogo() {
    limpar(listaCatalogoEl);
    const termo = normalizarBusca(ui.busca);

    const ordenadas = [...disciplinas].sort((a, b) => {
      const pa = perfilDe(a, modalidade);
      const pb = perfilDe(b, modalidade);
      const sa = pa?.semestreSugerido ?? 99;
      const sb = pb?.semestreSugerido ?? 99;
      if (sa !== sb) return sa - sb;
      return a.id.localeCompare(b.id);
    });

    const filtradas = ordenadas.filter((d) => {
      const perfil = perfilDe(d, modalidade);
      const tipo = perfil?.tipo || tipoDe(d, modalidade);
      if (ui.filtroTipo !== 'todos' && tipo !== ui.filtroTipo) return false;
      if (ui.filtroSemestre === 'optativas') {
        if (perfil?.semestreSugerido) return false;
      } else if (ui.filtroSemestre !== 'todos') {
        if (String(perfil?.semestreSugerido || '') !== ui.filtroSemestre) return false;
      }
      if (termo) {
        const alvo = `${normalizarBusca(d.id)} ${normalizarBusca(d.nome)}`;
        if (!alvo.includes(termo)) return false;
      }
      if (ui.soPossoCursar) {
        if (!podeCursarNoPeriodo(d, ctxSituacao, naGrade, periodo)) return false;
      }
      if (ui.soCabemHorario) {
        if (!d.turmas?.length) return false;
        const algumaCabe = d.turmas.some((t) => turmaCabeNaGrade(d, t, rascunho.selecao, indice));
        if (!algumaCabe) return false;
      }
      return true;
    });

    resumoCatalogo.textContent = `${filtradas.length} de ${disciplinas.length} disciplina(s) exibida(s)`;

    if (!filtradas.length) {
      listaCatalogoEl.appendChild(
        el('li', { class: 'texto-suave' }, 'Nenhuma disciplina encontrada com os filtros atuais.')
      );
      return;
    }

    for (const d of filtradas) {
      const perfil = perfilDe(d, modalidade);
      const tipo = perfil?.tipo || 'optativa';
      const sit = situacaoDisciplina(d, ctxSituacao, naGrade);
      const naGradeAtual = naGrade.has(d.id);
      const foraPeriodo = d.oferta !== 'ambos' && d.oferta !== periodo;
      const reqTexto = descreverRequisitosLista(d, indice);
      const horariosResumo = d.turmas?.length
        ? d.turmas.map((t) => `T.${t.id}: ${descreverTurma(t)}`).join(' | ')
        : (d.motivoSemHorario || 'Sem turma/horário cadastrado nesta minuta');

      let badgeStatus = null;
      if (sit.estado === 'concluida') {
        badgeStatus = el('span', { class: 'badge badge-sucesso' }, 'Concluída');
      } else if (sit.estado === 'cursando') {
        badgeStatus = el('span', { class: 'badge badge-info' }, 'Cursando');
      } else if (naGradeAtual) {
        badgeStatus = el('span', { class: 'badge badge-info' }, 'Na grade');
      } else if (sit.estado === 'bloqueada') {
        badgeStatus = el('span', { class: 'badge badge-erro' }, 'Faltam requisitos');
      } else if (sit.supostas?.size > 0 || sit.supostaPorCreditos) {
        badgeStatus = el('span', { class: 'badge badge-aviso' }, 'Depende de cursando');
      }

      listaCatalogoEl.appendChild(
        el('li', { class: `card-disciplina${sit.estado === 'bloqueada' ? ' bloqueada' : ''}` },
          el('div', { class: 'card-topo' },
            el('div', { class: 'card-titulo' },
              el('strong', null, `${d.id} — ${d.nome}`),
              el('div', { class: 'card-detalhes' },
                `${d.creditos} cr (${d.cargaHoraria}h)${perfil?.semestreSugerido ? ` • ${perfil.semestreSugerido}º sem.` : ''} • Oferta: ${rotuloOferta(d)}`
              )
            ),
            el('div', { class: 'card-badges' },
              el('span', { class: `badge ${tipo === 'obrigatoria' ? 'badge-obg' : 'badge-opt'}` },
                tipo === 'obrigatoria' ? 'Obrigatória' : 'Optativa'
              ),
              badgeAbrangencia(perfil, modalidade),
              d.origem === 'criada' ? el('span', { class: 'badge badge-criada' }, 'Criada') : null,
              foraPeriodo ? el('span', { class: 'badge badge-aviso' }, 'Outro período') : null,
              !d.turmas?.length ? el('span', { class: 'badge badge-aviso' }, 'Sem horário 2027') : null,
              badgeStatus
            )
          ),
          el('div', { class: 'card-detalhes' }, horariosResumo),
          reqTexto ? el('div', { class: 'card-detalhes' }, reqTexto) : null,
          d.observacao ? el('div', { class: 'card-detalhes' }, d.observacao) : null,
          el('div', { class: 'card-acoes' },
            naGradeAtual
              ? el('button', {
                  type: 'button',
                  class: 'btn btn-perigo btn-pequeno',
                  onClick: () => removerDisciplinaDaGrade(app, d.id)
                }, 'Remover da grade')
              : el('button', {
                  type: 'button',
                  class: 'btn btn-primario btn-pequeno',
                  onClick: () => adicionarDisciplinaNaGrade(app, d)
                }, 'Adicionar à grade')
          )
        )
      );
    }
  }
  renderCatalogo();

  const painelCatalogo = el('aside', { class: 'painel', 'aria-label': 'Catálogo de matérias' },
    el('h2', null, 'Catálogo de matérias'),
    el('div', { class: 'filtros-catalogo' },
      el('div', { class: 'campo-bloco' },
        el('label', { for: 'busca-catalogo' }, 'Buscar por código ou nome'),
        inputBusca
      ),
      el('div', { class: 'filtros-linha' },
        el('div', { class: 'campo-bloco' },
          el('label', { for: 'filtro-semestre' }, 'Semestre'),
          selSemestre
        ),
        el('div', { class: 'campo-bloco' },
          el('label', { for: 'filtro-tipo' }, 'Tipo'),
          selTipo
        )
      ),
      el('div', { class: 'checks-lista' },
        el('label', { class: 'check-rotulo', for: 'chk-posso-cursar' },
          chkPossoCursar,
          el('span', null, 'Só as que posso cursar neste período')
        ),
        el('label', { class: 'check-rotulo', for: 'chk-cabem-horario' },
          chkCabem,
          el('span', null, 'Só as que cabem nos horários livres')
        )
      )
    ),
    resumoCatalogo,
    el('div', { class: 'catalogo-scroll' }, listaCatalogoEl)
  );

  const colunaEsquerda = el('div', { class: 'pilha' },
    bannerOrigem,
    painelControles,
    painelAvisos,
    painelGrade,
    painelSelecionadas,
    painelSalvas
  );

  root.append(
    tituloBloco,
    el('div', { class: 'layout-duas-colunas' }, colunaEsquerda, painelCatalogo)
  );
}

iniciarAplicacao({
  paginaAtiva: 'montador',
  aoAtualizar: renderizarPagina
});
