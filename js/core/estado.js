// Estado do aluno (localStorage), backup e importação. Sem dependência de DOM:
// o acesso ao localStorage fica em js/armazenamento.js.

import { LIMITES, RX_ID, validarDisciplina } from './validacao.js';

export const VERSAO_ESTADO = 1;
export const TIPO_BACKUP = 'sitemat-backup';
export const TAMANHO_MAXIMO_BACKUP = 2 * 1024 * 1024; // 2 MB

export function estadoInicial() {
  return {
    versao: VERSAO_ESTADO,
    aluno: { modalidade: null, limiteCreditos: null, atividadesHoras: 0 },
    materiasCriadas: [],
    historico: {},
    grades: [],
    rascunho: { selecao: [], periodo: '1', suposicoes: [], origem: null }
  };
}

/** Converte versões antigas do estado para a atual. Hoje só existe a versão 1. */
export function migrar(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, erro: 'Os dados não são um objeto JSON.' };
  const v = obj.versao;
  if (!Number.isInteger(v) || v < 1) return { ok: false, erro: 'Os dados não têm um número de versão válido.' };
  if (v > VERSAO_ESTADO) {
    return { ok: false, erro: `Os dados são da versão ${v}, mais nova que a deste site (${VERSAO_ESTADO}). Atualize o site antes de importar.` };
  }
  // Futuras migrações: if (v === 1) { obj = migrar1para2(obj); }
  return { ok: true, dados: obj };
}

const rxIdCurto = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function textoCurto(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function limparSelecao(lista, erros, onde) {
  const out = [];
  if (!Array.isArray(lista)) {
    erros.push(`${onde}: lista de matérias inválida.`);
    return out;
  }
  const vistos = new Set();
  for (const s of lista.slice(0, 80)) {
    if (!s || typeof s.id !== 'string' || !rxIdCurto.test(s.id)) {
      erros.push(`${onde}: matéria com código inválido.`);
      continue;
    }
    if (vistos.has(s.id)) continue;
    vistos.add(s.id);
    const t = s.turmaId == null ? null : textoCurto(s.turmaId, 12);
    out.push({ id: s.id, turmaId: t });
  }
  return out;
}

/**
 * Valida e higieniza um estado. Nunca devolve campos desconhecidos.
 *
 * @param {object} bruto
 * @param {object} ctx { oficiais: Array, modalidades: string[] }
 * @param {boolean} estrito true na importação: qualquer problema recusa o arquivo.
 * @returns {{ok:boolean, estado:object, erros:string[], descartadas:string[]}}
 */
export function higienizarEstado(bruto, ctx, estrito) {
  const erros = [];
  const descartadas = [];
  const estado = estadoInicial();
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
    return { ok: false, estado, erros: ['Os dados do aluno não são um objeto.'], descartadas };
  }

  // Aluno
  const a = bruto.aluno ?? {};
  if (a.modalidade != null) {
    const modPermitida = typeof a.modalidade === 'string' && (
      ctx.modalidades.includes(a.modalidade) || (a.modalidade === 'ambas' && ctx.modalidades.length >= 2)
    );
    if (modPermitida) estado.aluno.modalidade = a.modalidade;
    else erros.push('Modalidade desconhecida.');
  }
  if (a.limiteCreditos != null) {
    if (Number.isInteger(a.limiteCreditos) && a.limiteCreditos >= 1 && a.limiteCreditos <= 100) estado.aluno.limiteCreditos = a.limiteCreditos;
    else erros.push('Limite de créditos inválido.');
  }
  if (a.atividadesHoras != null) {
    if (Number.isInteger(a.atividadesHoras) && a.atividadesHoras >= 0 && a.atividadesHoras <= 5000) estado.aluno.atividadesHoras = a.atividadesHoras;
    else erros.push('Horas de atividades complementares inválidas.');
  }

  // Matérias criadas (validação em 2 passos: 1) campos básicos e unicidade; 2) referências e ciclos contra o catálogo completo)
  const criadas = bruto.materiasCriadas ?? [];
  if (!Array.isArray(criadas)) {
    erros.push('Lista de matérias criadas inválida.');
  } else {
    if (criadas.length > LIMITES.materiasCriadas) erros.push(`Há mais de ${LIMITES.materiasCriadas} matérias criadas.`);
    const candidatas = [];
    const idsCandidatos = new Set();
    for (const d of criadas.slice(0, LIMITES.materiasCriadas)) {
      const limpa = limparDisciplina(d);
      const catalogoParcial = [...ctx.oficiais, ...candidatas];
      const es = validarDisciplina(limpa, { catalogo: catalogoParcial, modalidades: ctx.modalidades });
      const errosBasicos = es.filter((e) => e.campo !== 'prerequisitos' && e.campo !== 'correquisitos');
      const soDuplicataOficial =
        !estrito &&
        errosBasicos.length > 0 &&
        errosBasicos.every((e) => e.campo === 'id') &&
        ctx.oficiais.some((o) => o.id.toLowerCase() === String(limpa.id).toLowerCase());
      if (errosBasicos.length === 0 || (soDuplicataOficial && !idsCandidatos.has(String(limpa.id).toLowerCase()))) {
        candidatas.push(limpa);
        if (typeof limpa.id === 'string') idsCandidatos.add(limpa.id.toLowerCase());
      } else {
        const rotulo = typeof d?.id === 'string' ? d.id : '?';
        const msg = `Matéria criada ${rotulo}: ${errosBasicos.map((e) => e.mensagem).join(' ')}`;
        if (estrito) erros.push(msg);
        else descartadas.push(msg);
      }
    }

    const aceitas = [];
    const catalogoCompleto = [...ctx.oficiais, ...candidatas];
    for (const limpa of candidatas) {
      const es = validarDisciplina(limpa, {
        catalogo: catalogoCompleto,
        idOriginal: limpa.id,
        modalidades: ctx.modalidades
      });
      const errosReq = es.filter((e) => e.campo === 'prerequisitos' || e.campo === 'correquisitos');
      if (errosReq.length === 0) {
        aceitas.push(limpa);
      } else {
        const msg = `Matéria criada ${limpa.id}: ${errosReq.map((e) => e.mensagem).join(' ')}`;
        if (estrito) erros.push(msg);
        else descartadas.push(msg);
      }
    }
    estado.materiasCriadas = aceitas;
  }

  // Histórico
  const h = bruto.historico ?? {};
  if (typeof h !== 'object' || Array.isArray(h)) {
    erros.push('Histórico inválido.');
  } else {
    const chaves = Object.keys(h);
    if (chaves.length > 1000) erros.push('Histórico grande demais.');
    for (const id of chaves.slice(0, 1000)) {
      if (!rxIdCurto.test(id) && !RX_ID.test(id)) {
        erros.push(`Histórico: código inválido (${id.slice(0, 30)}).`);
        continue;
      }
      if (h[id] === 'concluida' || h[id] === 'cursando') estado.historico[id] = h[id];
      else erros.push(`Histórico: situação inválida em ${id}.`);
    }
  }

  // Grades salvas
  const g = bruto.grades ?? [];
  if (!Array.isArray(g)) {
    erros.push('Lista de grades salvas inválida.');
  } else {
    if (g.length > LIMITES.gradesSalvas) erros.push(`Há mais de ${LIMITES.gradesSalvas} grades salvas.`);
    const ids = new Set();
    for (const gr of g.slice(0, LIMITES.gradesSalvas)) {
      if (!gr || typeof gr !== 'object') {
        erros.push('Grade salva inválida.');
        continue;
      }
      let id = textoCurto(gr.id, 40);
      if (!rxIdCurto.test(id) || ids.has(id)) id = 'g' + Math.random().toString(36).slice(2, 10);
      ids.add(id);
      const nome = textoCurto(gr.nome, LIMITES.nomeGrade).trim() || 'Grade sem nome';
      estado.grades.push({
        id,
        nome,
        criadaEm: textoCurto(gr.criadaEm, 40),
        periodo: gr.periodo === '2' ? '2' : '1',
        selecao: limparSelecao(gr.selecao, erros, `Grade "${nome}"`),
        suposicoes: Array.isArray(gr.suposicoes) ? gr.suposicoes.filter((x) => typeof x === 'string' && rxIdCurto.test(x)).slice(0, 200) : []
      });
    }
  }

  // Rascunho do montador
  const r = bruto.rascunho ?? {};
  if (typeof r === 'object' && !Array.isArray(r)) {
    estado.rascunho = {
      selecao: limparSelecao(r.selecao ?? [], erros, 'Grade atual'),
      periodo: r.periodo === '2' ? '2' : '1',
      suposicoes: Array.isArray(r.suposicoes) ? r.suposicoes.filter((x) => typeof x === 'string' && rxIdCurto.test(x)).slice(0, 200) : [],
      origem: typeof r.origem === 'string' ? r.origem.slice(0, 120) : null
    };
  } else {
    erros.push('Grade atual inválida.');
  }

  const ok = estrito ? erros.length === 0 : true;
  return { ok, estado, erros, descartadas };
}

/** Mantém só os campos conhecidos de uma disciplina criada. */
export function limparDisciplina(d) {
  if (!d || typeof d !== 'object') return d;
  const out = {
    id: d.id,
    nome: typeof d.nome === 'string' ? d.nome.trim() : d.nome,
    creditos: d.creditos,
    cargaHoraria: d.cargaHoraria,
    categoria: 'regular',
    perfis: {},
    prerequisitos: Array.isArray(d.prerequisitos) ? [...d.prerequisitos] : d.prerequisitos,
    correquisitos: Array.isArray(d.correquisitos) ? [...d.correquisitos] : d.correquisitos,
    creditosMinimos: d.creditosMinimos ?? 0,
    oferta: d.oferta ?? null,
    turmas: Array.isArray(d.turmas)
      ? d.turmas.map((t) => ({
          id: t?.id,
          horarios: Array.isArray(t?.horarios) ? t.horarios.map((h) => ({ dia: h?.dia, inicio: h?.inicio, fim: h?.fim })) : t?.horarios
        }))
      : d.turmas
  };
  if (d.perfis && typeof d.perfis === 'object' && !Array.isArray(d.perfis)) {
    for (const [mod, p] of Object.entries(d.perfis)) {
      out.perfis[mod] = p && typeof p === 'object' ? { tipo: p.tipo, semestreSugerido: p.semestreSugerido ?? null } : p;
    }
  } else {
    out.perfis = d.perfis;
  }
  if (typeof d.observacao === 'string' && d.observacao.trim()) out.observacao = d.observacao.trim();
  return out;
}

export function criarBackup(estado, curso, agora = new Date()) {
  return {
    tipo: TIPO_BACKUP,
    versao: VERSAO_ESTADO,
    exportadoEm: agora.toISOString(),
    curso: { nome: curso?.curso ?? null, curriculo: curso?.curriculo ?? null },
    dados: estado
  };
}

/**
 * Lê o texto de um arquivo de backup.
 * @returns {{ok:boolean, estado?:object, erros:string[]}}
 */
export function lerBackup(texto, ctx) {
  if (typeof texto !== 'string') return { ok: false, erros: ['Arquivo ilegível.'] };
  if (texto.length > TAMANHO_MAXIMO_BACKUP) return { ok: false, erros: ['O arquivo é grande demais para ser um backup deste site.'] };
  let obj;
  try {
    obj = JSON.parse(texto);
  } catch {
    return { ok: false, erros: ['O arquivo não é um JSON válido.'] };
  }
  if (!obj || typeof obj !== 'object' || obj.tipo !== TIPO_BACKUP) {
    return { ok: false, erros: ['Este arquivo não é um backup do site (falta "tipo": "sitemat-backup").'] };
  }
  if (!obj.dados || typeof obj.dados !== 'object' || Array.isArray(obj.dados)) {
    return { ok: false, erros: ['O backup não contém o campo "dados" em formato de objeto.'] };
  }
  const mig = migrar({ ...obj.dados, versao: obj.dados.versao ?? obj.versao });
  if (!mig.ok) return { ok: false, erros: [mig.erro] };
  const res = higienizarEstado(mig.dados, ctx, true);
  if (!res.ok) return { ok: false, erros: res.erros };
  return { ok: true, estado: res.estado, erros: [] };
}

/** Atualiza referências a um código renomeado em matérias criadas, histórico, grades e rascunho. */
export function atualizarReferenciasId(estado, idAntigo, idNovo) {
  if (!idAntigo || !idNovo || idAntigo === idNovo) return;
  for (const d of estado.materiasCriadas ?? []) {
    if (Array.isArray(d.prerequisitos)) {
      d.prerequisitos = [...new Set(d.prerequisitos.map((r) => (r === idAntigo ? idNovo : r)))];
    }
    if (Array.isArray(d.correquisitos)) {
      d.correquisitos = [...new Set(d.correquisitos.map((r) => (r === idAntigo ? idNovo : r)))];
    }
  }
  if (estado.historico && Object.hasOwn(estado.historico, idAntigo)) {
    const sit = estado.historico[idAntigo];
    delete estado.historico[idAntigo];
    if (!Object.hasOwn(estado.historico, idNovo)) estado.historico[idNovo] = sit;
  }
  const atualizarLista = (lista) => {
    for (const s of lista ?? []) {
      if (s.id === idAntigo) s.id = idNovo;
    }
  };
  for (const g of estado.grades ?? []) {
    atualizarLista(g.selecao);
    if (Array.isArray(g.suposicoes)) g.suposicoes = g.suposicoes.map((x) => (x === idAntigo ? idNovo : x));
  }
  atualizarLista(estado.rascunho?.selecao);
  if (Array.isArray(estado.rascunho?.suposicoes)) {
    estado.rascunho.suposicoes = estado.rascunho.suposicoes.map((x) => (x === idAntigo ? idNovo : x));
  }
}

/** Remove referências a uma matéria excluída em matérias criadas, histórico, grades e rascunho. */
export function removerReferenciasId(estado, idRemovido) {
  if (!idRemovido) return;
  for (const d of estado.materiasCriadas ?? []) {
    if (Array.isArray(d.prerequisitos)) d.prerequisitos = d.prerequisitos.filter((r) => r !== idRemovido);
    if (Array.isArray(d.correquisitos)) d.correquisitos = d.correquisitos.filter((r) => r !== idRemovido);
  }
  if (estado.historico && Object.hasOwn(estado.historico, idRemovido)) {
    delete estado.historico[idRemovido];
  }
  for (const g of estado.grades ?? []) {
    g.selecao = (g.selecao ?? []).filter((s) => s.id !== idRemovido);
    if (Array.isArray(g.suposicoes)) g.suposicoes = g.suposicoes.filter((x) => x !== idRemovido);
  }
  if (estado.rascunho) {
    estado.rascunho.selecao = (estado.rascunho.selecao ?? []).filter((s) => s.id !== idRemovido);
    if (Array.isArray(estado.rascunho.suposicoes)) {
      estado.rascunho.suposicoes = estado.rascunho.suposicoes.filter((x) => x !== idRemovido);
    }
  }
}
