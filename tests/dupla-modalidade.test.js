import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { MODALIDADE_AMBAS, montarCatalogo, perfilDe } from '../js/core/catalogo.js';
import { calcularProgresso, calcularProgressoDuplo } from '../js/core/progresso.js';
import {
  CAMINHOS_DUPLOS,
  planejarDuplaModalidade,
  validarRotaDupla
} from '../js/core/planejador.js';

async function carregarOficiais() {
  const curso = JSON.parse(await fs.readFile(new URL('../data/curso.json', import.meta.url), 'utf8'));
  const discJson = JSON.parse(await fs.readFile(new URL('../data/disciplinas.json', import.meta.url), 'utf8'));
  const modPorId = Object.fromEntries(curso.modalidades.map((m) => [m.id, m]));
  return { curso, modPorId, ...montarCatalogo(discJson.disciplinas) };
}

function assertTodasRotasDuplasValidas(params, rotas) {
  for (const rota of rotas) {
    const violacoes = validarRotaDupla(params, rota);
    assert.deepEqual(violacoes, [], `Violações na rota dupla ${rota.rotulo}: ${JSON.stringify(violacoes)}`);
  }
}

describe('Perfis e progresso em Bacharelado e Dupla Modalidade (ambas)', async () => {
  const { modPorId, disciplinas, indice } = await carregarOficiais();

  it('perfilDe classifica corretamente abrangência em modalidade ambas', () => {
    const comum = indice.get('MAT0085'); // obrigatória nas duas
    const soLic = indice.get('EDO2131'); // estágio licenciatura (optativa no bach)
    const soBach = indice.get('MAT0123'); // exclusiva bacharelado
    const optLic = indice.get('MAT0153'); // optativa nas duas
    const optBach = indice.get('MAT0137'); // optativa só bacharelado

    assert.equal(perfilDe(comum, MODALIDADE_AMBAS)?.abrangencia, 'comum');
    assert.equal(perfilDe(comum, MODALIDADE_AMBAS)?.tipo, 'obrigatoria');

    assert.equal(perfilDe(soLic, MODALIDADE_AMBAS)?.abrangencia, 'licenciatura');
    assert.equal(perfilDe(soLic, MODALIDADE_AMBAS)?.tipo, 'obrigatoria');

    assert.equal(perfilDe(soBach, MODALIDADE_AMBAS)?.abrangencia, 'bacharelado');
    assert.equal(perfilDe(soBach, MODALIDADE_AMBAS)?.tipo, 'obrigatoria');

    assert.equal(perfilDe(optLic, MODALIDADE_AMBAS)?.abrangencia, 'optativa-comum');
    assert.equal(perfilDe(optLic, MODALIDADE_AMBAS)?.tipo, 'optativa');

    assert.equal(perfilDe(optBach, MODALIDADE_AMBAS)?.abrangencia, 'optativa-bach');
    assert.equal(perfilDe(optBach, MODALIDADE_AMBAS)?.tipo, 'optativa');

    assert.equal(perfilDe(soBach, 'bacharelado')?.tipo, 'obrigatoria');
  });

  it('calcularProgresso para Bacharelado soma 174 créditos sem estágio', () => {
    const p = calcularProgresso({
      disciplinas,
      indice,
      modalidade: 'bacharelado',
      modalidadeInfo: modPorId.bacharelado,
      historico: { MAT0085: 'concluida', MAT0123: 'cursando' },
      atividadesHoras: 40
    });
    assert.equal(p.estagio.total, 0);
    assert.equal(p.obrigatorias.total, 166);
    assert.equal(p.optativas.total, 8);
    assert.equal(p.totalCreditos, 174);
    assert.equal(p.creditosConcluidos, 6);
    assert.equal(p.creditosEmAndamento, 4);
    assert.equal(p.atividades.totalHoras, 210);
  });

  it('calcularProgressoDuplo consolida 249 créditos sem dupla contagem do núcleo comum', () => {
    const duplo = calcularProgressoDuplo({
      disciplinas,
      indice,
      modalidadesPorId: modPorId,
      historico: {
        MAT0085: 'concluida', // comum (6 cr)
        EDO2131: 'concluida', // estágio lic (6 cr)
        MAT0123: 'cursando' // específica bach (4 cr)
      },
      atividadesHoras: 100
    });
    assert.equal(duplo.comuns.total, 118);
    assert.equal(duplo.soLicenciatura.total, 48);
    assert.equal(duplo.estagio.total, 27);
    assert.equal(duplo.soBacharelado.total, 48);
    assert.equal(duplo.optativasLic.total, 8);
    assert.equal(duplo.totalCreditos, 249);
    assert.equal(duplo.comuns.concluidos, 6);
    assert.equal(duplo.estagio.concluidos, 6);
    assert.equal(duplo.soBacharelado.cursando, 4);
    assert.equal(duplo.creditosConcluidos, 12);
    assert.equal(duplo.licenciatura.totalCreditos, 201);
    assert.equal(duplo.bacharelado.totalCreditos, 174);
  });
});

describe('Planejador de dupla modalidade (lic-bach, bach-lic, misto e comparar)', async () => {
  const { curso, modPorId, disciplinas, indice } = await carregarOficiais();

  it('CAMINHOS_DUPLOS cobre lic-bach, bach-lic e misto', () => {
    assert.deepEqual(CAMINHOS_DUPLOS, ['lic-bach', 'bach-lic', 'misto']);
  });

  it('calcula rotas válidas para lic-bach, bach-lic e misto do zero (p0=1 e p0=2)', () => {
    for (const periodoInicial of ['1', '2']) {
      const params = {
        disciplinas,
        indice,
        modalidadeInfos: modPorId,
        caminho: 'comparar',
        concluidas: new Set(),
        cursando: new Set(),
        periodoInicial,
        maxCreditos: curso.limiteCreditosSemestre,
        permitirSemHorario: true,
        maxSemestres: 16,
        prazoRegulamentar: 12,
        busca: { tempoMs: 6000 }
      };
      const res = planejarDuplaModalidade(params);
      assert.equal(res.comparacao, true);
      assert.equal(res.rotas.length, 3);
      assertTodasRotasDuplasValidas(params, res.rotas);

      const rLB = res.caminhos['lic-bach'].rotas[0];
      const rBL = res.caminhos['bach-lic'].rotas[0];
      const rMis = res.caminhos.misto.rotas[0];
      assert.ok(rLB && rBL && rMis);

      assert.equal(rLB.marcos.marcoLicenciatura, rLB.fase1Semestres);
      assert.equal(rLB.marcos.marcoBacharelado, rLB.nSemestres);
      assert.equal(rBL.marcos.marcoBacharelado, rBL.fase1Semestres);
      assert.equal(rBL.marcos.marcoLicenciatura, rBL.nSemestres);
      assert.ok(rMis.marcos.marcoLicenciatura >= 1 && rMis.marcos.marcoLicenciatura <= rMis.nSemestres);
      assert.ok(rMis.marcos.marcoBacharelado >= 1 && rMis.marcos.marcoBacharelado <= rMis.nSemestres);
      assert.equal(rMis.acimaDoPrazo, rMis.nSemestres > 12);
    }
  });

  it('funciona com histórico parcial + cursando e quando a 1ª modalidade já está concluída (Fase 1 = 0)', () => {
    // Aluno concluiu todo o Bacharelado + está cursando Estágio I
    const concluidasBach = new Set();
    for (const d of disciplinas) {
      if (perfilDe(d, 'bacharelado')?.tipo === 'obrigatoria') concluidasBach.add(d.id);
    }
    // Mais 2 optativas do rol da Licenciatura (8 créditos) -> já satisfaz optativas da Lic e do Bach!
    concluidasBach.add('MAT0153');
    concluidasBach.add('OPT-TOP-EDMAT');

    const cursando = new Set(['EDO2131']);
    const params = {
      disciplinas,
      indice,
      modalidadeInfos: modPorId,
      caminho: 'bach-lic',
      concluidas: concluidasBach,
      cursando,
      periodoInicial: '2',
      maxCreditos: 28,
      permitirSemHorario: true,
      maxSemestres: 12
    };

    const res = planejarDuplaModalidade(params);
    assert.deepEqual(res.suposicaoCursando, ['EDO2131']);
    assert.equal(res.rotas.length, 1);
    const rota = res.rotas[0];
    assert.equal(rota.fase1Semestres, 0);
    assert.equal(rota.marcos.marcoBacharelado, 0);
    assert.equal(rota.marcos.marcoLicenciatura, rota.nSemestres);
    assertTodasRotasDuplasValidas(params, [rota]);
  });
});
