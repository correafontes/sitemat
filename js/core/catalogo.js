// Catálogo de disciplinas: junta as oficiais (data/disciplinas.json) com as criadas pelo aluno.
// Sem dependência de DOM.

export const PERIODOS = ['1', '2', 'ambos'];

/**
 * @param {Array} oficiais disciplinas de data/disciplinas.json
 * @param {Array} criadas  disciplinas criadas pelo aluno (localStorage)
 * @returns {{disciplinas: Array, indice: Map<string, object>, ignoradas: Array<{id:string, motivo:string}>}}
 */
export function montarCatalogo(oficiais, criadas = []) {
  const disciplinas = [];
  const indice = new Map();
  const ignoradas = [];
  for (const d of oficiais) {
    if (indice.has(d.id.toLowerCase())) continue;
    const copia = { ...d, origem: 'oficial' };
    disciplinas.push(copia);
    indice.set(d.id.toLowerCase(), copia);
  }
  for (const d of criadas) {
    if (indice.has(d.id.toLowerCase())) {
      ignoradas.push({
        id: d.id,
        motivo: 'O código já existe nos dados oficiais ou em outra matéria criada; a matéria criada foi ignorada.'
      });
      continue;
    }
    const copia = { ...d, origem: 'criada' };
    disciplinas.push(copia);
    indice.set(d.id.toLowerCase(), copia);
  }
  // O índice público usa o id exato como chave.
  const indiceExato = new Map(disciplinas.map((d) => [d.id, d]));
  return { disciplinas, indice: indiceExato, ignoradas };
}

/** Perfil da disciplina numa modalidade: { tipo, semestreSugerido } ou null se não se aplica. */
export function perfilDe(disc, modalidade) {
  if (!disc || !modalidade) return null;
  const p = disc.perfis?.[modalidade];
  return p ?? null;
}

export function tipoDe(disc, modalidade) {
  return perfilDe(disc, modalidade)?.tipo ?? null;
}

/** A disciplina tem alguma turma conhecida ou horário pendente (pode entrar numa grade)? */
export function temOferta(disc) {
  return disc.oferta === '1' || disc.oferta === '2' || disc.oferta === 'ambos';
}

export function ofertadaNoPeriodo(disc, periodo) {
  if (!temOferta(disc)) return false;
  return disc.oferta === 'ambos' || disc.oferta === periodo;
}

export function rotuloOferta(disc) {
  if (disc.oferta === '1') return '1º semestre';
  if (disc.oferta === '2') return '2º semestre';
  if (disc.oferta === 'ambos') return '1º e 2º semestres';
  return 'sem oferta publicada';
}

export function nomeComCodigo(disc) {
  return `${disc.nome} (${disc.id})`;
}

/** Soma de créditos / carga horária de uma lista de disciplinas. */
export function totais(lista) {
  let creditos = 0;
  let cargaHoraria = 0;
  for (const d of lista) {
    creditos += d.creditos;
    cargaHoraria += d.cargaHoraria;
  }
  return { creditos, cargaHoraria };
}

/** Escolhe uma turma que não conflite com as já escolhidas; se todas conflitarem, a primeira. */
export function turmaInicial(disc, conflitaCom) {
  if (!disc.turmas || disc.turmas.length === 0) return null;
  for (const t of disc.turmas) {
    if (!conflitaCom(t)) return t.id;
  }
  return disc.turmas[0].id;
}
