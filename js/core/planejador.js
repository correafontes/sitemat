// Planejador de rotas até a formatura. Sem dependência de DOM (roda em Web Worker e em Node).
//
// Modelo: a cada semestre o aluno escolhe um conjunto de matérias. Uma rota é válida quando
// respeita pré-requisitos, correquisitos, créditos mínimos, período de oferta, limite de
// créditos, horários indisponíveis e tem uma combinação de turmas sem choque; e cumpre todas
// as obrigatórias e o mínimo de créditos de optativas.
//
// Otimização (nesta ordem): menor número de semestres; carga mais equilibrada; proximidade da
// grade sugerida. A busca usa heurísticas gulosas (cadeia de dependentes mais longa, grade
// sugerida e conflitos primeiro) e refina com beam search sobre conjuntos MAXIMAIS de matérias
// por semestre. Considerar só conjuntos maximais não perde a solução ótima em número de
// semestres: ter mais matérias concluídas nunca piora o que vem depois.

import { perfilDe, ofertadaNoPeriodo, temOferta } from './catalogo.js';
import { conflitosEntreTurmas, turmaEmIndisponibilidade, turmaPorId } from './regras.js';
import { formatarHorario } from './tempo.js';

const INF = 1e9;

export const BUSCA_PADRAO = {
  largura: 120, // estados mantidos por semestre na beam search
  maxFolhas: 60, // conjuntos candidatos por estado
  maxNos: 20000, // nós visitados ao enumerar conjuntos de um estado
  maxExpansoes: 6000, // estados expandidos no total
  tempoMs: null // limite de tempo (null = sem limite; o worker define um)
};

/** Período ("1" ou "2") do semestre de índice t (1 = primeiro semestre do plano). */
export function periodoDoSemestre(periodoInicial, t) {
  const p0 = periodoInicial === '2' ? 2 : 1;
  return String(((p0 - 1 + (t - 1)) % 2) + 1);
}

function nomeDe(d) {
  return `${d.nome} (${d.id})`;
}

/* ------------------------------------------------------------------ */
/* Preparação do problema                                              */
/* ------------------------------------------------------------------ */

/**
 * Compila o catálogo num problema com vetores indexados.
 * Só entram os itens pendentes: obrigatórias não concluídas (e o que elas exigem) e
 * optativas candidatas. Matérias em `cursando` contam como concluídas para semestres futuros.
 */
export function prepararProblema(params) {
  const {
    disciplinas,
    modalidade,
    modalidadeInfo,
    periodoInicial = '1',
    maxCreditos,
    indisponibilidades = [],
    querLogo = [],
    adiar = [],
    permitirSemHorario = true,
    maxSemestres = 12
  } = params;

  const indice = new Map(disciplinas.map((d) => [d.id, d]));
  const concluidasBase = new Set(params.concluidas ?? []);
  const suposicaoCursando = [];
  for (const id of params.cursando ?? []) {
    if (indice.has(id) && !concluidasBase.has(id)) suposicaoCursando.push(id);
  }
  const concluidas = new Set([...concluidasBase, ...suposicaoCursando]);

  const tipoMod = (d) => perfilDe(d, modalidade)?.tipo ?? null;
  const sugDe = (d) => perfilDe(d, modalidade)?.semestreSugerido ?? null;

  // Créditos já feitos e optativas já feitas.
  let credDone0 = 0;
  let optFeitos = 0;
  for (const id of concluidas) {
    const d = indice.get(id);
    if (!d) continue;
    credDone0 += d.creditos;
    if (tipoMod(d) === 'optativa') optFeitos += d.creditos;
  }
  const faltamOpt = Math.max(0, (modalidadeInfo?.creditosOptativas ?? 0) - optFeitos);

  // Obrigatórias pendentes + fecho dos requisitos.
  const obrigatorias = new Set();
  for (const d of disciplinas) {
    if (tipoMod(d) === 'obrigatoria' && !concluidas.has(d.id)) obrigatorias.add(d.id);
  }
  const extras = new Set();
  const fila = [...obrigatorias];
  while (fila.length) {
    const id = fila.pop();
    const d = indice.get(id);
    for (const r of [...(d.prerequisitos ?? []), ...(d.correquisitos ?? [])]) {
      if (concluidas.has(r) || obrigatorias.has(r) || extras.has(r)) continue;
      if (!indice.has(r)) continue;
      extras.add(r);
      fila.push(r);
    }
  }
  const obrigatoriasTodas = new Set([...obrigatorias, ...extras]);

  // Inviabilidade estática de uma disciplina.
  const turmasUteis = (d) => {
    if (!temOferta(d)) return { motivo: 'sem-oferta', turmas: [] };
    if ((d.turmas ?? []).length === 0) {
      if (d.horarioPendente && permitirSemHorario) return { motivo: null, turmas: [{ id: null, horarios: [], grupoAula: null }] };
      return { motivo: d.horarioPendente ? 'sem-horario' : 'sem-oferta', turmas: [] };
    }
    const uteis = [];
    let primeiraIndisp = null;
    for (const t of d.turmas) {
      const ind = turmaEmIndisponibilidade(t, indisponibilidades);
      if (ind) {
        primeiraIndisp ??= { turma: t, ind };
        continue;
      }
      uteis.push({ id: t.id, horarios: t.horarios, grupoAula: t.grupoAula ?? null });
    }
    if (uteis.length === 0) return { motivo: 'indisponivel', turmas: [], detalhe: primeiraIndisp };
    return { motivo: null, turmas: uteis };
  };

  // Itens pendentes: obrigatórias (e extras) + candidatas optativas.
  const ordem = [];
  const porId = new Map();
  const criarItem = (d, papel) => {
    const info = turmasUteis(d);
    let motivo = info.motivo;
    if (!motivo && d.creditos > maxCreditos) motivo = 'creditos';
    return {
      i: 0,
      id: d.id,
      disc: d,
      papel, // 'obr' | 'opt'
      cr: d.creditos,
      ch: d.cargaHoraria,
      cm: d.creditosMinimos ?? 0,
      preIds: d.prerequisitos ?? [],
      coIds: d.correquisitos ?? [],
      pre: [],
      co: [],
      turmas: info.turmas,
      motivoInviavel: motivo,
      detalheInviavel: info.detalhe ?? null,
      periodoOk: { 1: ofertadaNoPeriodo(d, '1'), 2: ofertadaNoPeriodo(d, '2') },
      sug: sugDe(d),
      quer: querLogo.includes(d.id),
      adia: adiar.includes(d.id),
      peso: 1,
      requisitoForaDoProblema: null
    };
  };

  const adicionar = (d, papel) => {
    if (porId.has(d.id)) return;
    const item = criarItem(d, papel);
    item.i = ordem.length;
    porId.set(d.id, item);
    ordem.push(item);
  };

  for (const id of obrigatoriasTodas) adicionar(indice.get(id), 'obr');

  let optativasOmitidas = false;
  if (faltamOpt > 0) {
    const querSet = new Set(querLogo);
    const candidatas = [];
    for (const d of disciplinas) {
      if (tipoMod(d) === 'optativa' && !concluidas.has(d.id) && !porId.has(d.id)) {
        candidatas.push(d);
      }
    }
    const publicadasOuQuer = [];
    const pendentes = [];
    let credPubViaveis = 0;
    for (const d of candidatas) {
      const temTurma = (d.turmas ?? []).length > 0;
      if (temTurma || querSet.has(d.id) || !d.horarioPendente) {
        publicadasOuQuer.push(d);
        const info = turmasUteis(d);
        if (!info.motivo && d.creditos <= maxCreditos) credPubViaveis += d.creditos;
      } else {
        pendentes.push(d);
      }
    }
    for (const d of publicadasOuQuer) adicionar(d, 'opt');

    if (permitirSemHorario) {
      const pendentesViaveis = pendentes.filter((d) => temOferta(d) && d.creditos <= maxCreditos);
      if (credPubViaveis < faltamOpt) {
        // Inclui optativas sem horário publicado até cobrir o déficit sem causar explosão combinatória.
        let acumulado = 0;
        let adicionadas = 0;
        for (const d of pendentesViaveis) {
          if (acumulado < faltamOpt) {
            adicionar(d, 'opt');
            acumulado += d.creditos;
            adicionadas++;
          } else {
            optativasOmitidas = true;
            break;
          }
        }
        if (adicionadas < pendentesViaveis.length) optativasOmitidas = true;
      } else if (pendentesViaveis.length > 0) {
        optativasOmitidas = true;
      }
      // Se ainda faltar para diagnóstico, inclui inviáveis só se precisar
      for (const d of pendentes) {
        if (!temOferta(d) || d.creditos > maxCreditos) {
          if (!porId.has(d.id) && credPubViaveis < faltamOpt) adicionar(d, 'opt');
        }
      }
    } else {
      for (const d of pendentes) adicionar(d, 'opt');
    }
  }

  // Resolve requisitos para índices; candidatas optativas com requisito fora do problema saem.
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const it of ordem) {
      if (it.removido) continue;
      it.pre = [];
      it.co = [];
      it.requisitoForaDoProblema = null;
      for (const r of it.preIds) {
        if (concluidas.has(r)) continue;
        const alvo = porId.get(r);
        if (!alvo || alvo.removido) it.requisitoForaDoProblema = r;
        else it.pre.push(alvo.i);
      }
      for (const r of it.coIds) {
        if (concluidas.has(r)) continue;
        const alvo = porId.get(r);
        if (!alvo || alvo.removido) it.requisitoForaDoProblema = r;
        else it.co.push(alvo.i);
      }
      if (it.requisitoForaDoProblema && it.papel === 'opt') {
        it.removido = true;
        mudou = true;
      }
    }
  }

  const itens = ordem.filter((x) => !x.removido);
  const remap = new Map(itens.map((x, k) => [x.i, k]));
  for (const x of itens) {
    x.pre = x.pre.map((k) => remap.get(k)).filter((k) => k != null);
    x.co = x.co.map((k) => remap.get(k)).filter((k) => k != null);
  }
  itens.forEach((x, k) => {
    x.i = k;
  });

  // Peso: comprimento da maior cadeia de dependentes (inclui o próprio item).
  const dependentes = itens.map(() => []);
  for (const x of itens) {
    for (const p of x.pre) dependentes[p].push(x.i);
    for (const c of x.co) dependentes[c].push(x.i);
  }
  const memo = new Map();
  const visitando = new Set();
  const altura = (k) => {
    if (memo.has(k)) return memo.get(k);
    if (visitando.has(k)) return 1;
    visitando.add(k);
    let h = 1;
    for (const d of dependentes[k]) h = Math.max(h, 1 + altura(d));
    visitando.delete(k);
    memo.set(k, h);
    return h;
  };
  for (const x of itens) x.peso = x.papel === 'obr' ? altura(x.i) : 0;

  // Pré-computa bitmasks de conflito para itens de turma única (fast-path O(1)).
  const n = itens.length;
  let singleTurmaMask = 0n;
  const singleConflito = new Array(n).fill(0n);
  const grauConflito = new Array(n).fill(0);
  const grupoAula = itens.map((x) => x.turmas[0]?.grupoAula ?? null);

  for (let i = 0; i < n; i++) {
    if (itens[i].turmas.length === 1) singleTurmaMask |= 1n << BigInt(i);
  }
  for (let i = 0; i < n; i++) {
    const a = itens[i];
    if (a.turmas.length === 0) continue;
    for (let j = i + 1; j < n; j++) {
      const b = itens[j];
      if (b.turmas.length === 0) continue;
      const mesmoPeriodo = (a.periodoOk[1] && b.periodoOk[1]) || (a.periodoOk[2] && b.periodoOk[2]);
      if (a.turmas.length === 1 && b.turmas.length === 1) {
        if (conflitosEntreTurmas(a.turmas[0], b.turmas[0]).length > 0) {
          singleConflito[i] |= 1n << BigInt(j);
          singleConflito[j] |= 1n << BigInt(i);
          if (mesmoPeriodo) {
            grauConflito[i]++;
            grauConflito[j]++;
          }
        }
      } else if (mesmoPeriodo) {
        const todasChocam = a.turmas.every((ta) => b.turmas.every((tb) => conflitosEntreTurmas(ta, tb).length > 0));
        if (todasChocam) {
          grauConflito[i]++;
          grauConflito[j]++;
        }
      }
    }
  }

  // Semestre de referência da grade sugerida: o menor semestre sugerido ainda incompleto.
  let s0 = Infinity;
  for (const x of itens) if (x.papel === 'obr' && x.sug != null) s0 = Math.min(s0, x.sug);
  if (!Number.isFinite(s0)) s0 = 1;

  return {
    params,
    indice,
    itens,
    porId,
    concluidas,
    suposicaoCursando,
    credDone0,
    faltamOpt,
    maxCreditos,
    periodoInicial,
    maxSemestres,
    s0,
    obrigatorias: itens.filter((x) => x.papel === 'obr'),
    optativas: itens.filter((x) => x.papel === 'opt'),
    optativasOmitidas,
    singleTurmaMask,
    singleConflito,
    grauConflito,
    grupoAula,
    cacheConflito: new Map(),
    cacheAtribuicao: new Map()
  };
}

/* ------------------------------------------------------------------ */
/* Diagnóstico                                                         */
/* ------------------------------------------------------------------ */

const TEXTOS_MOTIVO = {
  'sem-oferta': (d) => `${nomeDe(d)} não tem turma publicada na minuta de horários nem oferta conhecida.`,
  'sem-horario': (d) => `${nomeDe(d)} ainda não tem horário publicado e você pediu para não considerar matérias sem horário.`,
  indisponivel: (d, det) =>
    `${nomeDe(d)}: todas as turmas caem em horários que você marcou como indisponíveis${
      det?.turma ? ` (por exemplo ${(det.turma.horarios ?? []).map(formatarHorario).join(', ')})` : ''
    }.`,
  creditos: (d, _det, max) => `${nomeDe(d)} tem ${d.creditos} créditos, mais que o máximo de ${max} por semestre.`
};

/**
 * Explica por que não há rota: devolve as causas raiz e as matérias obrigatórias que elas bloqueiam.
 */
export function diagnosticar(problema) {
  const { itens, maxCreditos } = problema;
  const bloqueada = new Array(itens.length).fill(false);
  const raiz = new Array(itens.length).fill(null);
  for (const x of itens) {
    if (x.motivoInviavel) {
      bloqueada[x.i] = true;
      raiz[x.i] = { tipo: x.motivoInviavel, detalhe: x.detalheInviavel };
    } else if (x.requisitoForaDoProblema) {
      bloqueada[x.i] = true;
      raiz[x.i] = { tipo: 'requisito-fora', detalhe: x.requisitoForaDoProblema };
    }
  }
  const possiveis = () =>
    problema.credDone0 + itens.filter((x) => !bloqueada[x.i]).reduce((s, x) => s + x.cr, 0);
  let alterou = true;
  while (alterou) {
    alterou = false;
    for (const x of itens) {
      if (bloqueada[x.i]) continue;
      if (x.pre.some((p) => bloqueada[p]) || x.co.some((c) => bloqueada[c])) {
        bloqueada[x.i] = true;
        raiz[x.i] = { tipo: 'herdada' };
        alterou = true;
      } else if (x.cm > 0 && possiveis() - x.cr < x.cm) {
        bloqueada[x.i] = true;
        raiz[x.i] = { tipo: 'creditos-minimos' };
        alterou = true;
      }
    }
  }
  const causaDe = (k, vistos = new Set()) => {
    if (vistos.has(k)) return null;
    vistos.add(k);
    const r = raiz[k];
    if (r && r.tipo !== 'herdada') return k;
    const x = itens[k];
    for (const p of [...x.pre, ...x.co]) if (bloqueada[p]) return causaDe(p, vistos) ?? p;
    return k;
  };
  const porCausa = new Map();
  for (const x of itens) {
    if (!bloqueada[x.i] || x.papel !== 'obr') continue;
    const c = causaDe(x.i);
    if (!porCausa.has(c)) porCausa.set(c, []);
    porCausa.get(c).push(x.id);
  }
  const bloqueios = [];
  for (const [k, lista] of porCausa) {
    const x = itens[k];
    const r = raiz[k];
    let mensagem;
    if (r.tipo === 'creditos-minimos') {
      mensagem = `${nomeDe(x.disc)} exige ${x.cm} créditos concluídos, mais do que é possível reunir com as matérias disponíveis.`;
    } else if (r.tipo === 'requisito-fora') {
      mensagem = `${nomeDe(x.disc)} exige ${r.detalhe}, que não está disponível para esta modalidade.`;
    } else {
      mensagem = TEXTOS_MOTIVO[r.tipo]?.(x.disc, r.detalhe, maxCreditos) ?? `${nomeDe(x.disc)} não pode ser cursada.`;
    }
    const afetadas = lista.filter((id) => id !== x.id);
    if (afetadas.length > 0) {
      mensagem += ` Isso também impede: ${afetadas.map((id) => problema.indice.get(id).nome).join(', ')}.`;
    }
    bloqueios.push({ id: x.id, nome: x.disc.nome, motivo: r.tipo, mensagem, afetadas, impacto: lista.length });
  }
  bloqueios.sort((a, b) => b.impacto - a.impacto);

  if (problema.faltamOpt > 0) {
    const disponiveis = problema.optativas.filter((x) => !bloqueada[x.i]).reduce((s, x) => s + x.cr, 0);
    if (disponiveis < problema.faltamOpt) {
      bloqueios.push({
        id: null,
        nome: 'Optativas',
        motivo: 'optativas',
        mensagem: `Faltam ${problema.faltamOpt} créditos de optativas e só há ${disponiveis} créditos de optativas com turma disponível nas condições escolhidas.`,
        afetadas: [],
        impacto: 0
      });
    }
  }
  return bloqueios;
}

/* ------------------------------------------------------------------ */
/* Turmas sem choque                                                   */
/* ------------------------------------------------------------------ */

function conflitoTT(P, ci, ti, cj, tj) {
  if (ci > cj) return conflitoTT(P, cj, tj, ci, ti);
  const k = `${ci}.${ti}.${cj}.${tj}`;
  let v = P.cacheConflito.get(k);
  if (v === undefined) {
    v = conflitosEntreTurmas(P.itens[ci].turmas[ti], P.itens[cj].turmas[tj]).length > 0;
    P.cacheConflito.set(k, v);
  }
  return v;
}

function maskDeConjunto(conjunto) {
  let m = 0n;
  for (const i of conjunto) m |= 1n << BigInt(i);
  return m;
}

/** Fast-path O(1) para verificar se item x (de 1 turma) conflita com S (todos de 1 turma). */
function cabeSemChoqueRapido(P, sMask, conjunto, novoI) {
  const novaMask = sMask | (1n << BigInt(novoI));
  if ((novaMask & P.singleTurmaMask) === novaMask) {
    return (P.singleConflito[novoI] & sMask) === 0n;
  }
  return atribuirTurmas(P, [...conjunto, novoI], novaMask) !== null;
}

/**
 * Procura uma turma para cada matéria do conjunto sem choques.
 * @returns {number[]|null} índice da turma (dentro de item.turmas) para cada elemento de `conjunto`.
 */
function atribuirTurmas(P, conjunto, maskConhecida = null) {
  if (conjunto.length === 0) return [];
  if (conjunto.length === 1) return [0];

  const mask = maskConhecida ?? maskDeConjunto(conjunto);
  if ((mask & P.singleTurmaMask) === mask) {
    for (const i of conjunto) {
      if ((P.singleConflito[i] & mask) !== 0n) return null;
    }
    return conjunto.map(() => 0);
  }

  const chave = mask.toString(36);
  const cache = P.cacheAtribuicao.get(chave);
  if (cache !== undefined) {
    if (cache === null) return null;
    return conjunto.map((c) => cache[c]);
  }
  const ordem = [...conjunto].sort((a, b) => P.itens[a].turmas.length - P.itens[b].turmas.length);
  const escolha = new Map();
  const dfs = (k) => {
    if (k === ordem.length) return true;
    const c = ordem[k];
    const item = P.itens[c];
    for (let t = 0; t < item.turmas.length; t++) {
      let ok = true;
      for (let m = 0; m < k; m++) {
        const o = ordem[m];
        if (conflitoTT(P, c, t, o, escolha.get(o))) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      escolha.set(c, t);
      if (dfs(k + 1)) return true;
    }
    escolha.delete(c);
    return false;
  };
  if (!dfs(0)) {
    P.cacheAtribuicao.set(chave, null);
    return null;
  }
  const obj = {};
  for (const [c, t] of escolha) obj[c] = t;
  P.cacheAtribuicao.set(chave, obj);
  return conjunto.map((c) => obj[c]);
}

/* ------------------------------------------------------------------ */
/* Estados, limite inferior, conjuntos maximais                        */
/* ------------------------------------------------------------------ */

function bit(i) {
  return 1n << BigInt(i);
}

function temBit(mask, i) {
  return (mask & bit(i)) !== 0n;
}

function periodoOkEm(P, item, t) {
  return item.periodoOk[periodoDoSemestre(P.periodoInicial, t)];
}

/** Primeiro semestre t' >= t em que o item é oferecido; INF se nunca. */
function proximoOferecido(P, item, t) {
  if (periodoOkEm(P, item, t)) return t;
  if (periodoOkEm(P, item, t + 1)) return t + 1;
  return INF;
}

function estadoInicial(P) {
  return { mask: 0n, t: 0, credDone: P.credDone0, optDone: 0, pai: null, escolha: null, ss: 0 };
}

function completo(P, est) {
  if (est.optDone < P.faltamOpt) return false;
  for (const x of P.obrigatorias) if (!temBit(est.mask, x.i)) return false;
  return true;
}

/**
 * Calcula o limite inferior de semestres detalhando a parcela de cadeia (requisitos + oferta +
 * créditos mínimos) e a parcela de créditos (totais e por período exclusivo '1'/'2').
 */
function detalharLimiteInferior(P, est) {
  const t0 = est.t + 1;
  const n = P.itens.length;
  const e = new Array(n).fill(0);
  const feito = (i) => temBit(est.mask, i);
  for (const x of P.itens) {
    if (feito(x.i)) continue;
    if (x.motivoInviavel || x.requisitoForaDoProblema) {
      e[x.i] = INF;
      continue;
    }
    let lb = t0;
    if (x.cm > est.credDone) {
      lb = Math.max(lb, est.t + 1 + Math.ceil((x.cm - est.credDone) / P.maxCreditos));
    }
    e[x.i] = proximoOferecido(P, x, lb);
  }
  const teto = Math.max(P.maxSemestres + 2, 4);
  for (let passo = 0; passo <= n + 2; passo++) {
    let mudou = false;
    for (const x of P.itens) {
      if (feito(x.i) || e[x.i] >= INF) continue;
      let lb = e[x.i];
      for (const p of x.pre) if (!feito(p)) lb = Math.max(lb, e[p] + 1);
      for (const c of x.co) if (!feito(c)) lb = Math.max(lb, e[c]);
      const novo = lb > e[x.i] ? proximoOferecido(P, x, lb) : e[x.i];
      if (novo > e[x.i]) {
        e[x.i] = novo;
        mudou = true;
        if (novo > teto + 4) e[x.i] = INF;
      }
    }
    if (!mudou) break;
  }

  let porCadeia = est.t;
  let cObr = 0;
  let c1 = 0;
  let c2 = 0;
  for (const x of P.obrigatorias) {
    if (feito(x.i)) continue;
    porCadeia = Math.max(porCadeia, e[x.i]);
    cObr += x.cr;
    if (x.periodoOk[1] && !x.periodoOk[2]) c1 += x.cr;
    else if (!x.periodoOk[1] && x.periodoOk[2]) c2 += x.cr;
  }

  const faltaOpt = Math.max(0, P.faltamOpt - est.optDone);
  const creditosRestantes = cObr + faltaOpt;
  let porCreditos = creditosRestantes > 0 ? est.t + Math.ceil(creditosRestantes / P.maxCreditos) : est.t;
  if (c1 > 0) {
    const first1 = periodoDoSemestre(P.periodoInicial, est.t + 1) === '1' ? est.t + 1 : est.t + 2;
    porCreditos = Math.max(porCreditos, first1 + 2 * (Math.ceil(c1 / P.maxCreditos) - 1));
  }
  if (c2 > 0) {
    const first2 = periodoDoSemestre(P.periodoInicial, est.t + 1) === '2' ? est.t + 1 : est.t + 2;
    porCreditos = Math.max(porCreditos, first2 + 2 * (Math.ceil(c2 / P.maxCreditos) - 1));
  }

  return {
    total: Math.max(porCadeia, porCreditos),
    porCadeia,
    porCreditos
  };
}

function limiteInferiorEstado(P, est) {
  return detalharLimiteInferior(P, est).total;
}

function prioridade(P, estrategia) {
  const chave = (x) => {
    if (estrategia === 'sugerida') {
      return [x.sug == null ? 99 : x.sug, -x.peso, x.quer ? 0 : 1, x.adia ? 1 : 0, x.i];
    }
    if (estrategia === 'conflitos') {
      return [
        -x.peso,
        x.quer ? 0 : 1,
        x.adia ? 1 : 0,
        P.grupoAula[x.i] ? 0 : 1,
        -P.grauConflito[x.i],
        x.sug == null ? 99 : x.sug,
        x.i
      ];
    }
    return [-x.peso, x.quer ? 0 : 1, x.adia ? 1 : 0, x.sug == null ? 99 : x.sug, x.i];
  };
  return (a, b) => {
    const ka = chave(a);
    const kb = chave(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  };
}

/** Matérias que podem ser cursadas no próximo semestre do estado (antes de escolher o conjunto). */
function elegiveis(P, est) {
  const t = est.t + 1;
  const out = [];
  const deficit = Math.max(0, P.faltamOpt - est.optDone);
  for (const x of P.itens) {
    if (temBit(est.mask, x.i)) continue;
    if (x.motivoInviavel || x.requisitoForaDoProblema) continue;
    if (x.papel === 'opt' && deficit <= 0) continue;
    if (!periodoOkEm(P, x, t)) continue;
    if (x.cm > est.credDone) continue;
    if (!x.pre.every((p) => temBit(est.mask, p))) continue;
    out.push(x);
  }
  // Correquisitos: precisam estar concluídos ou entre os elegíveis.
  let mudou = true;
  while (mudou) {
    mudou = false;
    const ids = new Set(out.map((x) => x.i));
    for (let k = out.length - 1; k >= 0; k--) {
      const x = out[k];
      if (!x.co.every((c) => temBit(est.mask, c) || ids.has(c))) {
        out.splice(k, 1);
        mudou = true;
      }
    }
  }
  return out;
}

/** Gera um único conjunto maximal válido seguindo uma ordem de prioridade. */
function empacotarGuloso(P, est, EOrdenado, deficit) {
  const S = [];
  let sMask = 0n;
  let creditos = 0;
  let optAdd = 0;

  const coResolvido = (x, candidatosMask) => x.co.every((c) => temBit(est.mask, c) || temBit(candidatosMask, c));

  for (const x of EOrdenado) {
    if (temBit(sMask, x.i)) continue;
    if (x.papel === 'opt' && optAdd >= deficit) continue;

    const grupo = [];
    let gMask = sMask;
    let gCred = creditos;
    let gOpt = optAdd;
    let gConj = [...S];
    const fila = [x];
    let possivel = true;

    while (fila.length) {
      const cur = fila.shift();
      if (temBit(gMask, cur.i)) continue;
      if (gCred + cur.cr > P.maxCreditos) {
        possivel = false;
        break;
      }
      if (cur.papel === 'opt' && gOpt >= deficit) {
        possivel = false;
        break;
      }
      if (!cabeSemChoqueRapido(P, gMask, gConj, cur.i)) {
        possivel = false;
        break;
      }
      gMask |= bit(cur.i);
      gConj.push(cur.i);
      grupo.push(cur.i);
      gCred += cur.cr;
      if (cur.papel === 'opt') gOpt += cur.cr;

      for (const c of cur.co) {
        if (temBit(est.mask, c) || temBit(gMask, c)) continue;
        const alvo = EOrdenado.find((it) => it.i === c);
        if (!alvo) {
          possivel = false;
          break;
        }
        fila.push(alvo);
      }
      if (!possivel) break;
    }

    if (possivel && grupo.every((id) => coResolvido(P.itens[id], gMask))) {
      for (const id of grupo) S.push(id);
      sMask = gMask;
      creditos = gCred;
      optAdd = gOpt;
    }
  }
  return { conjunto: S, mask: sMask };
}

/**
 * Enumera conjuntos maximais de matérias para o próximo semestre.
 * @returns {{conjuntos:number[][], truncado:boolean}}
 */
function gerarConjuntos(P, est, cmp, limites, soPrimeiro = false) {
  const Etodos = elegiveis(P, est).sort(cmp);
  if (Etodos.length === 0) return { conjuntos: [[]], truncado: false };
  const deficit = Math.max(0, P.faltamOpt - est.optDone);

  if (soPrimeiro) {
    const { conjunto } = empacotarGuloso(P, est, Etodos, deficit);
    if (conjunto.length > 0) return { conjuntos: [conjunto], truncado: false };
    return { conjuntos: [[]], truncado: false };
  }

  // Separa obrigatórias e optativas elegíveis para limitar ramificação inútil entre optativas equivalentes.
  const obrEleg = Etodos.filter((x) => x.papel === 'obr');
  const optEleg = Etodos.filter((x) => x.papel === 'opt');
  let truncado = false;
  let E = Etodos;
  if (optEleg.length > 3) {
    const limiteOpt = Math.max(4, Math.ceil(deficit / 4) + 2);
    const optOrd = [...optEleg].sort((a, b) => {
      const qa = a.quer ? 0 : 1;
      const qb = b.quer ? 0 : 1;
      if (qa !== qb) return qa - qb;
      const pa = a.disc.horarioPendente ? 1 : 0;
      const pb = b.disc.horarioPendente ? 1 : 0;
      if (pa !== pb) return pa - pb;
      const aa = a.adia ? 1 : 0;
      const ab = b.adia ? 1 : 0;
      if (aa !== ab) return aa - ab;
      return a.i - b.i;
    });
    const mantidas = new Set(optOrd.slice(0, limiteOpt).map((x) => x.i));
    if (optOrd.length > limiteOpt) truncado = true;
    E = Etodos.filter((x) => x.papel === 'obr' || mantidas.has(x.i));
  }
  if (obrEleg.length === 0 && optEleg.length === 0) return { conjuntos: [[]], truncado: false };

  const conjuntos = [];
  const masksVistas = new Set();
  const registrar = (lista, mask) => {
    const key = mask.toString(36);
    if (masksVistas.has(key)) return;
    masksVistas.add(key);
    conjuntos.push(lista);
  };

  // Semeia com empacotamentos gulosos das 3 ordenações sobre Etodos.
  for (const estOrd of ['minimizarSemestres', 'sugerida', 'conflitos']) {
    const ord = [...Etodos].sort(prioridade(P, estOrd));
    const { conjunto, mask } = empacotarGuloso(P, est, ord, deficit);
    if (conjunto.length > 0) registrar(conjunto, mask);
  }

  let nos = 0;
  const coOkMask = (x, sMask) => x.co.every((c) => temBit(est.mask, c) || temBit(sMask, c));
  const cabe = (x, S, sMask, creditos, optAdd) => {
    if (creditos + x.cr > P.maxCreditos) return false;
    if (x.papel === 'opt' && optAdd >= deficit) return false;
    return cabeSemChoqueRapido(P, sMask, S, x.i);
  };

  const S = [];
  let sMask = 0n;
  const dfs = (k, creditos, optAdd) => {
    if (nos >= limites.maxNos || conjuntos.length >= limites.maxFolhas) {
      truncado = true;
      return;
    }
    nos++;
    if (k === E.length) {
      for (const i of S) if (!coOkMask(P.itens[i], sMask)) return;
      for (const x of E) {
        if (temBit(sMask, x.i)) continue;
        const mComX = sMask | bit(x.i);
        if (cabe(x, S, sMask, creditos, optAdd) && coOkMask(x, mComX)) return;
      }
      registrar([...S], sMask);
      if (conjuntos.length >= limites.maxFolhas) truncado = true;
      return;
    }
    const x = E[k];
    if (cabe(x, S, sMask, creditos, optAdd)) {
      S.push(x.i);
      sMask |= bit(x.i);
      dfs(k + 1, creditos + x.cr, optAdd + (x.papel === 'opt' ? x.cr : 0));
      sMask &= ~bit(x.i);
      S.pop();
      if (conjuntos.length >= limites.maxFolhas || nos >= limites.maxNos) {
        truncado = true;
        return;
      }
    }
    dfs(k + 1, creditos, optAdd);
  };
  dfs(0, 0, 0);

  if (conjuntos.length === 0) {
    return { conjuntos: [[]], truncado };
  }
  return { conjuntos, truncado };
}

function aplicar(P, est, conjunto) {
  let mask = est.mask;
  let cred = est.credDone;
  let opt = est.optDone;
  let carga = 0;
  for (const i of conjunto) {
    mask |= bit(i);
    const x = P.itens[i];
    cred += x.cr;
    carga += x.cr;
    if (x.papel === 'opt') opt += x.cr;
  }
  return { mask, t: est.t + 1, credDone: cred, optDone: opt, pai: est, escolha: conjunto, ss: est.ss + carga * carga };
}

function reconstruir(est) {
  const semestres = [];
  for (let e = est; e && e.pai; e = e.pai) semestres.unshift(e.escolha);
  return semestres;
}

/* ------------------------------------------------------------------ */
/* Busca: gulosa + beam                                                */
/* ------------------------------------------------------------------ */

function gulosa(P, estrategia) {
  const cmp = prioridade(P, estrategia);
  let est = estadoInicial(P);
  let vazios = 0;
  while (!completo(P, est)) {
    if (est.t >= P.maxSemestres) return null;
    const { conjuntos } = gerarConjuntos(P, est, cmp, BUSCA_PADRAO, true);
    const S = conjuntos[0];
    if (S.length === 0) {
      vazios++;
      if (vazios >= 2) return null;
    } else {
      vazios = 0;
    }
    est = aplicar(P, est, S);
  }
  return est;
}

function melhorHeuristicaGulosa(P) {
  let melhor = null;
  for (const est of ['minimizarSemestres', 'sugerida', 'conflitos']) {
    const r = gulosa(P, est);
    if (!r) continue;
    if (!melhor || r.t < melhor.t || (r.t === melhor.t && r.ss < melhor.ss)) {
      melhor = r;
    }
  }
  return melhor;
}

function melhorarComBeam(P, inicial, busca, estrategia = 'minimizarSemestres') {
  const cmp = prioridade(P, estrategia);
  let melhor = inicial;
  let bestN = melhor ? melhor.t : P.maxSemestres + 1;
  let truncado = false;
  let expansoes = 0;
  const inicio = Date.now();
  let frontier = [estadoInicial(P)];
  while (frontier.length > 0) {
    const proximos = new Map();
    for (const est of frontier) {
      if (est.t + 1 >= bestN) continue;
      if (expansoes >= busca.maxExpansoes || (busca.tempoMs != null && Date.now() - inicio > busca.tempoMs)) {
        truncado = true;
        break;
      }
      expansoes++;
      const { conjuntos, truncado: corte } = gerarConjuntos(P, est, cmp, busca);
      if (corte) truncado = true;
      for (const S of conjuntos) {
        const ns = aplicar(P, est, S);
        if (completo(P, ns)) {
          if (ns.t < bestN || (ns.t === bestN && (!melhor || ns.ss < melhor.ss))) {
            bestN = ns.t;
            melhor = ns;
          }
          continue;
        }
        if (ns.t >= P.maxSemestres) continue;
        const lb = limiteInferiorEstado(P, ns);
        if (lb >= bestN) continue;
        ns.lb = lb;
        const chave = ns.mask.toString(36);
        const antigo = proximos.get(chave);
        if (!antigo || ns.ss < antigo.ss) proximos.set(chave, ns);
      }
    }
    if (truncado && (expansoes >= busca.maxExpansoes || (busca.tempoMs != null && Date.now() - inicio > busca.tempoMs))) {
      break;
    }
    let lista = [...proximos.values()].filter((s) => s.lb < bestN);
    if (lista.length > busca.largura) {
      lista.sort((a, b) => a.lb - b.lb || b.credDone - a.credDone || a.ss - b.ss);
      lista = lista.slice(0, busca.largura);
      truncado = true;
    }
    frontier = lista;
    if (busca.tempoMs != null && Date.now() - inicio > busca.tempoMs) {
      if (frontier.length > 0) truncado = true;
      break;
    }
  }
  return { melhor, exaustiva: !truncado, expansoes };
}

/* ------------------------------------------------------------------ */
/* Rotas: conversão, custo, busca local                                */
/* ------------------------------------------------------------------ */

function atribuicaoDe(semestres) {
  const asg = new Map();
  semestres.forEach((S, k) => {
    for (const i of S) asg.set(i, k + 1);
  });
  return asg;
}

/** Confere a atribuição item -> semestre (t >= 1) com as regras, sem depender da busca. */
function atribuicaoValida(P, asg, nSem) {
  const porSem = Array.from({ length: nSem + 1 }, () => []);
  for (const [i, t] of asg) porSem[t].push(i);
  let credAntes = P.credDone0;
  for (let t = 1; t <= nSem; t++) {
    const S = porSem[t];
    let credSem = 0;
    for (const i of S) {
      const x = P.itens[i];
      if (!periodoOkEm(P, x, t)) return false;
      credSem += x.cr;
      if (x.cm > credAntes) return false;
      for (const p of x.pre) if (!(asg.has(p) && asg.get(p) < t)) return false;
      for (const c of x.co) if (!(asg.has(c) && asg.get(c) <= t)) return false;
    }
    if (credSem > P.maxCreditos) return false;
    if (atribuirTurmas(P, S) === null) return false;
    credAntes += credSem;
  }
  return true;
}

function custoRota(P, asg, perfil) {
  let nUsado = 0;
  const cred = new Map();
  for (const [i, t] of asg) {
    nUsado = Math.max(nUsado, t);
    cred.set(t, (cred.get(t) ?? 0) + P.itens[i].cr);
  }
  let ss = 0;
  let pico = 0;
  for (let t = 1; t <= nUsado; t++) {
    const c = cred.get(t) ?? 0;
    ss += c * c;
    pico = Math.max(pico, c);
  }
  let pref = 0;
  let prox = 0;
  for (const [i, t] of asg) {
    const x = P.itens[i];
    if (x.quer) pref += t - 1;
    if (x.adia) pref += nUsado - t;
    if (x.papel === 'obr' && x.sug != null) prox += Math.abs(t - Math.max(1, x.sug - P.s0 + 1));
  }
  if (perfil === 'leve') return [nUsado, pico, ss, pref, prox];
  if (perfil === 'proxima') return [nUsado, prox, ss, pref];
  return [nUsado, pref, ss, prox];
}

function menor(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/** Busca local: move ou troca matérias de semestre mantendo a rota válida. */
function rebalancear(P, asg, nAlvo, perfil) {
  let atual = new Map(asg);
  let custo = custoRota(P, atual, perfil);
  for (let passada = 0; passada < 30; passada++) {
    let melhorou = false;
    const ids = [...atual.keys()].sort((a, b) => atual.get(b) - atual.get(a) || a - b);
    for (const i of ids) {
      const t0 = atual.get(i);
      for (let t = 1; t <= nAlvo; t++) {
        if (t === t0) continue;
        const tent = new Map(atual);
        tent.set(i, t);
        if (!atribuicaoValida(P, tent, nAlvo)) continue;
        const c = custoRota(P, tent, perfil);
        if (menor(c, custo)) {
          atual = tent;
          custo = c;
          melhorou = true;
          break;
        }
      }
    }
    if (!melhorou) {
      outer: for (const i of ids) {
        for (const j of ids) {
          if (i >= j || atual.get(i) === atual.get(j)) continue;
          const tent = new Map(atual);
          tent.set(i, atual.get(j));
          tent.set(j, atual.get(i));
          if (!atribuicaoValida(P, tent, nAlvo)) continue;
          const c = custoRota(P, tent, perfil);
          if (menor(c, custo)) {
            atual = tent;
            custo = c;
            melhorou = true;
            break outer;
          }
        }
      }
    }
    if (!melhorou) break;
  }
  return { asg: atual, custo };
}

function montarRota(P, asg) {
  let nUsado = 0;
  for (const t of asg.values()) nUsado = Math.max(nUsado, t);
  const semestres = [];
  for (let t = 1; t <= nUsado; t++) {
    const S = [...asg.entries()].filter(([, tt]) => tt === t).map(([i]) => i);
    const turmas = atribuirTurmas(P, S) ?? [];
    const lista = S.map((i, k) => ({ id: P.itens[i].id, turmaId: P.itens[i].turmas[turmas[k]]?.id ?? null }));
    lista.sort((a, b) => a.id.localeCompare(b.id));
    const creditos = S.reduce((s, i) => s + P.itens[i].cr, 0);
    const cargaHoraria = S.reduce((s, i) => s + P.itens[i].ch, 0);
    semestres.push({ indice: t, periodo: periodoDoSemestre(P.periodoInicial, t), disciplinas: lista, creditos, cargaHoraria });
  }
  return {
    nSemestres: nUsado,
    semestres,
    creditosPorSemestre: semestres.map((s) => s.creditos),
    pico: Math.max(0, ...semestres.map((s) => s.creditos)),
    chave: semestres.map((s) => s.disciplinas.map((d) => d.id).join('+')).join('|')
  };
}

/* ------------------------------------------------------------------ */
/* Validação independente de uma rota                                  */
/* ------------------------------------------------------------------ */

/**
 * Verifica uma rota contra as regras, usando só os dados do catálogo.
 * Devolve a lista de violações (vazia = rota válida).
 */
export function validarRota(params, rota) {
  const {
    disciplinas,
    modalidade,
    modalidadeInfo,
    periodoInicial = '1',
    maxCreditos,
    indisponibilidades = [],
    permitirSemHorario = true
  } = params;
  const indice = new Map(disciplinas.map((d) => [d.id, d]));
  const feitas = new Set([...(params.concluidas ?? []), ...(params.cursando ?? [])]);
  const violacoes = [];
  let credAntes = 0;
  for (const id of feitas) credAntes += indice.get(id)?.creditos ?? 0;
  const vistas = new Set();

  rota.semestres.forEach((sem, k) => {
    const t = k + 1;
    const periodo = periodoDoSemestre(periodoInicial, t);
    const rotulo = `Semestre ${t}`;
    let creditos = 0;
    const antes = new Set(feitas);
    const mesmo = new Set(sem.disciplinas.map((d) => d.id));
    const escolhidas = [];
    for (const { id, turmaId } of sem.disciplinas) {
      const d = indice.get(id);
      if (!d) {
        violacoes.push(`${rotulo}: ${id} não existe.`);
        continue;
      }
      if (antes.has(id) || vistas.has(id)) violacoes.push(`${rotulo}: ${id} já estava concluída ou repetida na rota.`);
      vistas.add(id);
      creditos += d.creditos;
      if (!ofertadaNoPeriodo(d, periodo)) violacoes.push(`${rotulo}: ${id} não é oferecida no período ${periodo}.`);
      for (const p of d.prerequisitos ?? []) if (!antes.has(p)) violacoes.push(`${rotulo}: ${id} exige ${p} concluída antes.`);
      for (const c of d.correquisitos ?? []) if (!antes.has(c) && !mesmo.has(c)) violacoes.push(`${rotulo}: ${id} exige ${c} concluída ou no mesmo semestre.`);
      if ((d.creditosMinimos ?? 0) > credAntes) violacoes.push(`${rotulo}: ${id} exige ${d.creditosMinimos} créditos concluídos (há ${credAntes}).`);
      if ((d.turmas ?? []).length === 0) {
        if (!(d.horarioPendente && permitirSemHorario)) violacoes.push(`${rotulo}: ${id} não tem turma.`);
        escolhidas.push({ id, turma: { horarios: [], grupoAula: null } });
      } else {
        const turma = turmaPorId(d, turmaId);
        if (!turma) violacoes.push(`${rotulo}: turma ${turmaId} de ${id} não existe.`);
        else {
          const ind = turmaEmIndisponibilidade(turma, indisponibilidades);
          if (ind) violacoes.push(`${rotulo}: ${id} cai em horário indisponível (${formatarHorario(ind)}).`);
          escolhidas.push({ id, turma });
        }
      }
    }
    if (creditos > maxCreditos) violacoes.push(`${rotulo}: ${creditos} créditos, acima do máximo ${maxCreditos}.`);
    for (let a = 0; a < escolhidas.length; a++) {
      for (let b = a + 1; b < escolhidas.length; b++) {
        if (conflitosEntreTurmas(escolhidas[a].turma, escolhidas[b].turma).length > 0) {
          violacoes.push(`${rotulo}: choque de horário entre ${escolhidas[a].id} e ${escolhidas[b].id}.`);
        }
      }
    }
    for (const { id } of sem.disciplinas) {
      feitas.add(id);
    }
    credAntes += creditos;
  });

  // Cumprimento do curso.
  const tipoMod = (d) => perfilDe(d, modalidade)?.tipo ?? null;
  for (const d of disciplinas) {
    if (tipoMod(d) === 'obrigatoria' && !feitas.has(d.id)) violacoes.push(`Obrigatória não cumprida: ${d.id}.`);
  }
  let opt = 0;
  for (const id of feitas) {
    const d = indice.get(id);
    if (d && tipoMod(d) === 'optativa') opt += d.creditos;
  }
  if (opt < (modalidadeInfo?.creditosOptativas ?? 0)) violacoes.push(`Optativas insuficientes: ${opt} de ${modalidadeInfo?.creditosOptativas} créditos.`);
  return violacoes;
}

/* ------------------------------------------------------------------ */
/* Interface principal                                                 */
/* ------------------------------------------------------------------ */

function rotaParaSaida(P, asg, extra) {
  const base = montarRota(P, asg);
  const obs = [];
  const pend = [];
  for (const sem of base.semestres) {
    for (const { id } of sem.disciplinas) {
      const it = P.porId.get(id);
      if (it.disc.horarioPendente) pend.push(`${nomeDe(it.disc)} (semestre ${sem.indice})`);
    }
  }
  if (pend.length) obs.push(`Horário ainda não publicado, sem verificação de choque: ${pend.join('; ')}.`);
  const vazios = base.semestres.filter((s) => s.disciplinas.length === 0).map((s) => s.indice);
  if (vazios.length) obs.push(`Semestre(s) ${vazios.join(', ')} sem matérias disponíveis: o período de oferta das que faltam não coincide.`);
  const naoAtendidas = [];
  for (const [i, t] of asg) {
    const x = P.itens[i];
    if (x.quer && t > 1) naoAtendidas.push(`${x.disc.nome} (semestre ${t})`);
  }
  if (naoAtendidas.length) obs.push(`Não coube no primeiro semestre, apesar do seu pedido: ${naoAtendidas.join('; ')}.`);
  return { ...base, observacoes: obs, ...extra };
}

/**
 * Calcula até 3 rotas.
 *
 * @returns {{
 *   rotas: Array, limiteInferior: number|null, limiteInferiorDetalhes: object|null,
 *   exaustiva: boolean, bloqueios: Array,
 *   faltam: {obrigatorias:number, creditosOptativas:number},
 *   suposicaoCursando: string[], semAcao: boolean
 * }}
 */
export function planejar(params, progresso = () => {}) {
  const inicioGeral = Date.now();
  const busca = { ...BUSCA_PADRAO, ...(params.busca ?? {}) };
  const estrategia = params.estrategia === 'sugerida' ? 'sugerida' : 'minimizarSemestres';
  const P = prepararProblema(params);
  const resultado = {
    rotas: [],
    limiteInferior: null,
    limiteInferiorDetalhes: null,
    exaustiva: false,
    bloqueios: [],
    faltam: { obrigatorias: P.obrigatorias.length, creditosOptativas: P.faltamOpt },
    suposicaoCursando: P.suposicaoCursando,
    semAcao: false
  };

  if (P.obrigatorias.length === 0 && P.faltamOpt === 0) {
    resultado.semAcao = true;
    resultado.limiteInferior = 0;
    resultado.limiteInferiorDetalhes = { total: 0, porCadeia: 0, porCreditos: 0 };
    resultado.exaustiva = true;
    return resultado;
  }

  const bloqueios = diagnosticar(P);
  if (bloqueios.length > 0) {
    resultado.bloqueios = bloqueios;
    return resultado;
  }

  const inicio = estadoInicial(P);
  const lbDetalhes = detalharLimiteInferior(P, inicio);
  const lb0 = lbDetalhes.total;
  resultado.limiteInferior = lb0;
  resultado.limiteInferiorDetalhes = lbDetalhes;

  if (lb0 > P.maxSemestres) {
    resultado.bloqueios = [
      {
        id: null,
        nome: 'Prazo',
        motivo: 'prazo',
        mensagem: `Com os requisitos e os períodos de oferta, são necessários pelo menos ${lb0} semestres, mais que o prazo máximo considerado (${P.maxSemestres}).`,
        afetadas: [],
        impacto: 0
      }
    ];
    return resultado;
  }

  const montarSaidaRota = (est, perfil, rotulo, tipo, status, extra = {}) => {
    const asg = atribuicaoDe(reconstruir(est));
    const nAlvo = extra.nAlvo ?? Math.max(...asg.values(), 0);
    const reb = perfil === 'nenhum' ? { asg } : rebalancear(P, asg, nAlvo, perfil);
    return rotaParaSaida(P, reb.asg, { rotulo, tipo, status, ...extra });
  };

  if (estrategia === 'sugerida') {
    progresso({ fase: 'sugerida' });
    const ubSug = gulosa(P, 'sugerida');
    if (!ubSug) {
      resultado.bloqueios = [semRotaNoPrazo(P, lb0)];
      return resultado;
    }
    const saida = montarSaidaRota(ubSug, 'nenhum', 'Grade sugerida adaptada ao seu histórico', 'sugerida', 'plano');
    if (validarRota(params, saida).length === 0) {
      resultado.rotas.push(saida);
    } else {
      resultado.bloqueios = [semRotaNoPrazo(P, lb0)];
    }
    resultado.exaustiva = false;
    return resultado;
  }

  // Rota 1: mais rápida.
  progresso({ fase: 'gulosa' });
  const ub = melhorHeuristicaGulosa(P);

  progresso({ fase: 'busca' });
  let melhor = ub;
  let exaustivaBusca = false;
  if (!ub || ub.t > lb0) {
    const tempoRestante = busca.tempoMs == null ? null : Math.max(200, busca.tempoMs - (Date.now() - inicioGeral));
    const r = melhorarComBeam(P, ub, { ...busca, tempoMs: tempoRestante });
    melhor = r.melhor;
    exaustivaBusca = r.exaustiva;
  } else {
    exaustivaBusca = true; // atingiu o limite inferior
  }
  if (!melhor) {
    resultado.bloqueios = [semRotaNoPrazo(P, lb0)];
    return resultado;
  }

  const atingiuLb = melhor.t === lb0;
  const otima = atingiuLb || (exaustivaBusca && !P.optativasOmitidas);
  resultado.exaustiva = otima;
  const r1 = montarSaidaRota(melhor, 'rapida', 'Mais rápida', 'rapida', otima ? 'otima' : 'melhor-encontrada');
  resultado.rotas.push(r1);
  const N1 = r1.nSemestres;
  const vistas = new Set([r1.chave]);

  // Rota 2: carga mais leve (no máximo um semestre a mais).
  progresso({ fase: 'leve' });
  const totalCreditos = P.obrigatorias.reduce((s, x) => s + x.cr, 0) + P.faltamOpt;
  const maiorMateria = Math.max(0, ...P.itens.map((x) => x.cr));
  const capMin = Math.max(maiorMateria, Math.ceil(totalCreditos / (N1 + 1)));
  for (let cap = capMin; cap < P.maxCreditos && resultado.rotas.length < 2; cap++) {
    if (busca.tempoMs != null && Date.now() - inicioGeral > busca.tempoMs) break;
    const P2 = prepararProblema({ ...params, maxCreditos: cap });
    if (diagnosticar(P2).length > 0) continue;
    const ub2 = melhorHeuristicaGulosa(P2);
    let m2 = ub2;
    const lb2 = limiteInferiorEstado(P2, estadoInicial(P2));
    if (!ub2 || ub2.t > Math.max(N1 + 1, lb2)) {
      const tempoRestante = busca.tempoMs == null ? null : Math.max(200, busca.tempoMs - (Date.now() - inicioGeral));
      const r = melhorarComBeam(
        P2,
        ub2 && ub2.t <= N1 + 1 ? ub2 : null,
        {
          ...busca,
          largura: Math.min(busca.largura, 60),
          maxExpansoes: Math.min(busca.maxExpansoes, 1500),
          tempoMs: tempoRestante
        }
      );
      m2 = r.melhor ?? m2;
    }
    if (!m2 || m2.t > N1 + 1) continue;
    const asg = atribuicaoDe(reconstruir(m2));
    const nAlvo = Math.min(P2.maxSemestres, Math.max(m2.t, N1 + 1));
    const reb = rebalancear(P2, asg, nAlvo, 'leve');
    const saida = rotaParaSaida(P2, reb.asg, {
      rotulo: 'Carga mais leve',
      tipo: 'leve',
      status: 'alternativa',
      maxCreditosUsado: cap
    });
    if (vistas.has(saida.chave)) continue;
    if (validarRota({ ...params, maxCreditos: cap }, saida).length > 0) continue;
    vistas.add(saida.chave);
    resultado.rotas.push(saida);
  }

  // Rota 3: mais próxima da grade sugerida.
  progresso({ fase: 'sugerida' });
  const sug = gulosa(P, 'sugerida');
  if (sug) {
    const saida = montarSaidaRota(sug, 'nenhum', 'Mais próxima da grade sugerida', 'sugerida', 'alternativa');
    if (!vistas.has(saida.chave)) {
      vistas.add(saida.chave);
      resultado.rotas.push(saida);
    }
  }

  // Defesa final: nenhuma rota inválida chega à tela.
  const validas = [];
  for (const r of resultado.rotas) {
    const paramsValidacao = r.tipo === 'leve' && r.maxCreditosUsado != null ? { ...params, maxCreditos: r.maxCreditosUsado } : params;
    if (validarRota(paramsValidacao, r).length === 0) {
      validas.push(r);
    }
  }
  resultado.rotas = validas;
  return resultado;
}

function semRotaNoPrazo(P, lb) {
  return {
    id: null,
    nome: 'Prazo',
    motivo: 'prazo',
    mensagem: `Não foi encontrada rota em até ${P.maxSemestres} semestres com as restrições escolhidas (mínimo teórico: ${lb} semestres). Tente aumentar o máximo de créditos ou liberar horários.`,
    afetadas: [],
    impacto: 0
  };
}

/* ------------------------------------------------------------------ */
/* Dupla modalidade (Lic -> Bach, Bach -> Lic, Misto e Comparação)      */
/* ------------------------------------------------------------------ */

export const CAMINHOS_DUPLOS = ['lic-bach', 'bach-lic', 'misto'];

/**
 * Gera cópias das disciplinas com perfil sintético `misto` que exige a união das
 * obrigatórias da Licenciatura e do Bacharelado mais as optativas do rol da Licenciatura.
 */
export function criarDisciplinasMisto(disciplinas) {
  return disciplinas.map((d) => {
    const pLic = d.perfis?.licenciatura ?? null;
    const pBach = d.perfis?.bacharelado ?? null;
    let pMisto = null;
    if (pLic?.tipo === 'obrigatoria' || pBach?.tipo === 'obrigatoria') {
      const s = Math.min(pLic?.semestreSugerido ?? 99, pBach?.semestreSugerido ?? 99);
      pMisto = { tipo: 'obrigatoria', semestreSugerido: s < 99 ? s : null };
    } else if (pLic?.tipo === 'optativa') {
      pMisto = { tipo: 'optativa', semestreSugerido: null };
    }
    return { ...d, perfis: { ...(d.perfis ?? {}), misto: pMisto } };
  });
}

function modalidadeCumprida(disciplinas, indice, modalidade, modInfo, feitas) {
  let opt = 0;
  for (const d of disciplinas) {
    const p = perfilDe(d, modalidade);
    if (!p) continue;
    if (p.tipo === 'obrigatoria' && !feitas.has(d.id)) return false;
  }
  for (const id of feitas) {
    const d = indice.get(id);
    if (d && perfilDe(d, modalidade)?.tipo === 'optativa') opt += d.creditos;
  }
  return opt >= (modInfo?.creditosOptativas ?? 0);
}

/**
 * Calcula em qual etapa (0 = já concluída inicialmente, 1..N = semestre da rota, null = incompleta)
 * os requisitos de disciplinas da Licenciatura e do Bacharelado são atingidos.
 */
export function calcularMarcosDupla(disciplinas, modalidadeInfos, concluidasIniciais, rota) {
  const indice = new Map(disciplinas.map((d) => [d.id, d]));
  const feitas = new Set(concluidasIniciais ?? []);
  const modLic = modalidadeInfos?.licenciatura ?? null;
  const modBach = modalidadeInfos?.bacharelado ?? null;

  let marcoLicenciatura = modalidadeCumprida(disciplinas, indice, 'licenciatura', modLic, feitas) ? 0 : null;
  let marcoBacharelado = modalidadeCumprida(disciplinas, indice, 'bacharelado', modBach, feitas) ? 0 : null;

  for (const sem of rota?.semestres ?? []) {
    for (const item of sem.disciplinas ?? []) feitas.add(item.id);
    if (marcoLicenciatura === null && modalidadeCumprida(disciplinas, indice, 'licenciatura', modLic, feitas)) {
      marcoLicenciatura = sem.indice;
    }
    if (marcoBacharelado === null && modalidadeCumprida(disciplinas, indice, 'bacharelado', modBach, feitas)) {
      marcoBacharelado = sem.indice;
    }
  }
  return { marcoLicenciatura, marcoBacharelado };
}

/**
 * Valida uma rota de dupla modalidade contra Licenciatura, Bacharelado e regras de fase.
 */
export function validarRotaDupla(params, rota) {
  const {
    disciplinas,
    modalidadeInfos = {},
    periodoInicial = '1',
    maxCreditos,
    indisponibilidades = [],
    permitirSemHorario = true
  } = params;
  const violacoes = [];
  if (!rota || !Array.isArray(rota.semestres)) {
    return ['Rota inválida.'];
  }

  // Continuidade dos índices e períodos, e unicidade global.
  const vistas = new Set();
  rota.semestres.forEach((sem, k) => {
    const t = k + 1;
    if (sem.indice !== t) violacoes.push(`Semestre ${t}: índice inconsistente (${sem.indice}).`);
    const pEsp = periodoDoSemestre(periodoInicial, t);
    if (sem.periodo !== pEsp) violacoes.push(`Semestre ${t}: período esperado ${pEsp}, obteve ${sem.periodo}.`);
    for (const { id } of sem.disciplinas ?? []) {
      if (vistas.has(id)) violacoes.push(`Semestre ${t}: ${id} repetida na rota.`);
      vistas.add(id);
    }
  });

  const modLic = modalidadeInfos.licenciatura;
  const modBach = modalidadeInfos.bacharelado;
  const vLic = validarRota({
    disciplinas,
    modalidade: 'licenciatura',
    modalidadeInfo: modLic,
    concluidas: params.concluidas,
    cursando: params.cursando,
    periodoInicial,
    maxCreditos,
    indisponibilidades,
    permitirSemHorario
  }, rota);
  for (const v of vLic) violacoes.push(`[Licenciatura] ${v}`);

  const vBach = validarRota({
    disciplinas,
    modalidade: 'bacharelado',
    modalidadeInfo: modBach,
    concluidas: params.concluidas,
    cursando: params.cursando,
    periodoInicial,
    maxCreditos,
    indisponibilidades,
    permitirSemHorario
  }, rota);
  for (const v of vBach) violacoes.push(`[Bacharelado] ${v}`);

  if ((rota.caminho === 'lic-bach' || rota.caminho === 'bach-lic') && rota.fase1Semestres > 0) {
    const primeiraMod = rota.caminho === 'lic-bach' ? 'licenciatura' : 'bacharelado';
    const modInfo1 = primeiraMod === 'licenciatura' ? modLic : modBach;
    const rotaFase1 = { ...rota, semestres: rota.semestres.slice(0, rota.fase1Semestres) };
    const vF1 = validarRota({
      disciplinas,
      modalidade: primeiraMod,
      modalidadeInfo: modInfo1,
      concluidas: params.concluidas,
      cursando: params.cursando,
      periodoInicial,
      maxCreditos,
      indisponibilidades,
      permitirSemHorario
    }, rotaFase1);
    for (const v of vF1) violacoes.push(`[Fase 1 - ${primeiraMod}] ${v}`);
  }

  return violacoes;
}

function executarCaminhoSequencial(params, caminho, progresso) {
  const {
    disciplinas,
    indice,
    modalidadeInfos,
    periodoInicial = '1',
    maxCreditos,
    indisponibilidades = [],
    querLogo = [],
    adiar = [],
    permitirSemHorario = true,
    maxSemestres = 16,
    prazoRegulamentar = 12,
    busca
  } = params;

  const primeiraMod = caminho === 'lic-bach' ? 'licenciatura' : 'bacharelado';
  const segundaMod = caminho === 'lic-bach' ? 'bacharelado' : 'licenciatura';
  const nomeMod1 = primeiraMod === 'licenciatura' ? 'Licenciatura' : 'Bacharelado';
  const nomeMod2 = segundaMod === 'licenciatura' ? 'Licenciatura' : 'Bacharelado';
  const rotuloCaminho = caminho === 'lic-bach' ? 'Licenciatura → Bacharelado' : 'Bacharelado → Licenciatura';

  const concluidasBase = new Set(params.concluidas ?? []);
  const cursandoBase = new Set(params.cursando ?? []);
  const suposicaoCursando = [...cursandoBase].filter((id) => indice.has(id) && !concluidasBase.has(id));
  const feitasInicio = new Set([...concluidasBase, ...suposicaoCursando]);

  progresso({ fase: caminho, etapa: 1 });
  const buscaFase1 = busca?.tempoMs != null ? { ...busca, tempoMs: Math.max(400, Math.round(busca.tempoMs * 0.55)) } : busca;
  const r1 = planejar({
    disciplinas,
    indice,
    modalidade: primeiraMod,
    modalidadeInfo: modalidadeInfos[primeiraMod],
    concluidas: concluidasBase,
    cursando: cursandoBase,
    periodoInicial,
    maxCreditos,
    indisponibilidades,
    querLogo,
    adiar,
    permitirSemHorario,
    estrategia: 'minimizarSemestres',
    maxSemestres: Math.min(maxSemestres, 12),
    busca: buscaFase1
  });

  if (r1.bloqueios.length > 0 && !r1.semAcao && r1.rotas.length === 0) {
    return {
      caminho,
      rotulo: rotuloCaminho,
      rotas: [],
      limiteInferior: r1.limiteInferior,
      exaustiva: false,
      bloqueios: r1.bloqueios,
      suposicaoCursando,
      semAcao: false
    };
  }

  const base1 = r1.semAcao
    ? { semestres: [], status: 'otima', observacoes: [`${nomeMod1} já concluída anteriormente.`] }
    : r1.rotas[0];

  const semestres1 = (base1?.semestres ?? []).map((s, idx) => ({
    ...s,
    indice: idx + 1,
    fase: 1,
    faseRotulo: `Fase 1 (${nomeMod1})`
  }));
  const n1 = semestres1.length;
  const feitasApos1 = new Set(feitasInicio);
  for (const s of semestres1) {
    for (const item of s.disciplinas) feitasApos1.add(item.id);
  }

  progresso({ fase: caminho, etapa: 2 });
  const periodoFase2 = periodoDoSemestre(periodoInicial, n1 + 1);
  const maxRestante = Math.max(1, maxSemestres - n1);
  const buscaFase2 = busca?.tempoMs != null ? { ...busca, tempoMs: Math.max(400, Math.round(busca.tempoMs * 0.45)) } : busca;
  const r2 = planejar({
    disciplinas,
    indice,
    modalidade: segundaMod,
    modalidadeInfo: modalidadeInfos[segundaMod],
    concluidas: feitasApos1,
    cursando: new Set(),
    periodoInicial: periodoFase2,
    maxCreditos,
    indisponibilidades,
    querLogo,
    adiar,
    permitirSemHorario,
    estrategia: 'minimizarSemestres',
    maxSemestres: maxRestante,
    busca: buscaFase2
  });

  if (r2.bloqueios.length > 0 && !r2.semAcao && r2.rotas.length === 0) {
    return {
      caminho,
      rotulo: rotuloCaminho,
      rotas: [],
      limiteInferior: n1 + (r2.limiteInferior ?? 0),
      exaustiva: false,
      bloqueios: r2.bloqueios,
      suposicaoCursando,
      semAcao: false
    };
  }

  if (r1.semAcao && r2.semAcao) {
    return {
      caminho,
      rotulo: rotuloCaminho,
      rotas: [],
      limiteInferior: 0,
      exaustiva: true,
      bloqueios: [],
      suposicaoCursando,
      semAcao: true
    };
  }

  const opcoesFase2 = r2.semAcao
    ? [{ semestres: [], status: 'otima', observacoes: [`${nomeMod2} já integralizada ao final da Fase 1.`], tipo: 'rapida' }]
    : [r2.rotas[0]];

  const rotasMontadas = [];
  for (const f2 of opcoesFase2) {
    const semestres2 = (f2?.semestres ?? []).map((s, idx) => ({
      ...s,
      indice: n1 + idx + 1,
      fase: 2,
      faseRotulo: `Fase 2 (complementação ${nomeMod2})`
    }));
    const todosSemestres = [...semestres1, ...semestres2];
    const n2 = semestres2.length;
    const creditosPorSemestre = todosSemestres.map((s) => s.creditos);
    const pico = Math.max(0, ...creditosPorSemestre);
    const chave = todosSemestres.map((s) => s.disciplinas.map((d) => `${d.id}:${d.turmaId ?? ''}`).join(',')).join('|');
    const obs = [...new Set([...(base1?.observacoes ?? []), ...(f2?.observacoes ?? [])])];

    const otimo1 = r1.semAcao || base1?.status === 'otima';
    const otimo2 = r2.semAcao || f2?.status === 'otima';
    const rota = {
      caminho,
      rotulo: rotuloCaminho,
      tipo: caminho,
      status: otimo1 && otimo2 ? 'otima' : 'melhor-encontrada',
      primeiraModalidade: primeiraMod,
      segundaModalidade: segundaMod,
      fase1Semestres: n1,
      fase2Semestres: n2,
      nSemestres: todosSemestres.length,
      semestres: todosSemestres,
      creditosPorSemestre,
      pico,
      chave,
      observacoes: obs,
      acimaDoPrazo: todosSemestres.length > prazoRegulamentar
    };
    rota.marcos = calcularMarcosDupla(disciplinas, modalidadeInfos, feitasInicio, rota);
    if (validarRotaDupla(params, rota).length === 0) {
      rotasMontadas.push(rota);
    }
  }

  const lbSequencial = n1 + (r2.semAcao ? 0 : (r2.limiteInferior ?? 0));
  return {
    caminho,
    rotulo: rotuloCaminho,
    rotas: rotasMontadas,
    limiteInferior: lbSequencial,
    exaustiva: Boolean((r1.semAcao || r1.exaustiva) && (r2.semAcao || r2.exaustiva)),
    bloqueios: rotasMontadas.length === 0 ? [semRotaNoPrazo({ maxSemestres }, lbSequencial)] : [],
    suposicaoCursando,
    semAcao: false
  };
}

function executarCaminhoMisto(params, progresso) {
  const {
    disciplinas,
    indice,
    modalidadeInfos,
    periodoInicial = '1',
    maxCreditos,
    indisponibilidades = [],
    querLogo = [],
    adiar = [],
    permitirSemHorario = true,
    maxSemestres = 16,
    prazoRegulamentar = 12,
    estrategia = 'minimizarSemestres',
    busca
  } = params;

  const concluidasBase = new Set(params.concluidas ?? []);
  const cursandoBase = new Set(params.cursando ?? []);
  const feitasInicio = new Set([
    ...concluidasBase,
    ...[...cursandoBase].filter((id) => indice.has(id) && !concluidasBase.has(id))
  ]);

  progresso({ fase: 'misto' });
  const discMisto = criarDisciplinasMisto(disciplinas);
  const idxMisto = new Map(discMisto.map((d) => [d.id, d]));
  const optMisto = modalidadeInfos?.licenciatura?.creditosOptativas ?? 0;

  const res = planejar({
    disciplinas: discMisto,
    indice: idxMisto,
    modalidade: 'misto',
    modalidadeInfo: { creditosOptativas: optMisto },
    concluidas: concluidasBase,
    cursando: cursandoBase,
    periodoInicial,
    maxCreditos,
    indisponibilidades,
    querLogo,
    adiar,
    permitirSemHorario,
    estrategia,
    maxSemestres,
    busca
  }, (info) => progresso({ fase: 'misto', subfase: info?.fase }));

  if (res.semAcao) {
    return {
      caminho: 'misto',
      rotulo: 'Misto (Licenciatura + Bacharelado)',
      rotas: [],
      limiteInferior: 0,
      limiteInferiorDetalhes: res.limiteInferiorDetalhes,
      exaustiva: true,
      bloqueios: [],
      suposicaoCursando: res.suposicaoCursando,
      semAcao: true
    };
  }

  const rotasValidas = [];
  for (const r of res.rotas) {
    const rotuloVariante = r.tipo === 'rapida'
      ? 'Misto — Mais rápida'
      : r.tipo === 'leve'
        ? 'Misto — Carga mais leve'
        : 'Misto — Próxima da sugerida';
    const rota = {
      ...r,
      caminho: 'misto',
      rotulo: rotuloVariante,
      fase1Semestres: 0,
      fase2Semestres: 0,
      primeiraModalidade: null,
      segundaModalidade: null,
      semestres: r.semestres.map((s) => ({ ...s, fase: 0, faseRotulo: 'Misto (Lic + Bach)' })),
      acimaDoPrazo: r.nSemestres > prazoRegulamentar
    };
    rota.marcos = calcularMarcosDupla(disciplinas, modalidadeInfos, feitasInicio, rota);
    const paramsVal = r.tipo === 'leve' && r.maxCreditosUsado != null
      ? { ...params, maxCreditos: r.maxCreditosUsado }
      : params;
    if (validarRotaDupla(paramsVal, rota).length === 0) {
      rotasValidas.push(rota);
    }
  }

  return {
    caminho: 'misto',
    rotulo: 'Misto (Licenciatura + Bacharelado)',
    rotas: rotasValidas,
    limiteInferior: res.limiteInferior,
    limiteInferiorDetalhes: res.limiteInferiorDetalhes,
    exaustiva: res.exaustiva,
    bloqueios: rotasValidas.length === 0 ? res.bloqueios : [],
    suposicaoCursando: res.suposicaoCursando,
    semAcao: false
  };
}

/**
 * Planeja caminhos para concluir as duas modalidades (Lic -> Bach, Bach -> Lic, Misto ou Comparação).
 */
export function planejarDuplaModalidade(params, progresso = () => {}) {
  const {
    disciplinas,
    caminho = 'comparar',
    busca
  } = params;
  const indice = params.indice ?? new Map(disciplinas.map((d) => [d.id, d]));
  const completos = { ...params, indice };

  if (caminho === 'lic-bach' || caminho === 'bach-lic') {
    return { comparacao: false, ...executarCaminhoSequencial(completos, caminho, progresso) };
  }
  if (caminho === 'misto') {
    return { comparacao: false, ...executarCaminhoMisto(completos, progresso) };
  }

  // Modo comparar: calcula Lic->Bach, Bach->Lic e Misto lado a lado.
  const tempoTotal = busca?.tempoMs ?? null;
  const orcamentoSeq = tempoTotal != null ? Math.max(800, Math.round(tempoTotal * 0.28)) : null;
  const orcamentoMisto = tempoTotal != null ? Math.max(1000, Math.round(tempoTotal * 0.44)) : null;

  const buscaSeq = orcamentoSeq != null ? { ...(busca ?? {}), tempoMs: orcamentoSeq } : busca;
  const buscaMisto = orcamentoMisto != null ? { ...(busca ?? {}), tempoMs: orcamentoMisto } : busca;

  const resLicBach = executarCaminhoSequencial({ ...completos, busca: buscaSeq }, 'lic-bach', progresso);
  const resBachLic = executarCaminhoSequencial({ ...completos, busca: buscaSeq }, 'bach-lic', progresso);
  const resMisto = executarCaminhoMisto({ ...completos, busca: buscaMisto, estrategia: 'minimizarSemestres' }, progresso);

  const caminhos = {
    'lic-bach': resLicBach,
    'bach-lic': resBachLic,
    misto: resMisto
  };

  const rotas = [];
  if (resLicBach.rotas[0]) rotas.push(resLicBach.rotas[0]);
  if (resBachLic.rotas[0]) rotas.push(resBachLic.rotas[0]);
  if (resMisto.rotas[0]) rotas.push({ ...resMisto.rotas[0], rotulo: 'Misto (Lic + Bach juntas)' });

  const todosSemAcao = resLicBach.semAcao && resBachLic.semAcao && resMisto.semAcao;
  const bloqueios = rotas.length === 0
    ? [...resLicBach.bloqueios, ...resBachLic.bloqueios, ...resMisto.bloqueios].slice(0, 6)
    : [];

  const suposicaoCursando = resLicBach.suposicaoCursando ?? resMisto.suposicaoCursando ?? [];

  return {
    comparacao: true,
    caminho: 'comparar',
    caminhos,
    rotas,
    limiteInferior: resMisto.limiteInferior,
    limiteInferiorDetalhes: resMisto.limiteInferiorDetalhes,
    exaustiva: Boolean(resLicBach.exaustiva && resBachLic.exaustiva && resMisto.exaustiva),
    bloqueios,
    suposicaoCursando,
    semAcao: todosSemAcao
  };
}
