import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encontrarCiclo } from '../js/core/grafo.js';
import { montarCatalogo } from '../js/core/catalogo.js';
import { validarDisciplina } from '../js/core/validacao.js';
import {
  VERSAO_ESTADO,
  estadoInicial,
  migrar,
  higienizarEstado,
  criarBackup,
  lerBackup,
  atualizarReferenciasId,
  removerReferenciasId
} from '../js/core/estado.js';

function baseDisciplina(overrides = {}) {
  return {
    id: 'CUS101',
    nome: 'Tópicos Especiais',
    creditos: 4,
    cargaHoraria: 60,
    perfis: { bacharelado: { tipo: 'optativa', semestreSugerido: null } },
    prerequisitos: [],
    correquisitos: [],
    creditosMinimos: 0,
    oferta: '1',
    turmas: [{ id: 'A', horarios: [{ dia: 'seg', inicio: '08:00', fim: '10:00' }] }],
    ...overrides
  };
}

describe('Detecção de ciclos e validação de disciplinas', () => {
  it('recusa auto-requisito e ciclos diretos/indiretos de pré-requisitos', () => {
    const aa = baseDisciplina({ id: 'AA', prerequisitos: ['BB'] });
    const bb = baseDisciplina({ id: 'BB', prerequisitos: [] });
    const cc = baseDisciplina({ id: 'CC', prerequisitos: ['AA'] });
    const catalogo = montarCatalogo([aa, bb, cc]).disciplinas;

    const errsAuto = validarDisciplina(baseDisciplina({ id: 'XX', prerequisitos: ['XX'] }), {
      catalogo,
      modalidades: ['bacharelado']
    });
    assert.ok(errsAuto.some((e) => e.campo === 'prerequisitos'));

    const errsDireto = validarDisciplina(baseDisciplina({ id: 'BB', prerequisitos: ['AA'] }), {
      catalogo,
      idOriginal: 'BB',
      modalidades: ['bacharelado']
    });
    assert.ok(errsDireto.some((e) => e.campo === 'prerequisitos'));

    const errsIndireto = validarDisciplina(baseDisciplina({ id: 'BB', prerequisitos: ['CC'] }), {
      catalogo,
      idOriginal: 'BB',
      modalidades: ['bacharelado']
    });
    assert.ok(errsIndireto.some((e) => e.campo === 'prerequisitos'));
  });

  it('encontrarCiclo distingue ciclo envolvendo pré-requisito de correquisito mútuo puro', () => {
    const preCiclo = [
      baseDisciplina({ id: 'AA', prerequisitos: ['BB'] }),
      baseDisciplina({ id: 'BB', prerequisitos: ['AA'] })
    ];
    assert.ok(encontrarCiclo(preCiclo) !== null);

    const coPuro = [
      baseDisciplina({ id: 'AA', correquisitos: ['BB'] }),
      baseDisciplina({ id: 'BB', correquisitos: ['AA'] })
    ];
    assert.equal(encontrarCiclo(coPuro), null);
  });

  it('recusa códigos repetidos ignorando maiúsculas/minúsculas', () => {
    const catalogo = montarCatalogo([baseDisciplina({ id: 'MAT900' })]).disciplinas;
    const errs = validarDisciplina(baseDisciplina({ id: 'mat900' }), {
      catalogo,
      modalidades: ['bacharelado']
    });
    assert.ok(errs.some((e) => e.campo === 'id'));

    const okEdicao = validarDisciplina(baseDisciplina({ id: 'MAT900', nome: 'Atualizado' }), {
      catalogo,
      idOriginal: 'MAT900',
      modalidades: ['bacharelado']
    });
    assert.deepEqual(okEdicao, []);
  });

  it('montarCatalogo incorpora matérias criadas e isola colisões com oficiais', () => {
    const oficiais = [baseDisciplina({ id: 'MAT101', nome: 'Oficial' })];
    const criadas = [
      baseDisciplina({ id: 'CUS001', nome: 'Criada' }),
      baseDisciplina({ id: 'MAT101', nome: 'Sobrescrita indevida' })
    ];
    const res = montarCatalogo(oficiais, criadas);
    assert.equal(res.disciplinas.length, 2);
    assert.equal(res.indice.get('CUS001').origem, 'criada');
    assert.equal(res.indice.get('MAT101').origem, 'oficial');
    assert.equal(res.ignoradas.length, 1);
  });
});

describe('Estado local, backup JSON e integridade de referências', () => {
  const ctx = {
    oficiais: [baseDisciplina({ id: 'OF1', nome: 'Oficial 1' })],
    modalidades: ['bacharelado', 'licenciatura'],
    modalidadePadrao: 'bacharelado'
  };

  it('exporta e restaura backup completo incluindo matérias interdependentes fora de ordem', () => {
    const estado = estadoInicial();
    estado.aluno.modalidade = 'licenciatura';
    estado.aluno.limiteCreditos = 24;
    estado.aluno.atividadesHoras = 60;
    estado.materiasCriadas = [
      baseDisciplina({ id: 'C2', nome: 'Criada 2', prerequisitos: ['C1', 'OF1'] }),
      baseDisciplina({ id: 'C1', nome: 'Criada 1', prerequisitos: ['OF1'] })
    ];
    estado.historico = { OF1: 'concluida', C1: 'cursando' };
    estado.grades = [
      { id: 'g1', nome: 'Minha Grade', periodo: '1', selecao: [{ id: 'C2', turmaId: 'A' }] }
    ];
    estado.rascunho = { selecao: [{ id: 'C2', turmaId: 'A' }], periodo: '1', suposicoes: ['C1'], origem: 'planejador' };

    const bkpObj = criarBackup(estado, { nome: 'Matemática', modalidades: [{ id: 'licenciatura' }, { id: 'bacharelado' }] });
    const res = lerBackup(JSON.stringify(bkpObj), ctx);

    assert.equal(res.ok, true);
    const restaurado = res.estado;
    assert.equal(restaurado.versao, VERSAO_ESTADO);
    assert.equal(restaurado.aluno.modalidade, 'licenciatura');
    assert.equal(restaurado.aluno.limiteCreditos, 24);
    assert.equal(restaurado.aluno.atividadesHoras, 60);
    assert.equal(restaurado.materiasCriadas.length, 2);
    assert.deepEqual(restaurado.materiasCriadas[0].prerequisitos, ['C1', 'OF1']);
    assert.equal(restaurado.historico.OF1, 'concluida');
    assert.equal(restaurado.historico.C1, 'cursando');
    assert.equal(restaurado.grades.length, 1);
    assert.equal(restaurado.rascunho.selecao[0].id, 'C2');
  });

  it('rejeita backups corrompidos, sem objeto dados ou de versão futura', () => {
    assert.equal(lerBackup('{json inválido', ctx).ok, false);
    assert.equal(lerBackup(JSON.stringify({ tipo: 'outro', versao: 1, dados: {} }), ctx).ok, false);
    assert.equal(lerBackup(JSON.stringify({ tipo: 'sitemat-backup', versao: 99, dados: {} }), ctx).ok, false);
    assert.equal(lerBackup(JSON.stringify({ tipo: 'sitemat-backup', versao: 1, dados: null }), ctx).ok, false);
  });

  it('atualizarReferenciasId e removerReferenciasId propagam renomeação e exclusão', () => {
    const estado = estadoInicial();
    estado.materiasCriadas = [
      baseDisciplina({ id: 'OLD1', prerequisitos: [] }),
      baseDisciplina({ id: 'DEP1', prerequisitos: ['OLD1'], correquisitos: ['OF1'] })
    ];
    estado.historico = { OLD1: 'concluida' };
    estado.grades = [{ id: 'g1', nome: 'G1', periodo: '1', selecao: [{ id: 'OLD1', turmaId: 'A' }] }];
    estado.rascunho = { selecao: [{ id: 'OLD1', turmaId: 'A' }], periodo: '1', suposicoes: ['OLD1'], origem: null };

    atualizarReferenciasId(estado, 'OLD1', 'NEW1');
    assert.deepEqual(estado.materiasCriadas[1].prerequisitos, ['NEW1']);
    assert.equal(estado.historico.NEW1, 'concluida');
    assert.equal(estado.historico.OLD1, undefined);
    assert.equal(estado.grades[0].selecao[0].id, 'NEW1');
    assert.equal(estado.rascunho.selecao[0].id, 'NEW1');
    assert.deepEqual(estado.rascunho.suposicoes, ['NEW1']);

    removerReferenciasId(estado, 'NEW1');
    assert.deepEqual(estado.materiasCriadas[1].prerequisitos, []);
    assert.equal(estado.historico.NEW1, undefined);
    assert.equal(estado.grades[0].selecao.length, 0);
    assert.equal(estado.rascunho.selecao.length, 0);
    assert.deepEqual(estado.rascunho.suposicoes, []);
  });

  it('fluxo migrar -> higienizarEstado recarrega estado salvo e descarta versão futura ou itens inválidos', () => {
    const salvo = estadoInicial();
    salvo.aluno.modalidade = 'licenciatura';
    salvo.materiasCriadas = [baseDisciplina({ id: 'C99' }), { id: 'INVALIDO!' }];
    salvo.historico = { OF1: 'concluida' };
    salvo.grades = [{ id: 'g1', nome: 'G1', periodo: '2', selecao: [{ id: 'C99', turmaId: 'A' }], suposicoes: ['OF1'] }];

    const resMig = migrar(JSON.parse(JSON.stringify(salvo)));
    assert.equal(resMig.ok, true);
    const resHig = higienizarEstado(resMig.dados, ctx, false);
    assert.equal(resHig.ok, true);
    assert.equal(resHig.estado.materiasCriadas.length, 1);
    assert.equal(resHig.estado.materiasCriadas[0].id, 'C99');
    assert.equal(resHig.descartadas.length, 1);
    assert.deepEqual(resHig.estado.grades[0].suposicoes, ['OF1']);

    const futuro = migrar({ versao: VERSAO_ESTADO + 5 });
    assert.equal(futuro.ok, false);
    assert.ok(futuro.erro.includes('versão'));

    const comAmbas = estadoInicial();
    comAmbas.aluno.modalidade = 'ambas';
    const bkpAmbas = criarBackup(comAmbas, { nome: 'Matemática', modalidades: [{ id: 'licenciatura' }, { id: 'bacharelado' }] });
    const lidoAmbas = lerBackup(JSON.stringify(bkpAmbas), ctx);
    assert.equal(lidoAmbas.ok, true);
    assert.equal(lidoAmbas.estado.aluno.modalidade, 'ambas');
  });
});
