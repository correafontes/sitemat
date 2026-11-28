import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { montarCatalogo } from '../js/core/catalogo.js';
import { analisarGrade } from '../js/core/regras.js';
import { construirPdf, normalizarTextoPdf } from '../js/pdf.js';

function carregarJsPdfLocal() {
  const codigo = fs.readFileSync(new URL('../vendor/jspdf-2.5.2.umd.min.js', import.meta.url), 'utf8');
  const ctx = {
    console, Math, Date, Array, Object, Number, String, Boolean, RegExp, Error,
    TypeError, RangeError, SyntaxError, Uint8Array, Int32Array, Uint16Array, Uint32Array,
    Float32Array, ArrayBuffer, DataView, JSON, parseInt, parseFloat, isNaN, isFinite,
    encodeURIComponent, decodeURIComponent, escape, unescape, setTimeout, clearTimeout, atob, btoa
  };
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(codigo, ctx);
  return ctx.jspdf.jsPDF;
}

describe('Exportação em PDF (pdf.js + vendor/jspdf-2.5.2)', () => {
  const jsPDF = carregarJsPdfLocal();

  it('normalizarTextoPdf preserva acentos PT-BR e higieniza símbolos fora do WinAnsi', () => {
    const entrada = 'Cálculo Diferencial e Integral I — Árvore → ⚠ Ação… 1º/2ª';
    const saida = normalizarTextoPdf(entrada);
    assert.ok(saida.includes('Cálculo Diferencial'));
    assert.ok(saida.includes('Árvore'));
    assert.ok(saida.includes('Ação'));
    assert.ok(saida.includes('1º/2ª'));
    assert.ok(saida.includes('->'));
    assert.ok(saida.includes('[!]'));
    assert.equal(saida.includes('⚠'), false);
    assert.equal(saida.includes('→'), false);
  });

  it('construirPdf gera documento A4 paisagem válido com grade, turmas, choques, créditos e data', () => {
    const curso = JSON.parse(fs.readFileSync(new URL('../data/curso.json', import.meta.url), 'utf8'));
    const discJson = JSON.parse(fs.readFileSync(new URL('../data/disciplinas.json', import.meta.url), 'utf8'));
    const { indice } = montarCatalogo(discJson.disciplinas);

    const selecao = [
      { id: 'MAT0085', turmaId: 'A' },
      { id: 'FSI2266', turmaId: 'A' }, // possui choque conhecido na minuta com MAT0085
      { id: 'MAT0087', turmaId: 'A' },
      { id: 'MAT0088', turmaId: 'A' }
    ];
    const analise = analisarGrade({
      indice,
      selecao,
      concluidas: new Set(),
      cursando: new Set(),
      limiteCreditos: 28,
      periodo: '2'
    });

    const doc = construirPdf({
      curso,
      modalidadeNome: 'Licenciatura',
      nomeGrade: 'Teste Acentuação 2027.2',
      periodo: '2',
      selecao,
      indice,
      totais: analise.totais,
      avisos: analise.avisos,
      limiteCreditos: 28,
      data: new Date('2026-11-28T12:00:00Z')
    }, jsPDF);

    const w = doc.internal.pageSize.getWidth();
    const h = doc.internal.pageSize.getHeight();
    assert.ok(w > 295 && w < 299, `Largura esperada ~297mm, obteve ${w}`);
    assert.ok(h > 208 && h < 212, `Altura esperada ~210mm, obteve ${h}`);

    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const cabecalho = Buffer.from(bytes.slice(0, 8)).toString('latin1');
    assert.ok(cabecalho.startsWith('%PDF-'), `Cabeçalho PDF inesperado: ${cabecalho}`);
    assert.ok(bytes.byteLength > 2500);
  });
});
