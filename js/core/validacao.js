// Validação de disciplinas, dados oficiais e arquivos importados. Sem dependência de DOM.

import { DIAS, horaValida, paraMinutos } from './tempo.js';
import { encontrarCiclo } from './grafo.js';

export const RX_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,19}$/;
export const LIMITES = {
  nome: 120,
  observacao: 600,
  creditos: 40,
  cargaHoraria: 1000,
  creditosMinimos: 400,
  turmas: 12,
  horariosPorTurma: 12,
  semestreSugerido: 12,
  requisitos: 30,
  materiasCriadas: 400,
  gradesSalvas: 100,
  nomeGrade: 80
};

const TIPOS = ['obrigatoria', 'optativa'];
const PERIODOS_VALIDOS = ['1', '2', 'ambos'];

function inteiro(v) {
  return typeof v === 'number' && Number.isInteger(v);
}

function texto(v, max) {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max;
}

/**
 * Valida uma disciplina. Devolve uma lista de { campo, mensagem }; lista vazia = válida.
 *
 * @param {object} d disciplina candidata
 * @param {object} opcoes
 * @param {Array}  opcoes.catalogo         disciplinas já existentes (para unicidade, referências e ciclos)
 * @param {string|null} [opcoes.idOriginal] id da disciplina que está sendo editada (ignorado na unicidade)
 * @param {string[]} opcoes.modalidades    ids de modalidades válidas
 * @param {boolean} [opcoes.exigirOferta]  true para matérias criadas pelo aluno
 */
export function validarDisciplina(d, { catalogo, idOriginal = null, modalidades, exigirOferta = true }) {
  const erros = [];
  const erro = (campo, mensagem) => erros.push({ campo, mensagem });
  if (!d || typeof d !== 'object') return [{ campo: 'geral', mensagem: 'Matéria inválida.' }];

  // Código
  if (typeof d.id !== 'string' || !RX_ID.test(d.id)) {
    erro('id', 'Código inválido: use de 2 a 20 caracteres (letras, números, ponto, hífen ou sublinhado), começando por letra ou número.');
  } else {
    const repetido = catalogo.find((o) => o.id.toLowerCase() === d.id.toLowerCase() && o.id !== idOriginal);
    if (repetido) erro('id', `Já existe uma matéria com o código ${repetido.id} (${repetido.nome}). Os códigos não podem se repetir.`);
  }

  if (!texto(d.nome, LIMITES.nome)) erro('nome', `Informe o nome (até ${LIMITES.nome} caracteres).`);
  if (!inteiro(d.creditos) || d.creditos < 1 || d.creditos > LIMITES.creditos) {
    erro('creditos', `Créditos deve ser um número inteiro de 1 a ${LIMITES.creditos}.`);
  }
  if (!inteiro(d.cargaHoraria) || d.cargaHoraria < 1 || d.cargaHoraria > LIMITES.cargaHoraria) {
    erro('cargaHoraria', `Carga horária deve ser um número inteiro de horas, de 1 a ${LIMITES.cargaHoraria}.`);
  }
  if (d.observacao != null && (typeof d.observacao !== 'string' || d.observacao.length > LIMITES.observacao)) {
    erro('observacao', `A observação deve ter até ${LIMITES.observacao} caracteres.`);
  }

  // Perfis por modalidade
  const perfis = d.perfis;
  if (!perfis || typeof perfis !== 'object' || Array.isArray(perfis)) {
    erro('perfis', 'Indique em qual modalidade a matéria se aplica.');
  } else {
    const chaves = Object.keys(perfis);
    if (chaves.length === 0) erro('perfis', 'Marque pelo menos uma modalidade em que a matéria se aplica.');
    for (const mod of chaves) {
      if (!modalidades.includes(mod)) {
        erro('perfis', `Modalidade desconhecida: ${mod}.`);
        continue;
      }
      const p = perfis[mod];
      if (!p || !TIPOS.includes(p.tipo)) erro('perfis', `Escolha obrigatória ou optativa para ${mod}.`);
      const s = p?.semestreSugerido;
      if (s != null && (!inteiro(s) || s < 1 || s > LIMITES.semestreSugerido)) {
        erro('perfis', `O semestre sugerido deve ser um inteiro de 1 a ${LIMITES.semestreSugerido} (ou ficar em branco).`);
      }
    }
  }

  // Oferta
  if (d.oferta == null) {
    if (exigirOferta) erro('oferta', 'Escolha o período de oferta: 1º semestre, 2º semestre ou ambos.');
  } else if (!PERIODOS_VALIDOS.includes(d.oferta)) {
    erro('oferta', 'O período de oferta deve ser "1", "2" ou "ambos".');
  }

  // Créditos mínimos
  if (d.creditosMinimos != null && (!inteiro(d.creditosMinimos) || d.creditosMinimos < 0 || d.creditosMinimos > LIMITES.creditosMinimos)) {
    erro('creditosMinimos', `Créditos mínimos deve ser um inteiro de 0 a ${LIMITES.creditosMinimos}.`);
  }

  // Requisitos
  const idsExistentes = new Set(catalogo.map((o) => o.id));
  for (const [campo, rotulo] of [['prerequisitos', 'Pré-requisito'], ['correquisitos', 'Correquisito']]) {
    const lista = d[campo] ?? [];
    if (!Array.isArray(lista) || lista.length > LIMITES.requisitos) {
      erro(campo, `${rotulo}s: lista inválida.`);
      continue;
    }
    const vistos = new Set();
    for (const r of lista) {
      if (typeof r !== 'string' || !idsExistentes.has(r)) {
        erro(campo, `${rotulo} desconhecido: ${String(r)}. Escolha uma matéria existente.`);
      } else if (r === d.id) {
        erro(campo, `Uma matéria não pode ser ${rotulo.toLowerCase()} dela mesma.`);
      } else if (vistos.has(r)) {
        erro(campo, `${rotulo} repetido: ${r}.`);
      }
      vistos.add(r);
    }
  }
  const pre = new Set(d.prerequisitos ?? []);
  for (const c of d.correquisitos ?? []) {
    if (pre.has(c)) erro('correquisitos', `${c} não pode ser pré-requisito e correquisito ao mesmo tempo.`);
  }

  // Turmas
  const turmas = d.turmas ?? [];
  if (!Array.isArray(turmas) || turmas.length > LIMITES.turmas) {
    erro('turmas', `Lista de turmas inválida (máximo ${LIMITES.turmas}).`);
  } else {
    const idsTurma = new Set();
    turmas.forEach((t, i) => {
      const rotulo = `Turma ${i + 1}`;
      if (!t || typeof t.id !== 'string' || t.id.trim() === '' || t.id.length > 12) {
        erro('turmas', `${rotulo}: informe um identificador de até 12 caracteres.`);
      } else if (idsTurma.has(t.id)) {
        erro('turmas', `${rotulo}: o identificador "${t.id}" está repetido.`);
      } else {
        idsTurma.add(t.id);
      }
      const hs = t?.horarios;
      if (!Array.isArray(hs) || hs.length === 0 || hs.length > LIMITES.horariosPorTurma) {
        erro('turmas', `${rotulo}: informe de 1 a ${LIMITES.horariosPorTurma} horários.`);
        return;
      }
      hs.forEach((h, j) => {
        const r = `${rotulo}, horário ${j + 1}`;
        if (!h || !DIAS.includes(h.dia)) {
          erro('turmas', `${r}: escolha o dia da semana.`);
          return;
        }
        if (!horaValida(h.inicio) || !horaValida(h.fim)) {
          erro('turmas', `${r}: use o formato HH:MM (por exemplo 08:00).`);
          return;
        }
        if (paraMinutos(h.inicio) >= paraMinutos(h.fim)) {
          erro('turmas', `${r}: o início (${h.inicio}) deve ser anterior ao fim (${h.fim}).`);
        }
      });
      // Encontros da mesma turma não podem se sobrepor.
      for (let a = 0; a < hs.length; a++) {
        for (let b = a + 1; b < hs.length; b++) {
          const x = hs[a];
          const y = hs[b];
          if (x?.dia === y?.dia && horaValida(x.inicio) && horaValida(x.fim) && horaValida(y.inicio) && horaValida(y.fim)) {
            if (paraMinutos(x.inicio) < paraMinutos(y.fim) && paraMinutos(y.inicio) < paraMinutos(x.fim)) {
              erro('turmas', `${rotulo}: os horários ${a + 1} e ${b + 1} se sobrepõem no mesmo dia.`);
            }
          }
        }
      }
    });
  }

  // Ciclos de requisitos (só se os campos básicos estiverem íntegros).
  if (!erros.some((e) => ['id', 'prerequisitos', 'correquisitos'].includes(e.campo))) {
    const outras = catalogo.filter((o) => o.id !== idOriginal);
    const ciclo = encontrarCiclo([...outras, { id: d.id, prerequisitos: d.prerequisitos ?? [], correquisitos: d.correquisitos ?? [] }]);
    if (ciclo) {
      erro('prerequisitos', `Os requisitos formariam um ciclo: ${ciclo.join(' \u2192 ')}. Uma matéria não pode exigir, direta ou indiretamente, a si mesma.`);
    }
  }
  return erros;
}

/** Valida o conteúdo de data/disciplinas.json (dados oficiais). */
export function validarDisciplinasOficiais(obj, modalidades) {
  const erros = [];
  if (!obj || obj.versao !== 1 || !Array.isArray(obj.disciplinas)) {
    return ['data/disciplinas.json deve ter { "versao": 1, "disciplinas": [...] }.'];
  }
  const vistos = [];
  for (const d of obj.disciplinas) {
    const es = validarDisciplina(d, { catalogo: vistos, modalidades, exigirOferta: false });
    // Referências a disciplinas que ainda não apareceram na lista não são erro: revalida depois.
    for (const e of es) {
      if (e.campo === 'prerequisitos' || e.campo === 'correquisitos') continue;
      erros.push(`${d?.id ?? '?'}: ${e.mensagem}`);
    }
    if (d && typeof d.id === 'string') vistos.push(d);
  }
  const ids = new Set(vistos.map((d) => d.id));
  for (const d of vistos) {
    for (const [campo, rotulo] of [['prerequisitos', 'pré-requisito'], ['correquisitos', 'correquisito']]) {
      const lista = d[campo] ?? [];
      if (!Array.isArray(lista)) {
        erros.push(`${d.id}: ${rotulo}s deve ser uma lista.`);
        continue;
      }
      const vistosReq = new Set();
      for (const r of lista) {
        if (typeof r !== 'string' || !ids.has(r)) {
          erros.push(`${d.id}: ${rotulo} ${String(r)} não existe em disciplinas.json.`);
        } else if (r === d.id) {
          erros.push(`${d.id}: uma matéria não pode ser ${rotulo} dela mesma.`);
        } else if (vistosReq.has(r)) {
          erros.push(`${d.id}: ${rotulo} repetido (${r}).`);
        }
        vistosReq.add(r);
      }
    }
    const pre = new Set(Array.isArray(d.prerequisitos) ? d.prerequisitos : []);
    for (const c of Array.isArray(d.correquisitos) ? d.correquisitos : []) {
      if (pre.has(c)) erros.push(`${d.id}: ${c} não pode ser pré-requisito e correquisito ao mesmo tempo.`);
    }
  }
  const ciclo = encontrarCiclo(vistos);
  if (ciclo) erros.push(`Ciclo de requisitos nos dados oficiais: ${ciclo.join(' \u2192 ')}.`);
  return erros;
}

export function validarCurso(obj) {
  const erros = [];
  if (!obj || obj.versao !== 1) return ['data/curso.json deve ter "versao": 1.'];
  if (!Array.isArray(obj.modalidades) || obj.modalidades.length === 0) erros.push('curso.json: informe ao menos uma modalidade.');
  for (const m of obj.modalidades ?? []) {
    if (!m.id || !m.nome) erros.push('curso.json: cada modalidade precisa de id e nome.');
    if (!inteiro(m.creditosOptativas) || m.creditosOptativas < 0) erros.push(`curso.json: creditosOptativas inválido em ${m.id}.`);
    if (!inteiro(m.horasAtividades) || m.horasAtividades < 0) erros.push(`curso.json: horasAtividades inválido em ${m.id}.`);
  }
  if (!inteiro(obj.limiteCreditosSemestre) || obj.limiteCreditosSemestre < 1) erros.push('curso.json: limiteCreditosSemestre inválido.');
  if (typeof obj.dadosExemplo !== 'boolean') erros.push('curso.json: dadosExemplo deve ser true ou false.');
  return erros;
}

/** Valida data/planos.json. */
const MODALIDADES_ALVO_PLANO = ['atual', 'licenciatura', 'bacharelado', 'lic-bach', 'bach-lic', 'misto', 'comparar'];

export function validarPlanos(obj) {
  if (!obj || obj.versao !== 1 || !Array.isArray(obj.planos)) return ['data/planos.json deve ter { "versao": 1, "planos": [...] }.'];
  const erros = [];
  const ids = new Set();
  for (const p of obj.planos) {
    if (!p.id || ids.has(p.id)) erros.push(`planos.json: id ausente ou repetido (${p.id}).`);
    ids.add(p.id);
    if (!p.nome) erros.push(`planos.json: plano ${p.id} sem nome.`);
    if (!['sugerida', 'minimizarSemestres'].includes(p.estrategia)) erros.push(`planos.json: estratégia desconhecida em ${p.id}.`);
    if (p.modalidadeAlvo != null && !MODALIDADES_ALVO_PLANO.includes(p.modalidadeAlvo)) {
      erros.push(`planos.json: modalidadeAlvo desconhecida em ${p.id} (${p.modalidadeAlvo}).`);
    }
    const mc = p.opcoes?.maxCreditos;
    if (mc != null && mc !== 'limite' && (!inteiro(mc) || mc < 1)) erros.push(`planos.json: maxCreditos inválido em ${p.id}.`);
  }
  return erros;
}
