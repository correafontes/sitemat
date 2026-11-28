import { el, limpar, normalizarBusca } from './dom.js';
import { iniciarAplicacao } from './app.js';
import {
  conjuntosDoHistorico,
  calcularProgresso,
  calcularProgressoDuplo,
  materiasLiberadas,
  liberadasAoConcluir,
  agruparPorSemestre
} from './core/progresso.js';
import { MODALIDADE_AMBAS, rotuloOferta, perfilDe } from './core/catalogo.js';

const ui = {
  busca: ''
};

function definirSituacao(app, id, situacao) {
  if (situacao === 'nao-feita') {
    delete app.estado.historico[id];
  } else {
    app.estado.historico[id] = situacao;
  }
  app.salvar();
}

function badgeAbrangencia(perfil, modalidade) {
  if (modalidade !== MODALIDADE_AMBAS || !perfil?.abrangencia) return null;
  if (perfil.abrangencia === 'comum') return el('span', { class: 'badge badge-comum' }, 'Comum');
  if (perfil.abrangencia === 'licenciatura') return el('span', { class: 'badge badge-lic' }, 'Só Licenciatura');
  if (perfil.abrangencia === 'bacharelado') return el('span', { class: 'badge badge-bach' }, 'Só Bacharelado');
  if (perfil.abrangencia === 'optativa-bach') return el('span', { class: 'badge badge-bach' }, 'Opt. Bach.');
  return el('span', { class: 'badge badge-opt' }, 'Opt. Lic+Bach');
}

function renderBlocoBarra(bloco, classeBarra = '') {
  const pct = bloco.total > 0 ? Math.min(100, Math.round((bloco.concluidos / bloco.total) * 1000) / 10) : 0;
  return el('div', { class: 'subbloco', style: 'padding: 0.55rem 0.7rem;' },
    el('div', { class: 'card-topo' },
      el('strong', { style: 'font-size: 0.88rem;' }, bloco.rotulo),
      el('span', { class: 'texto-suave' }, `${bloco.concluidos}/${bloco.total} cr (${pct}%)`)
    ),
    el('div', { class: 'barra-progresso-trilha', style: 'height: 8px; margin-top: 0.35rem;' },
      el('div', { class: `barra-progresso-preenchimento ${classeBarra}`, style: `width: ${pct}%;` })
    )
  );
}

function renderizarPagina(app) {
  const root = document.getElementById('conteudo');
  limpar(root);

  const { disciplinas, indice } = app.catalogo;
  const modalidade = app.modalidadeAtual();
  const modalidadeInfo = app.infoModalidadeAtual();
  const modalidadesPorId = app.infoModalidadesPorId();
  const { concluidas, cursando } = conjuntosDoHistorico(app.estado.historico, indice);
  const horasAtv = app.estado.aluno.atividadesHoras || 0;

  const isAmbas = modalidade === MODALIDADE_AMBAS;
  const duplo = isAmbas
    ? calcularProgressoDuplo({ disciplinas, indice, modalidadesPorId, historico: app.estado.historico, atividadesHoras: horasAtv })
    : null;
  const prog = isAmbas
    ? null
    : calcularProgresso({ disciplinas, indice, modalidade, modalidadeInfo, historico: app.estado.historico, atividadesHoras: horasAtv });

  const liberadasReais = materiasLiberadas({ disciplinas, indice, concluidas, cursando: new Set() });
  const liberadasComCursando = materiasLiberadas({ disciplinas, indice, concluidas, cursando });
  const reaisIds = new Set(liberadasReais.map((d) => d.id));
  const extrasCursando = liberadasComCursando.filter((d) => !reaisIds.has(d.id));

  const cab = el('div', { class: 'cabecalho-pagina' },
    el('div', null,
      el('h1', null, 'Histórico e progresso até a formatura'),
      el('p', { class: 'texto-suave' },
        isAmbas
          ? 'Acompanhe simultaneamente o andamento da Licenciatura e do Bacharelado (249 créditos combinados).'
          : `Habilitação: ${modalidadeInfo?.nome || modalidade} — marque o que já concluiu ou está cursando neste semestre.`
      )
    ),
    el('button', {
      type: 'button',
      class: 'btn btn-perigo',
      disabled: Object.keys(app.estado.historico).length === 0 && horasAtv === 0,
      onClick: () => {
        app.estado.historico = {};
        app.estado.aluno.atividadesHoras = 0;
        app.salvar();
        app.notificar('Histórico limpo.', 'sucesso');
      }
    }, 'Limpar histórico')
  );

  const inputAtividades = el('input', {
    id: 'hist-atividades-horas',
    type: 'number',
    min: 0,
    max: 5000,
    step: 1,
    class: 'controle-input controle-input-numero',
    value: horasAtv,
    onChange: (e) => {
      const val = Number(e.target.value);
      if (Number.isInteger(val) && val >= 0 && val <= 5000) {
        app.estado.aluno.atividadesHoras = val;
        app.salvar();
      } else {
        e.target.value = String(horasAtv);
      }
    }
  });

  let painelProgresso;
  if (isAmbas && duplo) {
    const linhasDuplo = [
      duplo.comuns,
      duplo.soLicenciatura,
      duplo.estagio,
      duplo.soBacharelado,
      duplo.optativasLic
    ];
    painelProgresso = el('section', { class: 'painel pilha', 'aria-label': 'Progresso nas duas modalidades' },
      el('h2', null, `Progresso combinado Licenciatura + Bacharelado (${duplo.percentual}%)`),
      el('div', {
        class: 'barra-progresso-trilha',
        role: 'progressbar',
        'aria-valuemin': 0,
        'aria-valuemax': duplo.totalCreditos,
        'aria-valuenow': duplo.creditosConcluidos
      },
      el('div', { class: 'barra-progresso-preenchimento', style: `width: ${Math.min(100, duplo.percentual)}%;` })
      ),
      el('p', { style: 'margin: 0;' },
        el('strong', null, `${duplo.creditosConcluidos} de ${duplo.totalCreditos} créditos únicos concluídos`),
        duplo.creditosEmAndamento > 0 ? el('span', null, ` (+ ${duplo.creditosEmAndamento} em andamento)`) : null,
        el('span', { class: 'texto-suave' }, ` • Faltam ${duplo.creditosFaltantes} créditos no total combinado`)
      ),
      el('div', { class: 'dupla-progresso-grid' },
        el('div', { class: 'dupla-card-resumo lic' },
          el('div', { class: 'card-topo' },
            el('strong', null, `Licenciatura (${duplo.licenciatura.percentual}%)`),
            duplo.licenciaturaConcluida ? el('span', { class: 'badge badge-sucesso' }, 'Concluída') : null
          ),
          el('div', { class: 'barra-progresso-trilha', style: 'height: 9px;' },
            el('div', { class: 'barra-progresso-preenchimento lic', style: `width: ${Math.min(100, duplo.licenciatura.percentual)}%;` })
          ),
          el('span', { class: 'texto-suave' },
            `${duplo.licenciatura.creditosConcluidos}/${duplo.licenciatura.totalCreditos} cr (inclui 27 cr de estágio e 8 cr optativos)`
          )
        ),
        el('div', { class: 'dupla-card-resumo bach' },
          el('div', { class: 'card-topo' },
            el('strong', null, `Bacharelado (${duplo.bacharelado.percentual}%)`),
            duplo.bachareladoConcluido ? el('span', { class: 'badge badge-sucesso' }, 'Concluída') : null
          ),
          el('div', { class: 'barra-progresso-trilha', style: 'height: 9px;' },
            el('div', { class: 'barra-progresso-preenchimento bach', style: `width: ${Math.min(100, duplo.bacharelado.percentual)}%;` })
          ),
          el('span', { class: 'texto-suave' },
            `${duplo.bacharelado.creditosConcluidos}/${duplo.bacharelado.totalCreditos} cr (sem estágio; optativas compartilháveis com a Lic.)`
          )
        )
      ),
      el('div', { class: 'tabela-wrapper' },
        el('table', { class: 'tabela' },
          el('thead', null,
            el('tr', null,
              el('th', null, 'Bloco combinado'),
              el('th', null, 'Concluído'),
              el('th', null, 'Cursando'),
              el('th', null, 'Exigido'),
              el('th', null, 'Falta')
            )
          ),
          el('tbody', null,
            linhasDuplo.map((b) => el('tr', null,
              el('td', null, b.rotulo),
              el('td', null, `${b.concluidos} cr`),
              el('td', null, `${b.cursando} cr`),
              el('td', null, `${b.total} cr`),
              el('td', null, `${Math.max(0, b.total - b.concluidos)} cr`)
            )),
            el('tr', null,
              el('td', null, el('label', { for: 'hist-atividades-horas' }, 'ATPA (Lic.) / Ativ. Complementares (Bach.)')),
              el('td', null, inputAtividades),
              el('td', null, '—'),
              el('td', null, '210h por modalidade'),
              el('td', null, `${Math.max(0, 210 - horasAtv)}h (aproveitamento a confirmar)`)
            )
          )
        )
      ),
      app.curso.duplaModalidade?.notaOficial
        ? el('p', { class: 'texto-suave', style: 'margin: 0;' }, app.curso.duplaModalidade.notaOficial)
        : null
    );
  } else {
    const linhasResumo = [
      prog.obrigatorias,
      prog.estagio.total > 0 ? prog.estagio : null,
      prog.optativas
    ].filter(Boolean);
    const classeMod = modalidade === 'bacharelado' ? 'bach' : 'lic';

    const rotuloProgress = modalidade === 'bacharelado' ? 'no Bacharelado' : 'na Licenciatura';
    painelProgresso = el('section', { class: 'painel pilha', 'aria-label': 'Progresso até a formatura' },
      el('h2', null, `Progresso ${rotuloProgress} (${prog.percentual}%)`),
      el('div', {
        class: 'barra-progresso-trilha',
        role: 'progressbar',
        'aria-valuemin': 0,
        'aria-valuemax': prog.totalCreditos,
        'aria-valuenow': prog.creditosConcluidos
      },
      el('div', { class: `barra-progresso-preenchimento ${classeMod}`, style: `width: ${Math.min(100, prog.percentual)}%;` })
      ),
      el('p', { style: 'margin: 0;' },
        el('strong', null, `${prog.creditosConcluidos} de ${prog.totalCreditos} créditos obrigatórios/optativos concluídos`),
        prog.creditosEmAndamento > 0 ? el('span', null, ` (+ ${prog.creditosEmAndamento} em andamento)`) : null,
        el('span', { class: 'texto-suave' }, ` • Faltam ${prog.creditosFaltantes} créditos`)
      ),
      el('div', { class: 'form-grade' },
        linhasResumo.map((b) => renderBlocoBarra(b, classeMod))
      ),
      el('div', { class: 'tabela-wrapper' },
        el('table', { class: 'tabela' },
          el('thead', null,
            el('tr', null,
              el('th', null, 'Bloco'),
              el('th', null, 'Concluído'),
              el('th', null, 'Cursando'),
              el('th', null, 'Exigido'),
              el('th', null, 'Falta')
            )
          ),
          el('tbody', null,
            linhasResumo.map((b) => el('tr', null,
              el('td', null, b.rotulo),
              el('td', null, `${b.concluidos} cr`),
              el('td', null, `${b.cursando} cr`),
              el('td', null, `${b.total} cr`),
              el('td', null, `${Math.max(0, b.total - b.concluidos)} cr`)
            )),
            el('tr', null,
              el('td', null,
                el('label', { for: 'hist-atividades-horas' }, prog.atividades.rotulo)
              ),
              el('td', null, inputAtividades),
              el('td', null, '—'),
              el('td', null, `${prog.atividades.totalHoras}h`),
              el('td', null, `${Math.max(0, prog.atividades.totalHoras - prog.atividades.horas)}h`)
            )
          )
        )
      ),
      modalidadeInfo?.textoRequisitos
        ? el('p', { class: 'texto-suave', style: 'margin: 0;' }, modalidadeInfo.textoRequisitos)
        : null,
      modalidadeInfo?.trabalhoConclusao === false
        ? el('p', { class: 'texto-suave', style: 'margin: 0;' }, 'Esta modalidade não exige TCC (Trabalho de Conclusão de Curso).')
        : null
    );
  }

  // Painel do que fica liberado
  const painelLiberadas = el('section', { class: 'painel pilha', 'aria-label': 'Matérias liberadas' },
    el('h2', null, `O que você já pode cursar agora (${liberadasReais.length})`),
    liberadasReais.length === 0
      ? el('p', { class: 'texto-suave' }, 'Nenhuma matéria pendente liberada com os pré-requisitos atuais.')
      : el('div', { class: 'chips-lista' },
          liberadasReais.map((d) =>
            el('span', { class: 'chip' }, `${d.id} — ${d.nome}`)
          )
        ),
    cursando.size > 0
      ? el('div', { class: 'subbloco' },
          el('strong', null, `Se concluir as ${cursando.size} marcada(s) como "Cursando", também libera (+${extrasCursando.length}):`),
          extrasCursando.length === 0
            ? el('p', { class: 'texto-suave', style: 'margin: 0.35rem 0 0;' }, 'Nenhuma disciplina adicional destravada apenas pelas em andamento.')
            : el('div', { class: 'chips-lista', style: 'margin-top: 0.4rem;' },
                extrasCursando.map((d) => el('span', { class: 'chip' }, `${d.id} — ${d.nome}`))
              )
        )
      : null
  );

  // Grupos por semestre
  const mapaGrupos = agruparPorSemestre(disciplinas, modalidade);
  const chavesOrdenadas = [...mapaGrupos.keys()].sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  });

  const inputBusca = el('input', {
    id: 'busca-historico',
    type: 'search',
    class: 'controle-input',
    placeholder: 'Buscar disciplina por código ou nome...',
    value: ui.busca,
    'aria-label': 'Buscar disciplina no histórico',
    onInput: (e) => {
      ui.busca = e.target.value;
      renderGrupos();
    }
  });

  const listaGruposEl = el('div', { class: 'pilha' });
  function renderGrupos() {
    limpar(listaGruposEl);
    const termo = normalizarBusca(ui.busca);
    let exibidas = 0;

    for (const chave of chavesOrdenadas) {
      const todasGrupo = mapaGrupos.get(chave) || [];
      const filtradas = todasGrupo.filter((d) =>
        !termo || `${normalizarBusca(d.id)} ${normalizarBusca(d.nome)}`.includes(termo)
      );
      if (!filtradas.length) continue;
      exibidas += filtradas.length;

      const tituloGrupo = chave === null
        ? 'Optativas e matérias sem semestre sugerido'
        : `${chave}º semestre sugerido`;

      const feitasGrupo = todasGrupo.filter((d) => app.estado.historico[d.id] === 'concluida').length;

      const grupoEl = el('section', { class: 'painel pilha', 'aria-label': tituloGrupo },
        el('div', { class: 'card-acoes' },
          el('div', null,
            el('h3', { style: 'margin: 0;' }, `${tituloGrupo} (${feitasGrupo}/${todasGrupo.length} concluídas)`)
          ),
          el('div', { class: 'acoes-backup' },
            el('button', {
              type: 'button',
              class: 'btn btn-secundario btn-pequeno',
              onClick: () => {
                for (const d of todasGrupo) {
                  app.estado.historico[d.id] = 'concluida';
                }
                app.salvar();
              }
            }, 'Marcar semestre inteiro'),
            el('button', {
              type: 'button',
              class: 'btn btn-pequeno',
              onClick: () => {
                for (const d of todasGrupo) {
                  delete app.estado.historico[d.id];
                }
                app.salvar();
              }
            }, 'Limpar semestre')
          )
        ),
        el('ul', { class: 'lista-cards' },
          filtradas.map((d) => {
            const sit = app.estado.historico[d.id] || 'nao-feita';
            const perfil = perfilDe(d, modalidade);
            const desbloqueia = sit === 'concluida'
              ? []
              : liberadasAoConcluir(d.id, { disciplinas, indice, concluidas, cursando });

            const opcoes = [
              { valor: 'nao-feita', rotulo: 'Não feita' },
              { valor: 'cursando', rotulo: 'Cursando' },
              { valor: 'concluida', rotulo: 'Concluída' }
            ];

            return el('li', { class: 'card-disciplina' },
              el('div', { class: 'card-topo' },
                el('div', { class: 'card-titulo' },
                  el('div', { class: 'card-badges', style: 'margin-bottom: 0.25rem;' },
                    el('strong', null, `${d.id} — ${d.nome}`),
                    badgeAbrangencia(perfil, modalidade)
                  ),
                  el('div', { class: 'card-detalhes' },
                    `${d.creditos} cr (${d.cargaHoraria}h) • ${perfil?.tipo === 'obrigatoria' ? 'Obrigatória' : 'Optativa'} • Oferta: ${rotuloOferta(d)}`
                  ),
                  d.prerequisitos?.length
                    ? el('div', { class: 'card-detalhes' }, `Pré-req.: ${d.prerequisitos.join(', ')}`)
                    : null,
                  desbloqueia.length > 0
                    ? el('div', { class: 'card-detalhes' }, `Se concluir, destrava: ${desbloqueia.map((x) => x.id).join(', ')}`)
                    : null
                ),
                el('div', { class: 'btn-grupo', role: 'group', 'aria-label': `Situação de ${d.id}` },
                  opcoes.map((op) =>
                    el('button', {
                      type: 'button',
                      class: `btn-seg${sit === op.valor ? ' ativo' : ''}`,
                      'aria-pressed': String(sit === op.valor),
                      onClick: () => definirSituacao(app, d.id, op.valor)
                    }, op.rotulo)
                  )
                )
              )
            );
          })
        )
      );
      listaGruposEl.appendChild(grupoEl);
    }

    if (exibidas === 0) {
      listaGruposEl.appendChild(
        el('div', { class: 'painel' },
          el('p', { class: 'texto-suave' }, 'Nenhuma disciplina encontrada com essa busca.')
        )
      );
    }
  }
  renderGrupos();

  root.append(
    cab,
    el('div', { class: 'pilha' },
      painelProgresso,
      painelLiberadas,
      el('div', { class: 'painel' },
        el('div', { class: 'campo-bloco' },
          el('label', { for: 'busca-historico' }, 'Filtrar disciplinas abaixo'),
          inputBusca
        )
      ),
      listaGruposEl
    )
  );
}

iniciarAplicacao({
  paginaAtiva: 'historico',
  aoAtualizar: renderizarPagina
});
