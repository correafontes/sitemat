// Regras de grade horária: conflitos, requisitos, créditos. Sem dependência de DOM.

import { horariosConflitam, formatarHorario, formatarHorarios } from './tempo.js';
import { ofertadaNoPeriodo, rotuloOferta, temOferta } from './catalogo.js';

/* ------------------------------------------------------------------ */
/* Conflitos de horário                                                */
/* ------------------------------------------------------------------ */

/**
 * Pares de encontros que se sobrepõem entre duas turmas.
 * Exceção explícita: duas turmas com o mesmo `grupoAula` (aula conjunta, como
 * Geometria Analítica Plana e Espacial em 2027) não conflitam nos encontros idênticos.
 */
export function conflitosEntreTurmas(turmaA, turmaB) {
  const out = [];
  if (!turmaA || !turmaB) return out;
  for (const ha of turmaA.horarios ?? []) {
    for (const hb of turmaB.horarios ?? []) {
      if (!horariosConflitam(ha, hb)) continue;
      const conjunta =
        turmaA.grupoAula &&
        turmaA.grupoAula === turmaB.grupoAula &&
        ha.dia === hb.dia &&
        ha.inicio === hb.inicio &&
        ha.fim === hb.fim;
      if (conjunta) continue;
      out.push({ a: ha, b: hb });
    }
  }
  return out;
}

export function turmaPorId(disc, turmaId) {
  return (disc.turmas ?? []).find((t) => t.id === turmaId) ?? null;
}

/** Algum encontro da turma cai numa janela indisponível? */
export function turmaEmIndisponibilidade(turma, indisponibilidades) {
  for (const h of turma.horarios ?? []) {
    for (const i of indisponibilidades ?? []) {
      if (horariosConflitam(h, i)) return i;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Requisitos                                                          */
/* ------------------------------------------------------------------ */

/** Soma dos créditos das disciplinas concluídas (e "cursando", supondo aprovação). */
export function creditosConcluidos(indice, concluidas, cursando = new Set()) {
  let total = 0;
  const vistos = new Set();
  for (const conjunto of [concluidas, cursando]) {
    for (const id of conjunto) {
      if (vistos.has(id)) continue;
      vistos.add(id);
      total += indice.get(id)?.creditos ?? 0;
    }
  }
  return total;
}

/**
 * Avalia pré-requisitos, correquisitos e créditos mínimos de uma disciplina.
 *  - pré-requisito: precisa estar concluído (ou "cursando", supondo aprovação);
 *  - correquisito: pode estar concluído, "cursando" ou na mesma grade.
 *
 * @param {object} disc
 * @param {{indice:Map, concluidas:Set<string>, cursando:Set<string>}} ctx
 * @param {Set<string>} naGrade ids que estão na grade analisada
 */
export function avaliarRequisitos(disc, ctx, naGrade = new Set()) {
  const pendencias = [];
  const supostas = new Set();
  let supostaPorCreditos = false;
  for (const p of disc.prerequisitos ?? []) {
    if (ctx.concluidas.has(p)) continue;
    if (ctx.cursando.has(p)) {
      supostas.add(p);
      continue;
    }
    pendencias.push({ tipo: 'prerequisito', id: p, naMesmaGrade: naGrade.has(p) });
  }
  for (const c of disc.correquisitos ?? []) {
    if (ctx.concluidas.has(c)) continue;
    if (ctx.cursando.has(c)) {
      supostas.add(c);
      continue;
    }
    if (naGrade.has(c)) continue;
    pendencias.push({ tipo: 'correquisito', id: c });
  }
  const minimo = disc.creditosMinimos ?? 0;
  if (minimo > 0) {
    const atuais = creditosConcluidos(ctx.indice, ctx.concluidas, ctx.cursando);
    if (atuais < minimo) {
      pendencias.push({ tipo: 'creditos-minimos', necessarios: minimo, atuais, faltam: minimo - atuais });
    } else if (creditosConcluidos(ctx.indice, ctx.concluidas) < minimo) {
      supostaPorCreditos = true;
    }
  }
  return { pendencias, supostas, supostaPorCreditos };
}

function nomeDe(indice, id) {
  const d = indice.get(id);
  return d ? `${d.nome} (${d.id})` : id;
}

export function descreverPendencia(disc, pend, indice) {
  const alvo = nomeDe(indice, disc.id);
  if (pend.tipo === 'prerequisito') {
    const req = nomeDe(indice, pend.id);
    return pend.naMesmaGrade
      ? `Pré-requisito de ${alvo}: ${req} está na mesma grade, mas precisa estar concluída antes.`
      : `Pré-requisito não cumprido em ${alvo}: falta ${req}.`;
  }
  if (pend.tipo === 'correquisito') {
    return `Correquisito de ${alvo}: falta ${nomeDe(indice, pend.id)}, que precisa estar concluída ou na mesma grade.`;
  }
  return `Créditos mínimos em ${alvo}: exige ${pend.necessarios} créditos concluídos e você tem ${pend.atuais} (faltam ${pend.faltam}).`;
}

/* ------------------------------------------------------------------ */
/* Análise de uma grade                                                */
/* ------------------------------------------------------------------ */

/**
 * @param {object} p
 * @param {Map<string,object>} p.indice
 * @param {Array<{id:string, turmaId:string|null}>} p.selecao
 * @param {Set<string>} p.concluidas
 * @param {Set<string>} p.cursando
 * @param {Set<string>} [p.assumidas] ids supostos concluídos por uma rota do planejador
 * @param {number|null} [p.limiteCreditos]
 * @param {'1'|'2'|null} [p.periodo]
 * @returns {{avisos: Array, totais: {creditos:number, cargaHoraria:number, disciplinas:number}, porDisciplina: Map<string, Array>}}
 */
export function analisarGrade({
  indice,
  selecao,
  concluidas,
  cursando,
  assumidas = new Set(),
  limiteCreditos = null,
  periodo = null
}) {
  const avisos = [];
  const porDisciplina = new Map();
  const registrar = (aviso) => {
    avisos.push(aviso);
    for (const id of aviso.disciplinas) {
      if (!porDisciplina.has(id)) porDisciplina.set(id, []);
      porDisciplina.get(id).push(aviso);
    }
  };

  const efetivasConcluidas = new Set([...concluidas, ...assumidas]);
  const ctx = { indice, concluidas: efetivasConcluidas, cursando };

  // Remove duplicatas e ids desconhecidos.
  const itens = [];
  const vistos = new Set();
  for (const s of selecao) {
    if (vistos.has(s.id)) continue;
    vistos.add(s.id);
    const disc = indice.get(s.id);
    if (!disc) {
      registrar({
        tipo: 'disciplina-desconhecida',
        gravidade: 'erro',
        disciplinas: [],
        mensagem: `A matéria ${s.id} da grade não existe mais no catálogo (foi removida ou o código mudou).`
      });
      continue;
    }
    itens.push({ disc, turmaId: s.turmaId ?? null });
  }
  const naGrade = new Set(itens.map((i) => i.disc.id));

  // Turma de cada item.
  for (const item of itens) {
    const { disc } = item;
    if ((disc.turmas ?? []).length === 0) {
      item.turma = null;
      if (disc.horarioPendente) {
        registrar({
          tipo: 'sem-horario',
          gravidade: 'aviso',
          disciplinas: [disc.id],
          mensagem: `${nomeDe(indice, disc.id)}: horário ainda não publicado${disc.motivoSemHorario ? ` (${disc.motivoSemHorario})` : ''}. Não é possível verificar choques de horário desta matéria.`
        });
      } else {
        registrar({
          tipo: 'sem-oferta',
          gravidade: 'erro',
          disciplinas: [disc.id],
          mensagem: `${nomeDe(indice, disc.id)} não tem turma publicada na minuta de horários; não há como cursá-la com os dados atuais.`
        });
      }
      continue;
    }
    item.turma = turmaPorId(disc, item.turmaId);
    if (!item.turma) {
      registrar({
        tipo: 'turma-invalida',
        gravidade: 'erro',
        disciplinas: [disc.id],
        mensagem: `${nomeDe(indice, disc.id)}: a turma "${item.turmaId ?? '(nenhuma)'}" não existe. Escolha outra turma.`
      });
    }
  }

  // Já concluída / em andamento.
  for (const { disc } of itens) {
    if (concluidas.has(disc.id)) {
      registrar({
        tipo: 'ja-concluida',
        gravidade: 'erro',
        disciplinas: [disc.id],
        mensagem: `${nomeDe(indice, disc.id)} já foi concluída (consta no seu histórico).`
      });
    } else if (assumidas.has(disc.id)) {
      registrar({
        tipo: 'ja-concluida',
        gravidade: 'erro',
        disciplinas: [disc.id],
        mensagem: `${nomeDe(indice, disc.id)} é considerada concluída pela suposição do plano que originou esta grade.`
      });
    } else if (cursando.has(disc.id)) {
      registrar({
        tipo: 'ja-concluida',
        gravidade: 'erro',
        disciplinas: [disc.id],
        mensagem: `${nomeDe(indice, disc.id)} está marcada como "cursando". Supondo aprovação, ela já estaria concluída neste semestre.`
      });
    }
  }

  // Período de oferta.
  if (periodo) {
    for (const { disc } of itens) {
      if (!temOferta(disc)) continue;
      if (!ofertadaNoPeriodo(disc, periodo)) {
        registrar({
          tipo: 'oferta-periodo',
          gravidade: 'erro',
          disciplinas: [disc.id],
          mensagem: `${nomeDe(indice, disc.id)} é oferecida no ${rotuloOferta(disc)}, mas esta grade é do ${periodo}º semestre.`
        });
      }
    }
  }

  // Requisitos.
  const supostasGeral = new Map(); // id suposto -> ids que dependem dele
  const supostasPorCreditos = []; // disciplinas cujo creditosMinimos depende de matérias cursando
  for (const { disc } of itens) {
    const { pendencias, supostas, supostaPorCreditos } = avaliarRequisitos(disc, ctx, naGrade);
    for (const pend of pendencias) {
      const ids = [disc.id];
      if (pend.id && indice.has(pend.id) && naGrade.has(pend.id)) ids.push(pend.id);
      registrar({
        tipo: pend.tipo,
        gravidade: 'erro',
        disciplinas: ids,
        faltando: pend.id ?? null,
        mensagem: descreverPendencia(disc, pend, indice)
      });
    }
    for (const s of supostas) {
      if (!supostasGeral.has(s)) supostasGeral.set(s, []);
      supostasGeral.get(s).push(disc.id);
    }
    if (supostaPorCreditos) {
      supostasPorCreditos.push(disc);
    }
  }
  if (supostasGeral.size > 0 || supostasPorCreditos.length > 0) {
    const partes = [...supostasGeral.entries()].map(
      ([id, deps]) => `${nomeDe(indice, id)} (requisito de ${deps.map((d) => nomeDe(indice, d)).join(', ')})`
    );
    if (supostasPorCreditos.length > 0) {
      const emAndamento = [...cursando].filter((id) => !efetivasConcluidas.has(id) && indice.has(id)).map((id) => nomeDe(indice, id));
      const depsCred = supostasPorCreditos.map((d) => `${nomeDe(indice, d.id)} (exige ${d.creditosMinimos} cr)`).join(', ');
      partes.push(`créditos das matérias em andamento (${emAndamento.join(', ')}) para atingir o mínimo de ${depsCred}`);
    }
    registrar({
      tipo: 'suposicao-aprovacao',
      gravidade: 'info',
      disciplinas: [],
      mensagem: `Supondo aprovação nas matérias marcadas como "cursando": ${partes.join('; ')}. Se houver reprovação, esta grade deixa de valer.`
    });
  }
  if (assumidas.size > 0) {
    registrar({
      tipo: 'suposicao-plano',
      gravidade: 'info',
      disciplinas: [],
      mensagem: `Esta grade vem de uma rota do planejador e supõe concluídas ${assumidas.size} matéria(s) dos semestres anteriores da rota.`
    });
  }

  // Conflitos de horário (todos os pares).
  for (let i = 0; i < itens.length; i++) {
    for (let j = i + 1; j < itens.length; j++) {
      const A = itens[i];
      const B = itens[j];
      if (!A.turma || !B.turma) continue;
      const conflitos = conflitosEntreTurmas(A.turma, B.turma);
      if (conflitos.length === 0) continue;
      const detalhe = conflitos
        .map((c) => `${formatarHorario(c.a)} sobrepõe ${formatarHorario(c.b)}`)
        .join('; ');
      registrar({
        tipo: 'conflito-horario',
        gravidade: 'erro',
        disciplinas: [A.disc.id, B.disc.id],
        mensagem: `Choque de horário entre ${nomeDe(indice, A.disc.id)} e ${nomeDe(indice, B.disc.id)}: ${detalhe}.`
      });
    }
  }

  // Créditos.
  const tot = { creditos: 0, cargaHoraria: 0, disciplinas: itens.length };
  for (const { disc } of itens) {
    tot.creditos += disc.creditos;
    tot.cargaHoraria += disc.cargaHoraria;
  }
  if (limiteCreditos != null && tot.creditos > limiteCreditos) {
    registrar({
      tipo: 'excesso-creditos',
      gravidade: 'erro',
      disciplinas: itens.map((i) => i.disc.id),
      mensagem: `Excesso de créditos: a grade tem ${tot.creditos} créditos e o limite é ${limiteCreditos} (excede em ${tot.creditos - limiteCreditos}).`
    });
  }

  return { avisos, totais: tot, porDisciplina };
}

/* ------------------------------------------------------------------ */
/* Situação de uma disciplina (para listas, filtros e selos)           */
/* ------------------------------------------------------------------ */

/**
 * Estado de uma disciplina frente ao histórico:
 *  - 'concluida' | 'cursando' | 'na-grade' | 'disponivel' | 'bloqueada'
 * "disponivel" = requisitos cumpridos (cursando conta como aprovada).
 * Correquisitos ainda não cumpridos não bloqueiam se o correquisito também puder ser cursado agora.
 */
export function situacaoDisciplina(disc, ctx, naGrade = new Set(), visitados = new Set()) {
  if (ctx.concluidas.has(disc.id)) return { estado: 'concluida', pendencias: [] };
  if (ctx.cursando.has(disc.id)) return { estado: 'cursando', pendencias: [] };
  const { pendencias, supostas, supostaPorCreditos } = avaliarRequisitos(disc, ctx, naGrade);
  const novosVisitados = new Set([...visitados, disc.id]);
  const reais = [];
  for (const p of pendencias) {
    if (p.tipo !== 'correquisito') {
      reais.push(p);
      continue;
    }
    const co = ctx.indice.get(p.id);
    if (!co) {
      reais.push(p);
      continue;
    }
    if (novosVisitados.has(co.id)) continue;
    const sitCo = situacaoDisciplina(co, ctx, naGrade, novosVisitados);
    if (sitCo.estado === 'bloqueada') {
      reais.push(p);
    }
  }
  if (reais.length > 0) return { estado: 'bloqueada', pendencias: reais, supostas, supostaPorCreditos };
  return { estado: naGrade.has(disc.id) ? 'na-grade' : 'disponivel', pendencias: [], supostas, supostaPorCreditos };
}

/**
 * Indica se uma disciplina pode ser cursada no período especificado (para o filtro "só as que posso cursar").
 * Exige que esteja disponível, seja ofertada no período e que todo correquisito ainda pendente também
 * esteja ofertado no mesmo período (e disponível).
 */
export function podeCursarNoPeriodo(disc, ctx, naGrade = new Set(), periodo = null, visitados = new Set()) {
  if (ctx.concluidas.has(disc.id) || ctx.cursando.has(disc.id)) return false;
  if (periodo && !ofertadaNoPeriodo(disc, periodo)) return false;
  if (visitados.has(disc.id)) return true;
  const sit = situacaoDisciplina(disc, ctx, naGrade);
  if (sit.estado !== 'disponivel' && sit.estado !== 'na-grade') return false;
  const proxVis = new Set([...visitados, disc.id]);
  for (const c of disc.correquisitos ?? []) {
    if (ctx.concluidas.has(c) || ctx.cursando.has(c) || naGrade.has(c)) continue;
    const co = ctx.indice.get(c);
    if (!co) return false;
    if (!podeCursarNoPeriodo(co, ctx, naGrade, periodo, proxVis)) return false;
  }
  return true;
}

/** Uma turma cabe nos horários livres da grade (sem choque com nenhuma outra matéria)? */
export function turmaCabeNaGrade(disc, turma, itensGrade, indice) {
  for (const item of itensGrade) {
    if (item.id === disc.id) continue;
    const outra = indice.get(item.id);
    if (!outra) continue;
    const t = turmaPorId(outra, item.turmaId);
    if (!t) continue;
    if (conflitosEntreTurmas(turma, t).length > 0) return false;
  }
  return true;
}

export function descreverTurma(turma) {
  return turma ? formatarHorarios(turma.horarios) : 'sem horário publicado';
}
