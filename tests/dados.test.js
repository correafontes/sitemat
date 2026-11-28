import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { validarCurso, validarDisciplinasOficiais, validarPlanos } from '../js/core/validacao.js';
import { encontrarCiclo } from '../js/core/grafo.js';
import { montarCatalogo, perfilDe } from '../js/core/catalogo.js';

async function lerJson(caminhoRelativo) {
  const texto = await fs.readFile(new URL(caminhoRelativo, import.meta.url), 'utf8');
  return JSON.parse(texto);
}

describe('Dados oficiais do curso (data/*.json)', async () => {
  const curso = await lerJson('../data/curso.json');
  const disciplinasJson = await lerJson('../data/disciplinas.json');
  const planosJson = await lerJson('../data/planos.json');
  const modIds = curso.modalidades.map((m) => m.id);
  const modPorId = Object.fromEntries(curso.modalidades.map((m) => [m.id, m]));

  it('curso.json passa na validação e usa dados reais do PPP/Minuta Unesp RC', () => {
    assert.deepEqual(validarCurso(curso), []);
    assert.equal(curso.dadosExemplo, false);
    assert.equal(curso.limiteCreditosSemestre, 28);
    assert.deepEqual([...modIds].sort(), ['bacharelado', 'licenciatura']);
    assert.equal(modPorId.licenciatura.creditosOptativas, 8);
    assert.equal(modPorId.bacharelado.creditosOptativas, 8);
    assert.equal(modPorId.licenciatura.trabalhoConclusao, false);
    assert.equal(modPorId.bacharelado.trabalhoConclusao, false);
    assert.equal(curso.duplaModalidade?.suportada, true);
  });

  it('disciplinas.json passa na validação oficial e não possui ciclos', () => {
    assert.deepEqual(validarDisciplinasOficiais(disciplinasJson, modIds), []);
    assert.equal(disciplinasJson.disciplinas.length, 84);
    assert.equal(encontrarCiclo(disciplinasJson.disciplinas), null);

    const { indice } = montarCatalogo(disciplinasJson.disciplinas);
    assert.equal(indice.size, 84);
  });

  it('somas de créditos obrigatórios conferem com o PPP 2023', () => {
    const lista = disciplinasJson.disciplinas;

    const obgLic = lista.filter((d) => perfilDe(d, 'licenciatura')?.tipo === 'obrigatoria');
    const crLic = obgLic.reduce((s, d) => s + d.creditos, 0);
    assert.equal(obgLic.length, 44);
    assert.equal(crLic, 193);

    const obgBach = lista.filter((d) => perfilDe(d, 'bacharelado')?.tipo === 'obrigatoria');
    const crBach = obgBach.reduce((s, d) => s + d.creditos, 0);
    assert.equal(obgBach.length, 40);
    assert.equal(crBach, 166);
  });

  it('regras específicas do PPP e da Minuta 2027 estão preservadas', () => {
    const { indice } = montarCatalogo(disciplinasJson.disciplinas);

    const cdi2 = indice.get('SC-CDI2');
    assert.ok(cdi2);
    assert.equal(cdi2.horarioPendente, true);

    const cdi3 = indice.get('MAT0104');
    assert.ok(cdi3);
    assert.deepEqual(cdi3.prerequisitos, ['MAT0085']);

    const estagio1 = indice.get('EDO2131');
    assert.ok(estagio1);
    assert.equal(estagio1.creditosMinimos, 96);

    const m87 = indice.get('MAT0087');
    const m88 = indice.get('MAT0088');
    assert.equal(m87.turmas[0].grupoAula, 'GA-2027');
    assert.equal(m88.turmas[0].grupoAula, 'GA-2027');

    const m85 = indice.get('MAT0085');
    assert.equal(m85.creditos, 6);
    assert.ok(m85.turmas.length >= 1);

    const optRol = disciplinasJson.disciplinas.filter((d) => d.id.startsWith('OPT-'));
    assert.equal(optRol.length, 25);
    for (const opt of optRol) {
      assert.equal(opt.oferta, 'ambos');
      assert.equal(opt.horarioPendente, true);
      assert.equal(opt.turmas.length, 0);
    }
  });

  it('planos.json passa na validação e define os planos de 1 e 2 modalidades', () => {
    assert.deepEqual(validarPlanos(planosJson), []);
    const ids = planosJson.planos.map((p) => p.id);
    assert.deepEqual(ids, ['sugerida', 'rapido', 'reduzida', 'dupla-lic-bach', 'dupla-bach-lic', 'dupla-misto']);
  });
});
