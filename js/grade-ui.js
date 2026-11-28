import { DIAS, NOMES_DIA, ABREV_DIA, paraMinutos, deMinutos, horariosConflitam } from './core/tempo.js';
import { turmaPorId } from './core/regras.js';
import { el, limpar } from './dom.js';

/**
 * Paleta acessível (12 cores distintas e de alto contraste com texto escuro/borda).
 * Compartilhada entre a grade na tela e a exportação em PDF.
 */
export const PALETA_CORES = [
  { fundo: '#DBEAFE', borda: '#2563EB', texto: '#1E3A8A' },
  { fundo: '#DCFCE7', borda: '#16A34A', texto: '#14532D' },
  { fundo: '#FEF3C7', borda: '#D97706', texto: '#78350F' },
  { fundo: '#FCE7F3', borda: '#DB2777', texto: '#831843' },
  { fundo: '#EDE9FE', borda: '#7C3AED', texto: '#4C1D95' },
  { fundo: '#CFFAFE', borda: '#0891B2', texto: '#164E63' },
  { fundo: '#FFE4E6', borda: '#E11D48', texto: '#881337' },
  { fundo: '#ECFCCB', borda: '#65A30D', texto: '#365314' },
  { fundo: '#FFEDD5', borda: '#EA580C', texto: '#7C2D12' },
  { fundo: '#E0E7FF', borda: '#4F46E5', texto: '#312E81' },
  { fundo: '#CCFBF1', borda: '#0D9488', texto: '#134E4A' },
  { fundo: '#F3E8FF', borda: '#9333EA', texto: '#581C87' }
];

export function corDaDisciplina(id, ordemIds = []) {
  const idx = ordemIds.indexOf(id);
  if (idx >= 0) {
    return PALETA_CORES[idx % PALETA_CORES.length];
  }
  let hash = 0;
  for (let i = 0; i < String(id).length; i++) {
    hash = ((hash << 5) - hash + String(id).charCodeAt(i)) | 0;
  }
  return PALETA_CORES[Math.abs(hash) % PALETA_CORES.length];
}

export function mapaCoresGrade(selecao) {
  const ordem = selecao.map((s) => s.id);
  const mapa = new Map();
  for (let i = 0; i < ordem.length; i++) {
    mapa.set(ordem[i], PALETA_CORES[i % PALETA_CORES.length]);
  }
  return mapa;
}

/**
 * Calcula faixa horária dinâmica (mínimo 08:00–18:00, expandindo para aulas fora dela)
 * e colunas de dias (Sábado só aparece se houver aula ou indisponibilidade nele).
 */
export function extrairEventosEDimensoes(selecao, indice, blocosExtras = []) {
  const eventos = [];
  let minMin = 8 * 60;
  let maxMin = 18 * 60;
  let usaSabado = false;

  for (const item of selecao) {
    const disc = indice.get(item.id);
    if (!disc) continue;
    const turma = turmaPorId(disc, item.turmaId) || disc.turmas?.[0] || null;
    if (!turma || !Array.isArray(turma.horarios)) continue;

    for (const h of turma.horarios) {
      const ini = paraMinutos(h.inicio);
      const fim = paraMinutos(h.fim);
      if (ini === null || fim === null || fim <= ini) continue;
      if (h.dia === 'sab') usaSabado = true;
      if (ini < minMin) minMin = Math.floor(ini / 60) * 60;
      if (fim > maxMin) maxMin = Math.ceil(fim / 60) * 60;
      eventos.push({
        id: disc.id,
        nome: disc.nome,
        turmaId: turma.id,
        grupoAula: turma.grupoAula || null,
        dia: h.dia,
        inicio: h.inicio,
        fim: h.fim,
        iniMin: ini,
        fimMin: fim
      });
    }
  }

  for (const ex of blocosExtras) {
    const ini = paraMinutos(ex.inicio);
    const fim = paraMinutos(ex.fim);
    if (ini === null || fim === null) continue;
    if (ex.dia === 'sab') usaSabado = true;
    if (ini < minMin) minMin = Math.floor(ini / 60) * 60;
    if (fim > maxMin) maxMin = Math.ceil(fim / 60) * 60;
  }

  // Marca eventos em conflito (considerando exceção grupoAula)
  const conflitos = new Set();
  for (let i = 0; i < eventos.length; i++) {
    for (let j = i + 1; j < eventos.length; j++) {
      const a = eventos[i];
      const b = eventos[j];
      if (a.id === b.id) continue;
      if (a.grupoAula && b.grupoAula && a.grupoAula === b.grupoAula) continue;
      if (horariosConflitam(a, b)) {
        conflitos.add(i);
        conflitos.add(j);
      }
    }
  }

  // Agrupa por dia e atribui colunas lado a lado para eventos sobrepostos no mesmo dia
  const dias = usaSabado ? [...DIAS] : DIAS.filter((d) => d !== 'sab');
  const porDia = new Map(dias.map((d) => [d, []]));

  eventos.forEach((ev, idx) => {
    const lista = porDia.get(ev.dia);
    if (lista) lista.push({ ...ev, emChoque: conflitos.has(idx) });
  });

  for (const lista of porDia.values()) {
    lista.sort((a, b) => a.iniMin - b.iniMin || a.fimMin - b.fimMin || a.id.localeCompare(b.id));
    alocarSubcolunas(lista);
  }

  return {
    dias,
    inicioMin: Math.max(0, minMin),
    fimMin: Math.min(24 * 60, maxMin),
    porDia,
    eventos
  };
}

function alocarSubcolunas(lista) {
  if (!lista.length) return;
  let grupo = [];
  let maxFimGrupo = -1;

  const fecharGrupo = () => {
    if (!grupo.length) return;
    const colsFim = [];
    for (const ev of grupo) {
      let col = colsFim.findIndex((fimCol) => fimCol <= ev.iniMin);
      if (col === -1) {
        col = colsFim.length;
        colsFim.push(ev.fimMin);
      } else {
        colsFim[col] = ev.fimMin;
      }
      ev.subCol = col;
    }
    const totalCols = Math.max(1, colsFim.length);
    for (const ev of grupo) {
      ev.totalSubCols = totalCols;
    }
    grupo = [];
  };

  for (const ev of lista) {
    if (grupo.length > 0 && ev.iniMin >= maxFimGrupo) {
      fecharGrupo();
      maxFimGrupo = -1;
    }
    grupo.push(ev);
    if (ev.fimMin > maxFimGrupo) maxFimGrupo = ev.fimMin;
  }
  fecharGrupo();
}

/**
 * Renderiza grade semanal interativa:
 * - Desktop (>= 760px): grade semanal por hora
 * - Mobile (< 760px): seletor de dia ou lista completa (via CSS + controles acessíveis)
 */
export function renderizarGradeSemanal(container, {
  selecao,
  indice,
  analise = null,
  aoFocarDisciplina = null,
  estadoUi = null
}) {
  limpar(container);
  const { dias, inicioMin, fimMin, porDia, eventos } = extrairEventosEDimensoes(selecao, indice);
  const cores = mapaCoresGrade(selecao);

  if (!selecao.length) {
    container.appendChild(
      el('div', { class: 'grade-vazia' },
        el('p', null, 'Nenhuma matéria na grade ainda.'),
        el('p', { class: 'texto-suave' }, 'Use o catálogo ao lado para adicionar disciplinas ou carregue uma grade salva.')
      )
    );
    return;
  }

  if (!eventos.length) {
    container.appendChild(
      el('div', { class: 'grade-vazia' },
        el('p', null, 'As matérias selecionadas ainda não têm horários definidos na tabela semanal.'),
        el('p', { class: 'texto-suave' }, 'Verifique os avisos e a lista de matérias abaixo.')
      )
    );
    return;
  }

  // Estado persistente da visualização mobile (abas por dia vs lista completa)
  const ui = estadoUi || {};
  if (!ui.modoMobile) ui.modoMobile = 'dias';
  if (!ui.diaAtivo || !dias.includes(ui.diaAtivo)) {
    const primeiroComAula = dias.find((d) => (porDia.get(d)?.length || 0) > 0);
    ui.diaAtivo = primeiroComAula || dias[0];
  }

  // Visão Desktop (grade semanal proporcional em horas)
  const totalHoras = Math.max(1, Math.round((fimMin - inicioMin) / 60));
  const alturaHoraPx = 46;
  const alturaTotalPx = totalHoras * alturaHoraPx;

  const cabecalhoDias = el('div', { class: 'grade-cabecalho', style: `--num-dias: ${dias.length};` },
    el('div', { class: 'grade-canto-hora', 'aria-hidden': 'true' }, 'Hora'),
    dias.map((d) => {
      const temChoque = porDia.get(d).some((ev) => ev.emChoque);
      return el('div', { class: `grade-dia-titulo${temChoque ? ' tem-choque' : ''}` },
        el('span', null, ABREV_DIA[d]),
        temChoque ? el('span', { class: 'badge badge-erro', title: 'Há choque de horário neste dia' }, '⚠') : null
      );
    })
  );

  const colunaHoras = el('div', { class: 'grade-horas', style: `height: ${alturaTotalPx}px;` });
  for (let m = inicioMin; m < fimMin; m += 60) {
    const topoPct = ((m - inicioMin) / (fimMin - inicioMin)) * 100;
    colunaHoras.appendChild(
      el('div', { class: 'grade-hora-rotulo', style: `top: ${topoPct}%;` }, deMinutos(m))
    );
  }

  const colunasDias = dias.map((d) => {
    const col = el('div', { class: 'grade-dia-coluna', style: `height: ${alturaTotalPx}px;` });
    for (let m = inicioMin; m < fimMin; m += 60) {
      const topoPct = ((m - inicioMin) / (fimMin - inicioMin)) * 100;
      col.appendChild(el('div', { class: 'grade-linha-hora', style: `top: ${topoPct}%;` }));
    }

    for (const ev of porDia.get(d)) {
      const cor = cores.get(ev.id) || PALETA_CORES[0];
      const topPct = ((ev.iniMin - inicioMin) / (fimMin - inicioMin)) * 100;
      const heightPct = ((ev.fimMin - ev.iniMin) / (fimMin - inicioMin)) * 100;
      const widthPct = 100 / ev.totalSubCols;
      const leftPct = ev.subCol * widthPct;
      const infoDisc = analise?.porDisciplina?.get(ev.id);
      const temPendencia = infoDisc?.avisos?.some((a) => a.gravidade === 'erro' && a.tipo !== 'conflito-horario');

      const bloco = el('button', {
        type: 'button',
        class: `grade-bloco${ev.emChoque ? ' em-choque' : ''}${temPendencia ? ' com-pendencia' : ''}`,
        style: `top: ${topPct}%; height: ${heightPct}%; left: ${leftPct}%; width: ${widthPct}%; background: ${cor.fundo}; border-color: ${ev.emChoque ? '#DC2626' : cor.borda}; color: ${cor.texto};`,
        title: `${ev.id} — ${ev.nome} (Turma ${ev.turmaId}, ${ABREV_DIA[ev.dia]} ${ev.inicio}–${ev.fim})${ev.emChoque ? ' — CHOQUE DE HORÁRIO' : ''}`,
        onClick: () => aoFocarDisciplina?.(ev.id)
      },
      el('span', { class: 'bloco-topo' },
        el('strong', null, ev.id),
        el('span', { class: 'bloco-turma' }, `T.${ev.turmaId}`)
      ),
      el('span', { class: 'bloco-nome' }, ev.nome),
      el('span', { class: 'bloco-hora' }, `${ev.inicio}–${ev.fim}`),
      ev.emChoque ? el('span', { class: 'bloco-choque-tag' }, '⚠ Choque') : null
      );
      col.appendChild(bloco);
    }
    return col;
  });

  const visaoDesktop = el('div', { class: 'grade-desktop' },
    cabecalhoDias,
    el('div', { class: 'grade-corpo', style: `--num-dias: ${dias.length};` },
      colunaHoras,
      colunasDias
    )
  );

  // Visão Mobile (< 760px): abas por dia OU lista completa sem rolagem horizontal
  const areaMobile = el('div', { class: 'grade-mobile' });
  const renderMobile = () => {
    limpar(areaMobile);

    const barraModo = el('div', { class: 'mobile-controles' },
      el('div', { class: 'btn-grupo', role: 'group', 'aria-label': 'Modo de visualização no celular' },
        el('button', {
          type: 'button',
          class: `btn-seg${ui.modoMobile === 'dias' ? ' ativo' : ''}`,
          'aria-pressed': String(ui.modoMobile === 'dias'),
          onClick: () => { ui.modoMobile = 'dias'; renderMobile(); }
        }, 'Por dia'),
        el('button', {
          type: 'button',
          class: `btn-seg${ui.modoMobile === 'lista' ? ' ativo' : ''}`,
          'aria-pressed': String(ui.modoMobile === 'lista'),
          onClick: () => { ui.modoMobile = 'lista'; renderMobile(); }
        }, 'Semana inteira')
      )
    );
    areaMobile.appendChild(barraModo);

    if (ui.modoMobile === 'dias') {
      const abas = el('div', { class: 'dias-abas', role: 'tablist', 'aria-label': 'Dias da semana' },
        dias.map((d) => {
          const listaDia = porDia.get(d);
          const choqueDia = listaDia.some((ev) => ev.emChoque);
          return el('button', {
            type: 'button',
            role: 'tab',
            class: `dia-aba${ui.diaAtivo === d ? ' ativo' : ''}${choqueDia ? ' tem-choque' : ''}`,
            'aria-selected': String(ui.diaAtivo === d),
            onClick: () => { ui.diaAtivo = d; renderMobile(); }
          },
          el('span', null, ABREV_DIA[d]),
          el('span', { class: 'dia-qtd' }, ` (${listaDia.length})${choqueDia ? ' ⚠' : ''}`)
          );
        })
      );
      areaMobile.appendChild(abas);
      areaMobile.appendChild(renderListaDiaMobile(ui.diaAtivo, porDia.get(ui.diaAtivo), cores, aoFocarDisciplina));
    } else {
      const grupos = el('div', { class: 'mobile-semana-lista' });
      for (const d of dias) {
        const listaDia = porDia.get(d);
        if (!listaDia.length) continue;
        grupos.appendChild(
          el('div', { class: 'mobile-dia-bloco' },
            el('h4', { class: 'mobile-dia-subtitulo' }, NOMES_DIA[d]),
            renderListaDiaMobile(d, listaDia, cores, aoFocarDisciplina)
          )
        );
      }
      areaMobile.appendChild(grupos);
    }
  };
  renderMobile();

  container.append(visaoDesktop, areaMobile);
}

function renderListaDiaMobile(dia, lista, cores, aoFocarDisciplina) {
  if (!lista || !lista.length) {
    return el('p', { class: 'texto-suave mobile-vazio' }, `Nenhuma aula em ${NOMES_DIA[dia]}.`);
  }
  return el('ul', { class: 'mobile-aulas-lista' },
    lista.map((ev) => {
      const cor = cores.get(ev.id) || PALETA_CORES[0];
      return el('li', null,
        el('button', {
          type: 'button',
          class: `mobile-aula-card${ev.emChoque ? ' em-choque' : ''}`,
          style: `border-left: 6px solid ${ev.emChoque ? '#DC2626' : cor.borda}; background: ${cor.fundo}; color: ${cor.texto};`,
          onClick: () => aoFocarDisciplina?.(ev.id)
        },
        el('div', { class: 'mobile-aula-linha1' },
          el('span', { class: 'mobile-aula-hora' }, `${ev.inicio}–${ev.fim}`),
          ev.emChoque ? el('span', { class: 'badge badge-erro' }, '⚠ Choque de horário') : null
        ),
        el('div', { class: 'mobile-aula-linha2' },
          el('strong', null, `${ev.id} — ${ev.nome}`),
          el('span', { class: 'texto-suave' }, ` (Turma ${ev.turmaId})`)
        )
        )
      );
    })
  );
}
