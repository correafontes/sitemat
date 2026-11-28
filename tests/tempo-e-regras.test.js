import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { horariosConflitam } from '../js/core/tempo.js';
import { montarCatalogo } from '../js/core/catalogo.js';
import {
  conflitosEntreTurmas,
  analisarGrade,
  situacaoDisciplina,
  podeCursarNoPeriodo,
  turmaCabeNaGrade,
  turmaEmIndisponibilidade
} from '../js/core/regras.js';

function criarCatalogoTeste() {
  const materias = [
    {
      id: 'MAT101',
      nome: 'Cálculo I',
      creditos: 6,
      cargaHoraria: 90,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 1 } },
      prerequisitos: [],
      correquisitos: [],
      creditosMinimos: 0,
      oferta: '1',
      turmas: [
        { id: 'A', horarios: [{ dia: 'seg', inicio: '14:00', fim: '16:00' }] }
      ]
    },
    {
      id: 'MAT102',
      nome: 'Vetores',
      creditos: 4,
      cargaHoraria: 60,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 1 } },
      prerequisitos: [],
      correquisitos: [],
      creditosMinimos: 0,
      oferta: 'ambos',
      turmas: [
        { id: 'A', horarios: [{ dia: 'seg', inicio: '15:00', fim: '17:00' }] },
        { id: 'B', horarios: [{ dia: 'seg', inicio: '16:00', fim: '18:00' }] }
      ]
    },
    {
      id: 'MAT201',
      nome: 'Cálculo II',
      creditos: 6,
      cargaHoraria: 90,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 2 } },
      prerequisitos: ['MAT101'],
      correquisitos: ['MAT202'],
      creditosMinimos: 0,
      oferta: '2',
      turmas: [
        { id: 'A', horarios: [{ dia: 'ter', inicio: '08:00', fim: '10:00' }] }
      ]
    },
    {
      id: 'MAT202',
      nome: 'Álgebra Linear I',
      creditos: 4,
      cargaHoraria: 60,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 2 } },
      prerequisitos: [],
      correquisitos: [],
      creditosMinimos: 0,
      oferta: 'ambos',
      turmas: [
        { id: 'A', horarios: [{ dia: 'qua', inicio: '08:00', fim: '10:00' }] }
      ]
    },
    {
      id: 'MAT301',
      nome: 'Estágio',
      creditos: 8,
      cargaHoraria: 120,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 3 } },
      prerequisitos: [],
      correquisitos: [],
      creditosMinimos: 6,
      oferta: 'ambos',
      turmas: [
        { id: 'A', horarios: [{ dia: 'qui', inicio: '10:00', fim: '12:00' }] }
      ]
    },
    {
      id: 'GA1',
      nome: 'Conjunta A',
      creditos: 4,
      cargaHoraria: 60,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 1 } },
      prerequisitos: [],
      correquisitos: [],
      creditosMinimos: 0,
      oferta: 'ambos',
      turmas: [
        { id: 'A', grupoAula: 'GA-UNESP', horarios: [{ dia: 'sex', inicio: '08:00', fim: '10:00' }] }
      ]
    },
    {
      id: 'GA2',
      nome: 'Conjunta B',
      creditos: 4,
      cargaHoraria: 60,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 1 } },
      prerequisitos: [],
      correquisitos: [],
      creditosMinimos: 0,
      oferta: 'ambos',
      turmas: [
        { id: 'A', grupoAula: 'GA-UNESP', horarios: [{ dia: 'sex', inicio: '08:00', fim: '10:00' }] }
      ]
    }
  ];
  return montarCatalogo(materias);
}

describe('Regras de horário (tempo.js e regras.js)', () => {
  it('seg 14:00-16:00 conflita com 15:00-17:00 e não conflita com 16:00-18:00', () => {
    const a = { dia: 'seg', inicio: '14:00', fim: '16:00' };
    const bConflito = { dia: 'seg', inicio: '15:00', fim: '17:00' };
    const cLimite = { dia: 'seg', inicio: '16:00', fim: '18:00' };
    const dOutroDia = { dia: 'ter', inicio: '14:00', fim: '16:00' };

    assert.equal(horariosConflitam(a, bConflito), true);
    assert.equal(horariosConflitam(bConflito, a), true);
    assert.equal(horariosConflitam(a, cLimite), false);
    assert.equal(horariosConflitam(cLimite, a), false);
    assert.equal(horariosConflitam(a, dOutroDia), false);
  });

  it('conflitosEntreTurmas e turmaCabeNaGrade detectam sobreposição corretamente', () => {
    const { indice } = criarCatalogoTeste();
    const m1 = indice.get('MAT101');
    const m2 = indice.get('MAT102');

    assert.equal(conflitosEntreTurmas(m1.turmas[0], m2.turmas[0]).length, 1);
    assert.equal(conflitosEntreTurmas(m1.turmas[0], m2.turmas[1]).length, 0);

    const grade = [{ id: 'MAT101', turmaId: 'A' }];
    assert.equal(turmaCabeNaGrade(m2, m2.turmas[0], grade, indice), false);
    assert.equal(turmaCabeNaGrade(m2, m2.turmas[1], grade, indice), true);
  });

  it('turmaEmIndisponibilidade verifica choques com dias/horários bloqueados', () => {
    const { indice } = criarCatalogoTeste();
    const m1 = indice.get('MAT101');
    assert.deepEqual(
      turmaEmIndisponibilidade(m1.turmas[0], [{ dia: 'seg', inicio: '15:00', fim: '17:00' }]),
      { dia: 'seg', inicio: '15:00', fim: '17:00' }
    );
    assert.equal(
      turmaEmIndisponibilidade(m1.turmas[0], [{ dia: 'seg', inicio: '16:00', fim: '18:00' }]),
      null
    );
  });

  it('disciplinas no mesmo grupoAula não geram conflito na análise de grade', () => {
    const { indice } = criarCatalogoTeste();
    const res = analisarGrade({
      indice,
      selecao: [
        { id: 'GA1', turmaId: 'A' },
        { id: 'GA2', turmaId: 'A' }
      ],
      concluidas: new Set(),
      cursando: new Set(),
      periodo: '1'
    });
    const choques = res.avisos.filter((a) => a.tipo === 'conflito-horario');
    assert.equal(choques.length, 0);
  });
});

describe('Regras de pré-requisitos, correquisitos, cursando e créditos', () => {
  it('detecta conflito na grade identificando ambas as matérias', () => {
    const { indice } = criarCatalogoTeste();
    const res = analisarGrade({
      indice,
      selecao: [
        { id: 'MAT101', turmaId: 'A' },
        { id: 'MAT102', turmaId: 'A' }
      ],
      concluidas: new Set(),
      cursando: new Set(),
      periodo: '1'
    });
    const choques = res.avisos.filter((a) => a.tipo === 'conflito-horario');
    assert.equal(choques.length, 1);
    assert.equal(choques[0].gravidade, 'erro');
    assert.ok(choques[0].disciplinas.includes('MAT101'));
    assert.ok(choques[0].disciplinas.includes('MAT102'));
  });

  it('pré-requisito ausente ou na mesma grade gera erro especificando o faltante', () => {
    const { indice } = criarCatalogoTeste();

    const semNada = analisarGrade({
      indice,
      selecao: [{ id: 'MAT201', turmaId: 'A' }],
      concluidas: new Set(),
      cursando: new Set(),
      periodo: '2'
    });
    const faltandoPre = semNada.avisos.find((a) => a.tipo === 'prerequisito');
    const faltandoCo = semNada.avisos.find((a) => a.tipo === 'correquisito');
    assert.ok(faltandoPre);
    assert.ok(faltandoPre.mensagem.includes('MAT101'));
    assert.ok(faltandoCo);
    assert.ok(faltandoCo.mensagem.includes('MAT202'));

    const mesmoSemestre = analisarGrade({
      indice,
      selecao: [
        { id: 'MAT101', turmaId: 'A' },
        { id: 'MAT201', turmaId: 'A' },
        { id: 'MAT202', turmaId: 'A' }
      ],
      concluidas: new Set(),
      cursando: new Set(),
      periodo: '2'
    });
    assert.equal(mesmoSemestre.avisos.some((a) => a.tipo === 'prerequisito'), true);
    assert.equal(mesmoSemestre.avisos.some((a) => a.tipo === 'correquisito'), false);
  });

  it('cursando libera próximo semestre com aviso de suposição de aprovação', () => {
    const { indice } = criarCatalogoTeste();
    const ctx = { indice, concluidas: new Set(), cursando: new Set(['MAT101']) };

    const sit = situacaoDisciplina(indice.get('MAT201'), ctx, new Set(['MAT202']));
    assert.equal(sit.estado, 'disponivel');
    assert.deepEqual([...sit.supostas], ['MAT101']);

    assert.equal(podeCursarNoPeriodo(indice.get('MAT201'), ctx, new Set(['MAT202']), '2'), true);
    assert.equal(podeCursarNoPeriodo(indice.get('MAT201'), ctx, new Set(['MAT202']), '1'), false);

    const res = analisarGrade({
      indice,
      selecao: [
        { id: 'MAT201', turmaId: 'A' },
        { id: 'MAT202', turmaId: 'A' }
      ],
      concluidas: new Set(),
      cursando: new Set(['MAT101']),
      periodo: '2'
    });
    assert.equal(res.avisos.some((a) => a.tipo === 'prerequisito'), false);
    assert.equal(res.avisos.some((a) => a.tipo === 'suposicao-aprovacao'), true);

    const resEstagio = analisarGrade({
      indice,
      selecao: [{ id: 'MAT301', turmaId: 'A' }],
      concluidas: new Set(),
      cursando: new Set(['MAT101']),
      periodo: '2'
    });
    assert.equal(resEstagio.avisos.some((a) => a.tipo === 'creditos-minimos'), false);
    assert.equal(resEstagio.avisos.some((a) => a.tipo === 'suposicao-aprovacao'), true);
  });

  it('detecta matéria já concluída, período não ofertado e excesso de créditos', () => {
    const { indice } = criarCatalogoTeste();
    const res = analisarGrade({
      indice,
      selecao: [
        { id: 'MAT101', turmaId: 'A' },
        { id: 'MAT102', turmaId: 'B' }
      ],
      concluidas: new Set(['MAT101']),
      cursando: new Set(),
      limiteCreditos: 8,
      periodo: '2'
    });
    assert.equal(res.totais.creditos, 10);
    assert.equal(res.avisos.some((a) => a.tipo === 'ja-concluida'), true);
    assert.equal(res.avisos.some((a) => a.tipo === 'oferta-periodo'), true);
    assert.equal(res.avisos.some((a) => a.tipo === 'excesso-creditos'), true);
  });
});
