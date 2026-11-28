import { el, limpar, normalizarBusca, baixarJson } from './dom.js';
import { iniciarAplicacao } from './app.js';
import { DIAS, NOMES_DIA } from './core/tempo.js';
import { mapaDependentes } from './core/grafo.js';
import { validarDisciplina, LIMITES } from './core/validacao.js';
import { limparDisciplina, atualizarReferenciasId, removerReferenciasId } from './core/estado.js';
import { rotuloOferta } from './core/catalogo.js';
import { descreverTurma } from './core/regras.js';

function criarRascunhoVazio(modalidades) {
  const perfis = {};
  for (const m of modalidades) {
    perfis[m.id] = { aplica: true, tipo: 'optativa', semestreSugerido: '' };
  }
  return {
    id: '',
    nome: '',
    creditos: '4',
    cargaHoraria: '60',
    oferta: 'ambos',
    creditosMinimos: '0',
    observacao: '',
    perfis,
    prerequisitos: [],
    correquisitos: [],
    turmas: [{ id: 'A', horarios: [{ dia: 'seg', inicio: '08:00', fim: '10:00' }] }]
  };
}

function rascunhoDeDisciplina(disc, modalidades) {
  const perfis = {};
  for (const m of modalidades) {
    const p = disc.perfis?.[m.id];
    perfis[m.id] = p
      ? { aplica: true, tipo: p.tipo, semestreSugerido: p.semestreSugerido != null ? String(p.semestreSugerido) : '' }
      : { aplica: false, tipo: 'optativa', semestreSugerido: '' };
  }
  return {
    id: disc.id,
    nome: disc.nome,
    creditos: String(disc.creditos),
    cargaHoraria: String(disc.cargaHoraria),
    oferta: disc.oferta || 'ambos',
    creditosMinimos: String(disc.creditosMinimos ?? 0),
    observacao: disc.observacao || '',
    perfis,
    prerequisitos: [...(disc.prerequisitos || [])],
    correquisitos: [...(disc.correquisitos || [])],
    turmas: (disc.turmas || []).map((t) => ({
      id: t.id,
      horarios: (t.horarios || []).map((h) => ({ dia: h.dia, inicio: h.inicio, fim: h.fim }))
    }))
  };
}

function paraNumeroOuNull(txt) {
  const s = String(txt ?? '').trim();
  if (!s || !/^-?\d+$/.test(s)) return null;
  return Number(s);
}

function montarCandidato(form, modalidades) {
  const perfis = {};
  for (const m of modalidades) {
    const p = form.perfis[m.id];
    if (!p?.aplica) continue;
    const semTxt = String(p.semestreSugerido ?? '').trim();
    const semVal = semTxt === '' ? null : paraNumeroOuNull(semTxt);
    perfis[m.id] = {
      tipo: p.tipo,
      semestreSugerido: semTxt === '' ? null : (semVal ?? semTxt)
    };
  }
  const credMinTxt = String(form.creditosMinimos ?? '').trim();
  return limparDisciplina({
    id: String(form.id || '').trim(),
    nome: String(form.nome || '').trim(),
    creditos: paraNumeroOuNull(form.creditos),
    cargaHoraria: paraNumeroOuNull(form.cargaHoraria),
    perfis,
    prerequisitos: [...form.prerequisitos],
    correquisitos: [...form.correquisitos],
    creditosMinimos: credMinTxt === '' ? 0 : paraNumeroOuNull(credMinTxt),
    oferta: form.oferta,
    turmas: form.turmas.map((t) => ({
      id: String(t.id || '').trim(),
      horarios: t.horarios.map((h) => ({ dia: h.dia, inicio: h.inicio, fim: h.fim }))
    })),
    observacao: String(form.observacao || '').trim()
  });
}

function renderBadgesModalidades(disc) {
  const badges = [];
  const pLic = disc.perfis?.licenciatura;
  const pBach = disc.perfis?.bacharelado;
  if (pLic) {
    badges.push(
      el('span', { class: 'badge badge-lic' },
        `Lic: ${pLic.tipo === 'obrigatoria' ? `Obg${pLic.semestreSugerido ? ` (${pLic.semestreSugerido}º)` : ''}` : 'Opt'}`
      )
    );
  }
  if (pBach) {
    badges.push(
      el('span', { class: 'badge badge-bach' },
        `Bach: ${pBach.tipo === 'obrigatoria' ? `Obg${pBach.semestreSugerido ? ` (${pBach.semestreSugerido}º)` : ''}` : 'Opt'}`
      )
    );
  }
  return badges;
}

const ui = {
  idOriginal: null,
  form: null,
  erros: [],
  buscaReqs: '',
  buscaOficial: '',
  confirmarExclusao: null
};

function renderizarPagina(app) {
  const root = document.getElementById('conteudo');
  limpar(root);

  if (!ui.form) {
    ui.form = criarRascunhoVazio(app.modalidades);
  }

  const { disciplinas, indice } = app.catalogo;
  const dependentesMapa = mapaDependentes(disciplinas);
  const criadas = app.estado.materiasCriadas || [];
  const oficiais = disciplinas.filter((d) => d.origem === 'oficial');

  // Cabeçalho e aviso local-only
  const cab = el('div', { class: 'cabecalho-pagina' },
    el('div', null,
      el('h1', null, 'Cadastro de matérias'),
      el('p', { class: 'texto-suave' }, 'Crie disciplinas extras, optativas ou ajuste horários para simular no montador e no planejador.')
    ),
    el('div', { class: 'acoes-backup' },
      el('button', {
        type: 'button',
        class: 'btn btn-secundario',
        disabled: criadas.length === 0,
        onClick: () => {
          const dataStr = new Date().toISOString().slice(0, 10);
          baixarJson(
            { versao: 1, exportadoEm: new Date().toISOString(), disciplinasCriadas: criadas },
            `sitemat-materias-criadas-${dataStr}.json`
          );
          app.notificar('Matérias criadas exportadas em JSON.', 'sucesso');
        }
      }, 'Exportar matérias criadas (JSON)')
    )
  );

  const avisoLocal = el('div', { class: 'aviso-caixa aviso-info', style: 'margin-bottom: 1rem;' },
    el('div', { class: 'aviso-conteudo' },
      el('strong', null, 'Escopo destas alterações: '),
      el('span', null, 'as matérias criadas aqui ficam salvas apenas neste navegador (localStorage) e entram imediatamente no Montador e no Planejador. Use "Exportar matérias criadas (JSON)" se quiser incorporá-las manualmente a data/disciplinas.json no repositório.')
    )
  );

  // Formulário de criação/edição
  const errosEl = el('div');
  function renderErros() {
    limpar(errosEl);
    if (!ui.erros.length) return;
    errosEl.appendChild(
      el('div', { class: 'aviso-caixa aviso-erro', role: 'alert', style: 'margin-bottom: 0.75rem;' },
        el('div', { class: 'aviso-conteudo' },
          el('strong', null, 'Corrija os seguintes pontos antes de salvar:'),
          el('ul', { style: 'margin: 0.35rem 0 0 1.2rem; padding: 0;' },
            ui.erros.map((e) => el('li', null, e.mensagem))
          )
        )
      )
    );
  }
  renderErros();

  const turmasBox = el('div', { class: 'pilha' });
  function renderTurmas() {
    limpar(turmasBox);
    ui.form.turmas.forEach((turma, ti) => {
      const horariosContainer = el('div', { class: 'pilha', style: 'gap: 0.45rem;' });
      turma.horarios.forEach((h, hi) => {
        horariosContainer.appendChild(
          el('div', { class: 'horario-linha' },
            el('select', {
              class: 'controle-select',
              'aria-label': `Dia do horário ${hi + 1} da turma ${ti + 1}`,
              onChange: (e) => { h.dia = e.target.value; }
            }, DIAS.map((d) => el('option', { value: d, selected: h.dia === d }, NOMES_DIA[d]))),
            el('label', { class: 'texto-suave' }, 'De'),
            el('input', {
              type: 'time',
              class: 'controle-input',
              'aria-label': `Início do horário ${hi + 1} da turma ${ti + 1}`,
              value: h.inicio,
              onChange: (e) => { h.inicio = e.target.value; }
            }),
            el('label', { class: 'texto-suave' }, 'até'),
            el('input', {
              type: 'time',
              class: 'controle-input',
              'aria-label': `Fim do horário ${hi + 1} da turma ${ti + 1}`,
              value: h.fim,
              onChange: (e) => { h.fim = e.target.value; }
            }),
            el('button', {
              type: 'button',
              class: 'btn btn-perigo btn-pequeno',
              disabled: turma.horarios.length <= 1,
              onClick: () => {
                turma.horarios.splice(hi, 1);
                renderTurmas();
              }
            }, 'Remover horário')
          )
        );
      });

      turmasBox.appendChild(
        el('div', { class: 'turma-item' },
          el('div', { class: 'card-acoes' },
            el('div', { class: 'campo-inline' },
              el('label', { for: `turma-id-${ti}` }, 'Turma:'),
              el('input', {
                id: `turma-id-${ti}`,
                type: 'text',
                class: 'controle-input controle-input-numero',
                maxLength: 12,
                value: turma.id,
                onInput: (e) => { turma.id = e.target.value; }
              })
            ),
            el('div', { class: 'acoes-backup' },
              el('button', {
                type: 'button',
                class: 'btn btn-secundario btn-pequeno',
                disabled: turma.horarios.length >= LIMITES.horariosPorTurma,
                onClick: () => {
                  turma.horarios.push({ dia: 'qua', inicio: '08:00', fim: '10:00' });
                  renderTurmas();
                }
              }, '+ Horário'),
              el('button', {
                type: 'button',
                class: 'btn btn-perigo btn-pequeno',
                disabled: ui.form.turmas.length <= 1,
                onClick: () => {
                  ui.form.turmas.splice(ti, 1);
                  renderTurmas();
                }
              }, 'Excluir turma')
            )
          ),
          horariosContainer
        )
      );
    });
  }
  renderTurmas();

  // Seletores pesquisáveis de pré-requisitos e correquisitos + chips removíveis
  const resumoChipsEl = el('div', { class: 'chips-lista' });
  const listaReqsBox = el('div', { class: 'subbloco', style: 'max-height: 240px; overflow-y: auto;' });

  function renderChipsRequisitos() {
    limpar(resumoChipsEl);
    if (!ui.form.prerequisitos.length && !ui.form.correquisitos.length) {
      resumoChipsEl.appendChild(el('span', { class: 'texto-suave' }, 'Nenhum pré-requisito ou correquisito marcado.'));
      return;
    }
    for (const id of ui.form.prerequisitos) {
      resumoChipsEl.appendChild(
        el('span', { class: 'chip' },
          el('span', null, `Pré: ${id}`),
          el('button', {
            type: 'button',
            class: 'btn btn-pequeno',
            style: 'min-height: 26px; padding: 0 0.4rem;',
            'aria-label': `Remover pré-requisito ${id}`,
            onClick: () => {
              ui.form.prerequisitos = ui.form.prerequisitos.filter((x) => x !== id);
              renderChipsRequisitos();
              renderListaRequisitos();
            }
          }, '✕')
        )
      );
    }
    for (const id of ui.form.correquisitos) {
      resumoChipsEl.appendChild(
        el('span', { class: 'chip' },
          el('span', null, `Correq: ${id}`),
          el('button', {
            type: 'button',
            class: 'btn btn-pequeno',
            style: 'min-height: 26px; padding: 0 0.4rem;',
            'aria-label': `Remover correquisito ${id}`,
            onClick: () => {
              ui.form.correquisitos = ui.form.correquisitos.filter((x) => x !== id);
              renderChipsRequisitos();
              renderListaRequisitos();
            }
          }, '✕')
        )
      );
    }
  }

  function renderListaRequisitos() {
    limpar(listaReqsBox);
    const termo = normalizarBusca(ui.buscaReqs);
    const candidatas = disciplinas.filter((d) => {
      if (ui.idOriginal && d.id === ui.idOriginal) return false;
      if (!termo) return true;
      return `${normalizarBusca(d.id)} ${normalizarBusca(d.nome)}`.includes(termo);
    });

    if (!candidatas.length) {
      listaReqsBox.appendChild(el('p', { class: 'texto-suave' }, 'Nenhuma disciplina correspondente.'));
      return;
    }

    const tabela = el('table', { class: 'tabela' },
      el('thead', null,
        el('tr', null,
          el('th', null, 'Disciplina'),
          el('th', null, 'Pré-req.'),
          el('th', null, 'Correq.')
        )
      ),
      el('tbody', null,
        candidatas.slice(0, 60).map((d) => {
          const emPre = ui.form.prerequisitos.includes(d.id);
          const emCo = ui.form.correquisitos.includes(d.id);
          return el('tr', null,
            el('td', null, `${d.id} — ${d.nome}`),
            el('td', null,
              el('input', {
                type: 'checkbox',
                'aria-label': `${d.id} como pré-requisito`,
                checked: emPre,
                onChange: (e) => {
                  if (e.target.checked) {
                    if (!ui.form.prerequisitos.includes(d.id)) ui.form.prerequisitos.push(d.id);
                    ui.form.correquisitos = ui.form.correquisitos.filter((x) => x !== d.id);
                  } else {
                    ui.form.prerequisitos = ui.form.prerequisitos.filter((x) => x !== d.id);
                  }
                  renderChipsRequisitos();
                  renderListaRequisitos();
                }
              })
            ),
            el('td', null,
              el('input', {
                type: 'checkbox',
                'aria-label': `${d.id} como correquisito`,
                checked: emCo,
                onChange: (e) => {
                  if (e.target.checked) {
                    if (!ui.form.correquisitos.includes(d.id)) ui.form.correquisitos.push(d.id);
                    ui.form.prerequisitos = ui.form.prerequisitos.filter((x) => x !== d.id);
                  } else {
                    ui.form.correquisitos = ui.form.correquisitos.filter((x) => x !== d.id);
                  }
                  renderChipsRequisitos();
                  renderListaRequisitos();
                }
              })
            )
          );
        })
      )
    );
    listaReqsBox.appendChild(tabela);
  }
  renderChipsRequisitos();
  renderListaRequisitos();

  const perfisCampos = el('div', { class: 'subbloco pilha', style: 'gap: 0.5rem;' },
    el('strong', null, '2. Enquadramento por modalidade'),
    app.modalidades.map((m) => {
      const p = ui.form.perfis[m.id] || { aplica: false, tipo: 'optativa', semestreSugerido: '' };
      ui.form.perfis[m.id] = p;
      const semInput = el('input', {
        id: `mod-sem-${m.id}`,
        type: 'number',
        min: 1,
        max: LIMITES.semestreSugerido,
        step: 1,
        class: 'controle-input controle-input-numero',
        placeholder: 'Opcional',
        disabled: !p.aplica,
        value: p.semestreSugerido,
        onInput: (e) => { p.semestreSugerido = e.target.value; }
      });
      const selTipoMod = el('select', {
        id: `mod-tipo-${m.id}`,
        class: 'controle-select',
        onChange: (e) => {
          if (e.target.value === 'nao-aplica') {
            p.aplica = false;
            semInput.disabled = true;
          } else {
            p.aplica = true;
            p.tipo = e.target.value;
            semInput.disabled = false;
          }
        }
      },
      el('option', { value: 'obrigatoria', selected: p.aplica && p.tipo === 'obrigatoria' }, 'Obrigatória'),
      el('option', { value: 'optativa', selected: p.aplica && p.tipo === 'optativa' }, 'Optativa'),
      el('option', { value: 'nao-aplica', selected: !p.aplica }, 'Não se aplica')
      );
      return el('div', { class: 'horario-linha' },
        el('label', { for: `mod-tipo-${m.id}`, style: 'min-width: 110px; font-weight: 600;' }, m.nome),
        selTipoMod,
        el('label', { for: `mod-sem-${m.id}`, class: 'texto-suave' }, 'Semestre sugerido:'),
        semInput
      );
    })
  );

  const formulario = el('form', {
    class: 'painel pilha',
    onSubmit: (e) => {
      e.preventDefault();
      if (!ui.idOriginal && criadas.length >= LIMITES.materiasCriadas) {
        ui.erros = [{ campo: 'geral', mensagem: `Limite de ${LIMITES.materiasCriadas} matérias criadas atingido.` }];
        renderErros();
        return;
      }
      const candidato = montarCandidato(ui.form, app.modalidades);
      const errs = validarDisciplina(candidato, {
        catalogo: app.catalogo.disciplinas,
        idOriginal: ui.idOriginal,
        modalidades: app.dadosOficiais.modalidadeIds,
        exigirOferta: true
      });
      if (errs.length > 0) {
        ui.erros = errs;
        renderErros();
        return;
      }

      if (ui.idOriginal) {
        const pos = app.estado.materiasCriadas.findIndex((x) => x.id === ui.idOriginal);
        if (pos >= 0) app.estado.materiasCriadas[pos] = candidato;
        else app.estado.materiasCriadas.push(candidato);
        if (ui.idOriginal !== candidato.id) {
          atualizarReferenciasId(app.estado, ui.idOriginal, candidato.id);
        }
        app.notificar(`Matéria ${candidato.id} atualizada.`, 'sucesso');
      } else {
        app.estado.materiasCriadas.push(candidato);
        app.notificar(`Matéria ${candidato.id} criada e salva no navegador.`, 'sucesso');
      }

      ui.idOriginal = null;
      ui.form = criarRascunhoVazio(app.modalidades);
      ui.erros = [];
      app.salvar({ reconstruir: true });
    }
  },
  el('h2', null, ui.idOriginal ? `Editar matéria (${ui.idOriginal})` : 'Nova matéria'),
  errosEl,
  el('strong', { class: 'texto-suave' }, '1. Dados básicos'),
  el('div', { class: 'form-grade' },
    el('div', { class: 'campo-bloco' },
      el('label', { for: 'mat-id' }, 'Código (2–20 caracteres)'),
      el('input', {
        id: 'mat-id',
        type: 'text',
        class: 'controle-input',
        maxLength: 20,
        placeholder: 'Ex.: MAT901',
        value: ui.form.id,
        onInput: (e) => { ui.form.id = e.target.value; }
      })
    ),
    el('div', { class: 'campo-bloco' },
      el('label', { for: 'mat-nome' }, 'Nome da matéria'),
      el('input', {
        id: 'mat-nome',
        type: 'text',
        class: 'controle-input',
        maxLength: LIMITES.nome,
        placeholder: 'Ex.: Tópicos de Álgebra',
        value: ui.form.nome,
        onInput: (e) => { ui.form.nome = e.target.value; }
      })
    ),
    el('div', { class: 'campo-bloco' },
      el('label', { for: 'mat-creditos' }, 'Créditos'),
      el('input', {
        id: 'mat-creditos',
        type: 'number',
        min: 1,
        max: LIMITES.creditos,
        step: 1,
        class: 'controle-input',
        value: ui.form.creditos,
        onInput: (e) => { ui.form.creditos = e.target.value; }
      })
    ),
    el('div', { class: 'campo-bloco' },
      el('label', { for: 'mat-ch' }, 'Carga horária (h)'),
      el('input', {
        id: 'mat-ch',
        type: 'number',
        min: 1,
        max: LIMITES.cargaHoraria,
        step: 1,
        class: 'controle-input',
        value: ui.form.cargaHoraria,
        onInput: (e) => { ui.form.cargaHoraria = e.target.value; }
      })
    ),
    el('div', { class: 'campo-bloco' },
      el('label', { for: 'mat-oferta' }, 'Período de oferta'),
      el('select', {
        id: 'mat-oferta',
        class: 'controle-select',
        onChange: (e) => { ui.form.oferta = e.target.value; }
      },
      el('option', { value: '1', selected: ui.form.oferta === '1' }, '1º semestre'),
      el('option', { value: '2', selected: ui.form.oferta === '2' }, '2º semestre'),
      el('option', { value: 'ambos', selected: ui.form.oferta === 'ambos' }, '1º e 2º semestres')
      )
    ),
    el('div', { class: 'campo-bloco' },
      el('label', { for: 'mat-min-cred' }, 'Créditos mínimos exigidos'),
      el('input', {
        id: 'mat-min-cred',
        type: 'number',
        min: 0,
        max: LIMITES.creditosMinimos,
        step: 1,
        class: 'controle-input',
        value: ui.form.creditosMinimos,
        onInput: (e) => { ui.form.creditosMinimos = e.target.value; }
      })
    )
  ),
  perfisCampos,
  el('div', { class: 'pilha', style: 'gap: 0.5rem;' },
    el('div', { class: 'card-acoes' },
      el('strong', null, '3. Turmas e horários'),
      el('button', {
        type: 'button',
        class: 'btn btn-secundario btn-pequeno',
        disabled: ui.form.turmas.length >= LIMITES.turmas,
        onClick: () => {
          const prox = String.fromCharCode(65 + ui.form.turmas.length);
          ui.form.turmas.push({ id: prox, horarios: [{ dia: 'seg', inicio: '10:00', fim: '12:00' }] });
          renderTurmas();
        }
      }, '+ Adicionar turma')
    ),
    turmasBox
  ),
  el('div', { class: 'pilha', style: 'gap: 0.45rem;' },
    el('strong', null, '4. Pré-requisitos e correquisitos'),
    resumoChipsEl,
    el('input', {
      type: 'search',
      class: 'controle-input',
      placeholder: 'Filtrar matérias existentes para marcar requisitos...',
      value: ui.buscaReqs,
      'aria-label': 'Filtrar matérias para pré-requisitos e correquisitos',
      onInput: (e) => {
        ui.buscaReqs = e.target.value;
        renderListaRequisitos();
      }
    }),
    listaReqsBox
  ),
  el('div', { class: 'campo-bloco' },
    el('label', { for: 'mat-obs' }, 'Observação (opcional)'),
    el('input', {
      id: 'mat-obs',
      type: 'text',
      class: 'controle-input',
      maxLength: LIMITES.observacao,
      value: ui.form.observacao,
      onInput: (e) => { ui.form.observacao = e.target.value; }
    })
  ),
  el('div', { class: 'acoes-backup' },
    el('button', { type: 'submit', class: 'btn btn-primario' }, ui.idOriginal ? 'Salvar alterações' : 'Criar matéria'),
    ui.idOriginal
      ? el('button', {
          type: 'button',
          class: 'btn btn-secundario',
          onClick: () => {
            ui.idOriginal = null;
            ui.form = criarRascunhoVazio(app.modalidades);
            ui.erros = [];
            renderizarPagina(app);
          }
        }, 'Cancelar edição')
      : null
  )
  );

  // Lista de matérias criadas pelo aluno
  const painelCriadas = el('section', { class: 'painel pilha', 'aria-label': 'Matérias criadas neste navegador' },
    el('h2', null, `Suas matérias criadas (${criadas.length})`),
    criadas.length === 0
      ? el('p', { class: 'texto-suave' }, 'Nenhuma matéria criada por você ainda.')
      : el('ul', { class: 'lista-cards' },
          criadas.map((d) => {
            const deps = dependentesMapa.get(d.id) || [];
            const confirmando = ui.confirmarExclusao === d.id;
            const turmasTxt = d.turmas?.map((t) => `T.${t.id}: ${descreverTurma(t)}`).join(' | ') || 'Sem turma';

            return el('li', { class: 'card-disciplina' },
              el('div', { class: 'card-topo' },
                el('div', { class: 'card-titulo' },
                  el('strong', null, `${d.id} — ${d.nome}`),
                  el('div', { class: 'card-detalhes' }, `${d.creditos} cr (${d.cargaHoraria}h) • Oferta: ${rotuloOferta(d)}`),
                  el('div', { class: 'card-badges', style: 'margin-top: 0.25rem;' }, renderBadgesModalidades(d)),
                  el('div', { class: 'card-detalhes' }, turmasTxt),
                  d.prerequisitos?.length ? el('div', { class: 'card-detalhes' }, `Pré-req.: ${d.prerequisitos.join(', ')}`) : null,
                  d.correquisitos?.length ? el('div', { class: 'card-detalhes' }, `Correq.: ${d.correquisitos.join(', ')}`) : null
                ),
                el('div', { class: 'acoes-backup' },
                  el('button', {
                    type: 'button',
                    class: 'btn btn-pequeno',
                    onClick: () => {
                      ui.idOriginal = d.id;
                      ui.form = rascunhoDeDisciplina(d, app.modalidades);
                      ui.erros = [];
                      ui.confirmarExclusao = null;
                      renderizarPagina(app);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  }, 'Editar'),
                  el('button', {
                    type: 'button',
                    class: 'btn btn-perigo btn-pequeno',
                    onClick: () => {
                      ui.confirmarExclusao = d.id;
                      renderizarPagina(app);
                    }
                  }, 'Excluir')
                )
              ),
              confirmando
                ? el('div', { class: 'aviso-caixa aviso-aviso', role: 'alert' },
                    el('div', { class: 'aviso-conteudo' },
                      deps.length > 0
                        ? el('span', null, `Atenção: as disciplinas ${deps.map((x) => `${x} (${indice.get(x)?.nome || x})`).join(', ')} dependem de ${d.id}. Excluir removerá esse requisito delas, além de apagar ${d.id} do histórico e das grades salvas.`)
                        : el('span', null, `Confirmar exclusão de ${d.id} (${d.nome})? Ela também será removida do histórico e das grades salvas.`)
                    ),
                    el('div', { class: 'acoes-backup' },
                      el('button', {
                        type: 'button',
                        class: 'btn btn-perigo btn-pequeno',
                        onClick: () => {
                          app.estado.materiasCriadas = app.estado.materiasCriadas.filter((x) => x.id !== d.id);
                          removerReferenciasId(app.estado, d.id);
                          if (ui.idOriginal === d.id) {
                            ui.idOriginal = null;
                            ui.form = criarRascunhoVazio(app.modalidades);
                          }
                          ui.confirmarExclusao = null;
                          app.salvar({ reconstruir: true });
                          app.notificar(`Matéria ${d.id} excluída.`, 'sucesso');
                        }
                      }, 'Confirmar exclusão'),
                      el('button', {
                        type: 'button',
                        class: 'btn btn-secundario btn-pequeno',
                        onClick: () => {
                          ui.confirmarExclusao = null;
                          renderizarPagina(app);
                        }
                      }, 'Cancelar')
                    )
                  )
                : null
            );
          })
        )
  );

  // Catálogo oficial (somente leitura)
  const listaOficialEl = el('ul', { class: 'lista-cards' });
  function renderOficiais() {
    limpar(listaOficialEl);
    const termo = normalizarBusca(ui.buscaOficial);
    const itens = oficiais.filter((d) =>
      !termo || `${normalizarBusca(d.id)} ${normalizarBusca(d.nome)}`.includes(termo)
    );
    for (const d of itens) {
      listaOficialEl.appendChild(
        el('li', { class: 'card-disciplina' },
          el('div', { class: 'card-topo' },
            el('div', { class: 'card-titulo' },
              el('strong', null, `${d.id} — ${d.nome}`),
              el('div', { class: 'card-detalhes' }, `${d.creditos} cr (${d.cargaHoraria}h) • Oferta: ${rotuloOferta(d)}`)
            ),
            el('div', { class: 'card-badges' },
              renderBadgesModalidades(d),
              el('span', { class: 'badge' }, 'Oficial')
            )
          ),
          d.prerequisitos?.length ? el('div', { class: 'card-detalhes' }, `Pré-req.: ${d.prerequisitos.join(', ')}`) : null,
          d.turmas?.length ? el('div', { class: 'card-detalhes' }, d.turmas.map((t) => `T.${t.id}: ${descreverTurma(t)}`).join(' | ')) : null
        )
      );
    }
  }
  renderOficiais();

  const painelOficiais = el('section', { class: 'painel pilha', 'aria-label': 'Catálogo oficial de matérias' },
    el('h2', null, `Catálogo oficial do curso (${oficiais.length} — somente leitura)`),
    el('input', {
      type: 'search',
      class: 'controle-input',
      placeholder: 'Buscar no catálogo oficial por código ou nome...',
      value: ui.buscaOficial,
      'aria-label': 'Buscar no catálogo oficial',
      onInput: (e) => {
        ui.buscaOficial = e.target.value;
        renderOficiais();
      }
    }),
    el('div', { class: 'catalogo-scroll' }, listaOficialEl)
  );

  root.append(
    cab,
    avisoLocal,
    el('div', { class: 'layout-duas-colunas' },
      el('div', { class: 'pilha' }, formulario),
      el('div', { class: 'pilha' }, painelCriadas, painelOficiais)
    )
  );
}

iniciarAplicacao({
  paginaAtiva: 'materias',
  aoAtualizar: renderizarPagina
});
