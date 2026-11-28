// Progresso até a formatura e matérias liberadas. Sem dependência de DOM.

import { perfilDe } from './catalogo.js';
import { avaliarRequisitos, creditosConcluidos } from './regras.js';
import { mapaDependentes } from './grafo.js';

/** Conjuntos de ids a partir do mapa de histórico { id: 'concluida'|'cursando' }. */
export function conjuntosDoHistorico(historico, indice) {
  const concluidas = new Set();
  const cursando = new Set();
  for (const [id, sit] of Object.entries(historico ?? {})) {
    if (!indice.has(id)) continue;
    if (sit === 'concluida') concluidas.add(id);
    else if (sit === 'cursando') cursando.add(id);
  }
  return { concluidas, cursando };
}

/**
 * Progresso do aluno numa modalidade.
 * "Obrigatórias" inclui os estágios, que aparecem separados no resumo.
 */
export function calcularProgresso({ disciplinas, indice, modalidade, modalidadeInfo, historico, atividadesHoras = 0 }) {
  const { concluidas, cursando } = conjuntosDoHistorico(historico, indice);
  const grupos = {
    obrigatorias: { rotulo: 'Disciplinas obrigatórias', total: 0, concluidos: 0, cursando: 0, restantes: [] },
    estagio: { rotulo: 'Estágio supervisionado', total: 0, concluidos: 0, cursando: 0, restantes: [] }
  };
  let optativasConcluidas = 0;
  let optativasCursando = 0;
  for (const d of disciplinas) {
    const perfil = perfilDe(d, modalidade);
    if (!perfil) continue;
    if (perfil.tipo === 'obrigatoria') {
      const g = d.categoria === 'estagio' ? grupos.estagio : grupos.obrigatorias;
      g.total += d.creditos;
      if (concluidas.has(d.id)) g.concluidos += d.creditos;
      else if (cursando.has(d.id)) g.cursando += d.creditos;
      else g.restantes.push(d.id);
    } else if (perfil.tipo === 'optativa') {
      if (concluidas.has(d.id)) optativasConcluidas += d.creditos;
      else if (cursando.has(d.id)) optativasCursando += d.creditos;
    }
  }
  const optNecessarios = modalidadeInfo?.creditosOptativas ?? 0;
  const optativas = {
    rotulo: 'Optativas',
    total: optNecessarios,
    concluidos: Math.min(optativasConcluidas, optNecessarios),
    excedente: Math.max(0, optativasConcluidas - optNecessarios),
    cursando: Math.min(optativasCursando, Math.max(0, optNecessarios - optativasConcluidas)),
    restantes: []
  };
  const horasNecessarias = modalidadeInfo?.horasAtividades ?? 0;
  const atividades = {
    rotulo: modalidadeInfo?.nomeAtividades ?? 'Atividades complementares',
    totalHoras: horasNecessarias,
    horas: Math.min(atividadesHoras, horasNecessarias)
  };
  const totalCreditos = grupos.obrigatorias.total + grupos.estagio.total + optativas.total;
  const feitos = grupos.obrigatorias.concluidos + grupos.estagio.concluidos + optativas.concluidos;
  const emAndamento = grupos.obrigatorias.cursando + grupos.estagio.cursando + optativas.cursando;
  const faltamCreditos = totalCreditos - feitos;
  return {
    obrigatorias: grupos.obrigatorias,
    estagio: grupos.estagio,
    optativas,
    atividades,
    totalCreditos,
    creditosConcluidos: feitos,
    creditosEmAndamento: emAndamento,
    creditosFaltantes: faltamCreditos,
    percentual: totalCreditos > 0 ? Math.round((feitos / totalCreditos) * 1000) / 10 : 0,
    creditosTotaisConcluidos: creditosConcluidos(indice, concluidas)
  };
}

/**
 * Matérias não feitas cujos requisitos já estão cumpridos.
 * Correquisitos contam se estiverem cumpridos ou se o próprio correquisito também puder ser cursado agora.
 * Não considera oferta nem horário.
 */
export function materiasLiberadas({ disciplinas, indice, concluidas, cursando = new Set() }) {
  const ctx = { indice, concluidas, cursando };
  const base = new Set();
  for (const d of disciplinas) {
    if (concluidas.has(d.id) || cursando.has(d.id)) continue;
    const { pendencias } = avaliarRequisitos(d, ctx, new Set());
    if (pendencias.every((p) => p.tipo === 'correquisito')) base.add(d.id);
  }
  // Correquisito precisa estar feito/cursando ou entre os liberados.
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (const id of [...base]) {
      const d = indice.get(id);
      for (const c of d.correquisitos ?? []) {
        if (concluidas.has(c) || cursando.has(c) || base.has(c)) continue;
        base.delete(id);
        mudou = true;
        break;
      }
    }
  }
  return disciplinas.filter((d) => base.has(d.id));
}

/** Matérias que passam a ser liberadas quando `id` é concluída (além das já liberadas). */
export function liberadasAoConcluir(id, { disciplinas, indice, concluidas, cursando = new Set() }) {
  if (concluidas.has(id)) return [];
  const antes = new Set(materiasLiberadas({ disciplinas, indice, concluidas, cursando }).map((d) => d.id));
  const depois = materiasLiberadas({ disciplinas, indice, concluidas: new Set([...concluidas, id]), cursando });
  return depois.filter((d) => !antes.has(d.id) && d.id !== id);
}

/** Matérias com semestre sugerido anterior ao informado e que ainda não foram feitas (obrigatórias). */
export function obrigatoriasDosSemestresAnteriores(disciplinas, modalidade, semestre) {
  return disciplinas.filter((d) => {
    const p = perfilDe(d, modalidade);
    return p && p.tipo === 'obrigatoria' && p.semestreSugerido != null && p.semestreSugerido < semestre;
  });
}

/** Agrupa disciplinas por semestre sugerido na modalidade (chave null = sem semestre). */
export function agruparPorSemestre(disciplinas, modalidade) {
  const grupos = new Map();
  for (const d of disciplinas) {
    const p = perfilDe(d, modalidade);
    if (!p) continue;
    const chave = p.tipo === 'obrigatoria' && p.semestreSugerido != null ? p.semestreSugerido : null;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(d);
  }
  return grupos;
}

/**
 * Progresso combinado considerando ambas as modalidades (Licenciatura + Bacharelado).
 * Reutiliza calcularProgresso para cada habilitação e agrega os blocos sem dupla contagem.
 */
export function calcularProgressoDuplo({ disciplinas, indice, modalidadesPorId, historico, atividadesHoras = 0 }) {
  const modLic = modalidadesPorId?.licenciatura || null;
  const modBach = modalidadesPorId?.bacharelado || null;
  const licenciatura = calcularProgresso({
    disciplinas,
    indice,
    modalidade: 'licenciatura',
    modalidadeInfo: modLic,
    historico,
    atividadesHoras
  });
  const bacharelado = calcularProgresso({
    disciplinas,
    indice,
    modalidade: 'bacharelado',
    modalidadeInfo: modBach,
    historico,
    atividadesHoras
  });

  const { concluidas, cursando } = conjuntosDoHistorico(historico, indice);
  const novoBloco = (rotulo) => ({ rotulo, total: 0, concluidos: 0, cursando: 0, restantes: [] });
  const comuns = novoBloco('Núcleo comum (ambas)');
  const soLicenciatura = novoBloco('Específicas da Licenciatura (sem estágio)');
  const estagio = novoBloco('Estágio supervisionado (Licenciatura)');
  const soBacharelado = novoBloco('Específicas do Bacharelado');

  let optLicFeitos = 0;
  let optLicCursando = 0;

  for (const d of disciplinas) {
    const pLic = perfilDe(d, 'licenciatura');
    const pBach = perfilDe(d, 'bacharelado');
    const obgLic = pLic?.tipo === 'obrigatoria';
    const obgBach = pBach?.tipo === 'obrigatoria';

    let alvo = null;
    if (obgLic && obgBach) alvo = comuns;
    else if (obgLic) alvo = d.categoria === 'estagio' ? estagio : soLicenciatura;
    else if (obgBach) alvo = soBacharelado;

    if (alvo) {
      alvo.total += d.creditos;
      if (concluidas.has(d.id)) alvo.concluidos += d.creditos;
      else if (cursando.has(d.id)) alvo.cursando += d.creditos;
      else alvo.restantes.push(d.id);
    } else if (pLic?.tipo === 'optativa') {
      if (concluidas.has(d.id)) optLicFeitos += d.creditos;
      else if (cursando.has(d.id)) optLicCursando += d.creditos;
    }
  }

  const optNecessarios = Math.max(modLic?.creditosOptativas ?? 0, modBach?.creditosOptativas ?? 0);
  const optativasLic = {
    rotulo: 'Optativas válidas para ambas (rol da Licenciatura)',
    total: optNecessarios,
    concluidos: Math.min(optLicFeitos, optNecessarios),
    excedente: Math.max(0, optLicFeitos - optNecessarios),
    cursando: Math.min(optLicCursando, Math.max(0, optNecessarios - optLicFeitos)),
    restantes: []
  };

  const blocos = [comuns, soLicenciatura, estagio, soBacharelado, optativasLic];
  const totalCreditos = blocos.reduce((s, b) => s + b.total, 0);
  const creditosConcluidos = blocos.reduce((s, b) => s + b.concluidos, 0);
  const creditosEmAndamento = blocos.reduce((s, b) => s + b.cursando, 0);
  const creditosFaltantes = Math.max(0, totalCreditos - creditosConcluidos);

  return {
    licenciatura,
    bacharelado,
    comuns,
    soLicenciatura,
    estagio,
    soBacharelado,
    optativasLic,
    totalCreditos,
    creditosConcluidos,
    creditosEmAndamento,
    creditosFaltantes,
    percentual: totalCreditos > 0 ? Math.round((creditosConcluidos / totalCreditos) * 1000) / 10 : 0,
    licenciaturaConcluida: licenciatura.creditosFaltantes === 0,
    bachareladoConcluido: bacharelado.creditosFaltantes === 0
  };
}

export { mapaDependentes };
