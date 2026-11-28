import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { montarCatalogo, perfilDe } from '../js/core/catalogo.js';
import { planejar, validarRota } from '../js/core/planejador.js';

async function carregarOficiais() {
  const curso = JSON.parse(await fs.readFile(new URL('../data/curso.json', import.meta.url), 'utf8'));
  const discJson = JSON.parse(await fs.readFile(new URL('../data/disciplinas.json', import.meta.url), 'utf8'));
  const modPorId = Object.fromEntries(curso.modalidades.map((m) => [m.id, m]));
  return { curso, modPorId, ...montarCatalogo(discJson.disciplinas) };
}

function assertTodasRotasValidas(params, resultado) {
  for (const rota of resultado.rotas) {
    const violacoes = validarRota(params, rota);
    assert.deepEqual(violacoes, [], `Violações na rota ${rota.rotulo}: ${JSON.stringify(violacoes)}`);
  }
}

describe('Planejador de rotas (planejador.js)', async () => {
  const { curso, modPorId, disciplinas, indice } = await carregarOficiais();

  it('Licenciatura a partir do zero nos períodos 1 e 2 gera rotas 100% válidas', () => {
    for (const periodoInicial of ['1', '2']) {
      const params = {
        disciplinas,
        indice,
        modalidade: 'licenciatura',
        modalidadeInfo: modPorId.licenciatura,
        concluidas: new Set(),
        cursando: new Set(),
        periodoInicial,
        maxCreditos: curso.limiteCreditosSemestre,
        estrategia: 'minimizarSemestres',
        permitirSemHorario: true
      };
      const res = planejar(params);
      assert.equal(res.faltam.creditosOptativas, 8);
      assert.ok(res.rotas.length >= 1);
      assertTodasRotasValidas(params, res);

      const primeira = res.rotas[0];
      assert.ok(primeira.nSemestres >= res.limiteInferior);
      if (primeira.nSemestres === res.limiteInferior || res.exaustiva) {
        assert.equal(primeira.status, 'otima');
      } else {
        assert.equal(primeira.status, 'melhor-encontrada');
      }
    }
  });

  it('Bacharelado a partir do zero nos períodos 1 e 2 gera rotas válidas e atinge ótimo', () => {
    for (const periodoInicial of ['1', '2']) {
      const params = {
        disciplinas,
        indice,
        modalidade: 'bacharelado',
        modalidadeInfo: modPorId.bacharelado,
        concluidas: new Set(),
        cursando: new Set(),
        periodoInicial,
        maxCreditos: curso.limiteCreditosSemestre,
        estrategia: 'minimizarSemestres',
        permitirSemHorario: true
      };
      const res = planejar(params);
      assert.equal(res.faltam.creditosOptativas, 8);
      assert.ok(res.rotas.length >= 1);
      assertTodasRotasValidas(params, res);
      assert.equal(res.rotas[0].status, 'otima');
    }
  });

  it('com permitirSemHorario=false aponta bloqueio nas obrigatórias sem horário publicado (SC-CDI2)', () => {
    const params = {
      disciplinas,
      indice,
      modalidade: 'bacharelado',
      modalidadeInfo: modPorId.bacharelado,
      concluidas: new Set(),
      cursando: new Set(),
      periodoInicial: '1',
      maxCreditos: curso.limiteCreditosSemestre,
      estrategia: 'minimizarSemestres',
      permitirSemHorario: false
    };
    const res = planejar(params);
    assert.equal(res.rotas.length, 0);
    assert.ok(res.bloqueios.length > 0);
    assert.ok(res.bloqueios.some((b) => b.id === 'SC-CDI2' || b.afetadas?.includes('SC-CDI2')));
  });

  it('respeita histórico concluído, cursando (suposição), indisponibilidades e preferências', () => {
    const concluidas = new Set(
      disciplinas
        .filter((d) => {
          const p = perfilDe(d, 'bacharelado');
          return p?.tipo === 'obrigatoria' && p.semestreSugerido === 1;
        })
        .map((d) => d.id)
    );
    const cursando = new Set(['SC-CDI2', 'FSI2266']);

    const params = {
      disciplinas,
      indice,
      modalidade: 'bacharelado',
      modalidadeInfo: modPorId.bacharelado,
      concluidas,
      cursando,
      periodoInicial: '1',
      maxCreditos: 24,
      indisponibilidades: [{ dia: 'sab', inicio: '07:00', fim: '13:00' }],
      querLogo: ['MAT0137'],
      adiar: ['MAT0104'],
      estrategia: 'minimizarSemestres',
      permitirSemHorario: true
    };

    const res = planejar(params);
    assert.ok(res.rotas.length >= 1);
    assert.deepEqual(res.suposicaoCursando, ['SC-CDI2', 'FSI2266']);
    assertTodasRotasValidas(params, res);

    for (const rota of res.rotas) {
      const idsNaRota = new Set(rota.semestres.flatMap((s) => s.disciplinas.map((x) => x.id)));
      for (const id of concluidas) assert.equal(idsNaRota.has(id), false);
      for (const id of cursando) assert.equal(idsNaRota.has(id), false);
    }
  });

  it('suporta estratégia sugerida, carga reduzida (16 cr) e matéria obrigatória criada pelo aluno', () => {
    const criada = {
      id: 'CUS777',
      nome: 'Seminário Obrigatório Extra',
      creditos: 4,
      cargaHoraria: 60,
      perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 2 } },
      prerequisitos: ['MAT0085'],
      correquisitos: [],
      creditosMinimos: 0,
      oferta: 'ambos',
      turmas: [{ id: 'A', horarios: [{ dia: 'qua', inicio: '18:00', fim: '20:00' }] }],
      origem: 'criada'
    };
    const cat = montarCatalogo(disciplinas, [criada]);

    const params = {
      disciplinas: cat.disciplinas,
      indice: cat.indice,
      modalidade: 'bacharelado',
      modalidadeInfo: modPorId.bacharelado,
      concluidas: new Set(),
      cursando: new Set(),
      periodoInicial: '1',
      maxCreditos: 16,
      estrategia: 'sugerida',
      permitirSemHorario: true
    };

    const res = planejar(params);
    assert.ok(res.rotas.length >= 1);
    assertTodasRotasValidas(params, res);
    for (const rota of res.rotas) {
      assert.ok(rota.pico <= 16);
      const temCriada = rota.semestres.some((s) => s.disciplinas.some((x) => x.id === 'CUS777'));
      assert.equal(temCriada, true);
    }
  });

  it('não rotula como ótima quando a busca é truncada antes de atingir o limite inferior', () => {
    const mini = [
      {
        id: 'M1',
        nome: 'Mat 1',
        creditos: 4,
        cargaHoraria: 60,
        perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 1 } },
        prerequisitos: [],
        correquisitos: [],
        creditosMinimos: 0,
        oferta: 'ambos',
        turmas: [{ id: 'A', horarios: [{ dia: 'seg', inicio: '08:00', fim: '10:00' }] }]
      },
      {
        id: 'M2',
        nome: 'Mat 2',
        creditos: 4,
        cargaHoraria: 60,
        perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 2 } },
        prerequisitos: ['M1'],
        correquisitos: [],
        creditosMinimos: 0,
        oferta: 'ambos',
        turmas: [{ id: 'A', horarios: [{ dia: 'seg', inicio: '08:00', fim: '10:00' }] }]
      }
    ];
    const cat = montarCatalogo(mini);
    const exaustivo = planejar({
      disciplinas: cat.disciplinas,
      indice: cat.indice,
      modalidade: 'bacharelado',
      modalidadeInfo: { creditosOptativas: 0 },
      concluidas: new Set(),
      cursando: new Set(),
      periodoInicial: '1',
      maxCreditos: 8,
      permitirSemHorario: true
    });
    assert.equal(exaustivo.exaustiva, true);
    assert.equal(exaustivo.rotas[0].status, 'otima');

    const truncado = planejar({
      disciplinas,
      indice,
      modalidade: 'licenciatura',
      modalidadeInfo: modPorId.licenciatura,
      concluidas: new Set(),
      cursando: new Set(),
      periodoInicial: '1',
      maxCreditos: 28,
      permitirSemHorario: true,
      busca: { largura: 2, maxFolhas: 2, maxNos: 10, maxExpansoes: 5, tempoMs: 500 }
    });
    assert.ok(truncado.rotas.length >= 1);
    assert.equal(truncado.exaustiva, false);
    if (truncado.rotas[0].nSemestres > truncado.limiteInferior) {
      assert.equal(truncado.rotas[0].status, 'melhor-encontrada');
    }
  });

  it('identifica bloqueio quando nenhuma rota é possível', () => {
    const mini = [
      {
        id: 'OB6',
        nome: 'Disciplina Longa',
        creditos: 6,
        cargaHoraria: 90,
        perfis: { bacharelado: { tipo: 'obrigatoria', semestreSugerido: 1 } },
        prerequisitos: [],
        correquisitos: [],
        creditosMinimos: 0,
        oferta: 'ambos',
        turmas: [{ id: 'A', horarios: [{ dia: 'seg', inicio: '08:00', fim: '10:00' }] }]
      }
    ];
    const cat = montarCatalogo(mini);
    const res = planejar({
      disciplinas: cat.disciplinas,
      indice: cat.indice,
      modalidade: 'bacharelado',
      modalidadeInfo: { creditosOptativas: 0 },
      concluidas: new Set(),
      cursando: new Set(),
      periodoInicial: '1',
      maxCreditos: 4,
      permitirSemHorario: true
    });
    assert.equal(res.rotas.length, 0);
    assert.ok(res.bloqueios.length > 0);
  });
});
