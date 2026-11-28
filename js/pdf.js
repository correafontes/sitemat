import { ABREV_DIA, deMinutos } from './core/tempo.js';
import { descreverTurma, turmaPorId } from './core/regras.js';
import { rotuloOferta } from './core/catalogo.js';
import { formatarDataBr } from './dom.js';
import { extrairEventosEDimensoes, mapaCoresGrade, PALETA_CORES } from './grade-ui.js';

/**
 * Preserva todos os acentos do português (Latin-1 / WinAnsi) e substitui apenas
 * símbolos fora de Windows-1252 (setas, avisos Unicode, travessões longos etc.).
 */
export function normalizarTextoPdf(texto) {
  return String(texto ?? '')
    .replace(/\u2192/g, '->')
    .replace(/\u26A0\uFE0F?/g, '[!]')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '|')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');
}

function hexParaRgb(hex) {
  const limpo = String(hex || '#000000').replace('#', '');
  if (limpo.length !== 6) return [30, 41, 59];
  return [
    parseInt(limpo.slice(0, 2), 16),
    parseInt(limpo.slice(2, 4), 16),
    parseInt(limpo.slice(4, 6), 16)
  ];
}

function desenharGradeNoPdf(doc, { selecao, indice, x, y, largura, altura }) {
  const { dias, inicioMin, fimMin, porDia, eventos } = extrairEventosEDimensoes(selecao, indice);
  const cores = mapaCoresGrade(selecao);

  if (!eventos.length) {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.rect(x, y, largura, 16, 'FD');
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(
      normalizarTextoPdf('Nenhuma disciplina selecionada possui horário semanal publicado na minuta.'),
      x + 4,
      y + 9.5
    );
    return y + 20;
  }

  const colHoraW = 14;
  const cabH = 7;
  const corpoH = altura - cabH;
  const colDiaW = (largura - colHoraW) / dias.length;

  // Cabeçalho dos dias
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.rect(x, y, colHoraW, cabH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Hora', x + colHoraW / 2, y + 4.7, { align: 'center' });

  dias.forEach((dia, idx) => {
    const cx = x + colHoraW + idx * colDiaW;
    const temChoque = porDia.get(dia).some((ev) => ev.emChoque);
    if (temChoque) {
      doc.setFillColor(254, 242, 242);
    } else {
      doc.setFillColor(241, 245, 249);
    }
    doc.rect(cx, y, colDiaW, cabH, 'FD');
    doc.setTextColor(temChoque ? 185 : 15, temChoque ? 28 : 23, temChoque ? 28 : 42);
    const tituloDia = temChoque ? `${ABREV_DIA[dia]} [!]` : ABREV_DIA[dia];
    doc.text(normalizarTextoPdf(tituloDia), cx + colDiaW / 2, y + 4.7, { align: 'center' });
  });

  // Fundo e linhas de horas
  const bodyY = y + cabH;
  doc.setFillColor(255, 255, 255);
  doc.rect(x, bodyY, largura, corpoH, 'FD');
  doc.setFillColor(248, 250, 252);
  doc.rect(x, bodyY, colHoraW, corpoH, 'F');

  const spanMin = Math.max(60, fimMin - inicioMin);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  for (let m = inicioMin; m <= fimMin; m += 60) {
    const ly = bodyY + ((m - inicioMin) / spanMin) * corpoH;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(x, ly, x + largura, ly);
    if (m < fimMin) {
      doc.setTextColor(71, 85, 105);
      doc.text(deMinutos(m), x + colHoraW - 1.5, ly + 3, { align: 'right' });
    }
  }

  // Divisórias verticais dos dias
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  for (let idx = 0; idx <= dias.length; idx++) {
    const lx = x + colHoraW + idx * colDiaW;
    doc.line(lx, y, lx, bodyY + corpoH);
  }

  // Blocos das aulas
  dias.forEach((dia, idx) => {
    const baseColX = x + colHoraW + idx * colDiaW;
    for (const ev of porDia.get(dia)) {
      const cor = cores.get(ev.id) || PALETA_CORES[0];
      const fundoRgb = hexParaRgb(cor.fundo);
      const bordaRgb = ev.emChoque ? [220, 38, 38] : hexParaRgb(cor.borda);
      const textoRgb = hexParaRgb(cor.texto);

      const subW = colDiaW / ev.totalSubCols;
      const bx = baseColX + ev.subCol * subW + 0.4;
      const bw = Math.max(4, subW - 0.8);
      const by = bodyY + ((ev.iniMin - inicioMin) / spanMin) * corpoH + 0.3;
      const bh = Math.max(4, ((ev.fimMin - ev.iniMin) / spanMin) * corpoH - 0.6);

      doc.setFillColor(...fundoRgb);
      doc.setDrawColor(...bordaRgb);
      doc.setLineWidth(ev.emChoque ? 0.55 : 0.35);
      if (ev.emChoque && typeof doc.setLineDashPattern === 'function') {
        doc.setLineDashPattern([1.5, 1], 0);
      }
      doc.rect(bx, by, bw, bh, 'FD');
      if (typeof doc.setLineDashPattern === 'function') {
        doc.setLineDashPattern([], 0);
      }

      // Barra lateral colorida
      doc.setFillColor(...bordaRgb);
      doc.rect(bx, by, 1.1, bh, 'F');

      const padX = bx + 1.8;
      const maxTextoW = Math.max(4, bw - 2.4);
      doc.setTextColor(...textoRgb);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);

      const linha1 = normalizarTextoPdf(`${ev.id} T.${ev.turmaId}${ev.emChoque ? ' [!]' : ''}`);
      const linhas1 = doc.splitTextToSize(linha1, maxTextoW);
      let cursorY = by + 3;
      if (linhas1[0] && cursorY <= by + bh - 0.8) {
        doc.text(linhas1[0], padX, cursorY);
        cursorY += 2.6;
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      if (bh >= 8.5 && cursorY <= by + bh - 0.8) {
        const linhasNome = doc.splitTextToSize(normalizarTextoPdf(ev.nome), maxTextoW);
        for (let k = 0; k < Math.min(2, linhasNome.length); k++) {
          if (cursorY > by + bh - 2.2) break;
          doc.text(linhasNome[k], padX, cursorY);
          cursorY += 2.5;
        }
      }
      if (bh >= 7 && cursorY <= by + bh - 0.6) {
        doc.text(`${ev.inicio}-${ev.fim}`, padX, Math.min(by + bh - 1, cursorY));
      }
    }
  });

  return bodyY + corpoH;
}

/**
 * Constrói o documento jsPDF em A4 paisagem sem disparar download.
 */
export function construirPdf(dados, jsPDFCtor) {
  if (typeof jsPDFCtor !== 'function') {
    throw new Error('Biblioteca jsPDF não está carregada na página.');
  }

  const {
    curso,
    modalidadeNome = '',
    nomeGrade = 'Grade atual',
    periodo = '1',
    selecao = [],
    indice,
    totais = { creditos: 0, cargaHoraria: 0, disciplinas: selecao.length },
    avisos = [],
    limiteCreditos = null,
    data = new Date()
  } = dados;

  const doc = new jsPDFCtor({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const margem = 10;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const utilW = pageW - margem * 2;
  const dataStr = formatarDataBr(data);

  // Cabeçalho
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const tituloPrincipal = `${curso?.curso || 'Matemática'} — ${curso?.campus || 'Grade Horária'}`;
  doc.text(normalizarTextoPdf(tituloPrincipal), margem, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(51, 65, 85);
  const subtitulo = `Modalidade: ${modalidadeNome || '-'} | ${nomeGrade} | ${periodo === '2' ? '2º' : '1º'} semestre do ano`;
  doc.text(normalizarTextoPdf(subtitulo), margem, 19.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  const resumoCreditos = limiteCreditos != null
    ? `${totais.creditos} / ${limiteCreditos} créditos (${totais.cargaHoraria}h) | ${totais.disciplinas} matéria(s)`
    : `${totais.creditos} créditos (${totais.cargaHoraria}h) | ${totais.disciplinas} matéria(s)`;
  doc.text(normalizarTextoPdf(resumoCreditos), pageW - margem, 14, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(71, 85, 105);
  doc.text(normalizarTextoPdf(`Gerado em: ${dataStr}`), pageW - margem, 19.5, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(margem, 22.5, pageW - margem, 22.5);

  // Grade semanal
  const fimGradeY = desenharGradeNoPdf(doc, {
    selecao,
    indice,
    x: margem,
    y: 25,
    largura: utilW,
    altura: 95
  });

  // Tabela de matérias e turmas
  let cursorY = fimGradeY + 6;
  const cols = [
    { rotulo: 'Código', w: 26 },
    { rotulo: 'Disciplina', w: 102 },
    { rotulo: 'Turma', w: 18 },
    { rotulo: 'Horários', w: 93 },
    { rotulo: 'Créditos / CH', w: 38 }
  ];

  const desenharCabecalhoTabela = (y) => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.rect(margem, y, utilW, 6.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    let cx = margem;
    for (const c of cols) {
      doc.text(normalizarTextoPdf(c.rotulo), cx + 2, y + 4.4);
      cx += c.w;
    }
    return y + 6.5;
  };

  const verificarQuebra = (alturaNecessaria) => {
    if (cursorY + alturaNecessaria > pageH - 12) {
      doc.addPage('a4', 'landscape');
      cursorY = margem + 4;
      return true;
    }
    return false;
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(normalizarTextoPdf('Lista de matérias e turmas'), margem, cursorY);
  cursorY += 2.5;
  cursorY = desenharCabecalhoTabela(cursorY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  for (const item of selecao) {
    const disc = indice?.get(item.id);
    if (!disc) continue;
    const turma = turmaPorId(disc, item.turmaId);
    const turmaTxt = turma ? turma.id : (disc.turmas?.length ? '-' : 'S/H');
    const horarioTxt = turma
      ? descreverTurma(turma)
      : (disc.motivoSemHorario || `Oferta: ${rotuloOferta(disc)} (sem horário)`);
    const credTxt = `${disc.creditos} cr / ${disc.cargaHoraria}h`;

    const linhasNome = doc.splitTextToSize(normalizarTextoPdf(disc.nome), cols[1].w - 4);
    const linhasHor = doc.splitTextToSize(normalizarTextoPdf(horarioTxt), cols[3].w - 4);
    const nLinhas = Math.max(1, linhasNome.length, linhasHor.length);
    const rowH = nLinhas * 3.8 + 2.4;

    if (verificarQuebra(rowH)) {
      cursorY = desenharCabecalhoTabela(cursorY);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.rect(margem, cursorY, utilW, rowH, 'S');

    let cx = margem;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(normalizarTextoPdf(disc.id), cx + 2, cursorY + 4);
    cx += cols[0].w;

    doc.setFont('helvetica', 'normal');
    doc.text(linhasNome, cx + 2, cursorY + 4);
    cx += cols[1].w;

    doc.text(normalizarTextoPdf(turmaTxt), cx + 2, cursorY + 4);
    cx += cols[2].w;

    doc.text(linhasHor, cx + 2, cursorY + 4);
    cx += cols[3].w;

    doc.text(normalizarTextoPdf(credTxt), cx + 2, cursorY + 4);
    cursorY += rowH;
  }

  // Resumo de avisos (se houver)
  if (avisos.length > 0) {
    cursorY += 4;
    if (verificarQuebra(12)) {
      cursorY = margem + 4;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(normalizarTextoPdf('Avisos da verificação de regras:'), margem, cursorY);
    cursorY += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    for (const av of avisos) {
      const prefixo = av.gravidade === 'erro' ? '[ERRO] ' : (av.gravidade === 'aviso' ? '[AVISO] ' : '[INFO] ');
      const linhas = doc.splitTextToSize(normalizarTextoPdf(prefixo + av.mensagem), utilW);
      const h = linhas.length * 3.6 + 1;
      verificarQuebra(h);
      if (av.gravidade === 'erro') doc.setTextColor(185, 28, 28);
      else if (av.gravidade === 'aviso') doc.setTextColor(146, 64, 14);
      else doc.setTextColor(71, 85, 105);
      doc.text(linhas, margem, cursorY);
      cursorY += h;
    }
  }

  // Rodapé com numeração de páginas
  const totalPaginas = doc.getNumberOfPages();
  for (let p = 1; p <= totalPaginas; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const notaMinuta = curso?.horariosReferencia?.situacao === 'minuta'
      ? `Minuta ${curso.horariosReferencia.ano} - confirme no sistema oficial antes da matrícula.`
      : '';
    if (notaMinuta) {
      doc.text(normalizarTextoPdf(notaMinuta), margem, pageH - 5);
    }
    doc.text(normalizarTextoPdf(`Página ${p} de ${totalPaginas}`), pageW - margem, pageH - 5, { align: 'right' });
  }

  return doc;
}

export function exportarGradePdf(dados) {
  const ctor = globalThis.jspdf?.jsPDF;
  const doc = construirPdf(dados, ctor);
  const slug = String(dados?.nomeGrade || 'grade')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'grade';
  doc.save(`sitemat-${slug}.pdf`);
  return doc;
}
