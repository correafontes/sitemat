import { montarCatalogo } from './core/catalogo.js';
import {
  VERSAO_ESTADO,
  estadoInicial,
  migrar,
  higienizarEstado,
  criarBackup,
  lerBackup
} from './core/estado.js';

export const CHAVE_STORAGE = 'sitemat.estado.v1';

async function carregarJson(caminhoRelativo) {
  const resp = await fetch(caminhoRelativo, { cache: 'no-cache' });
  if (!resp.ok) {
    throw new Error(`Falha ao carregar ${caminhoRelativo} (HTTP ${resp.status}).`);
  }
  return resp.json();
}

export async function carregarDadosOficiais() {
  const [curso, disciplinasJson, planosJson] = await Promise.all([
    carregarJson('./data/curso.json'),
    carregarJson('./data/disciplinas.json'),
    carregarJson('./data/planos.json')
  ]);

  const modalidades = Array.isArray(curso.modalidades) ? curso.modalidades : [];
  const modalidadeIds = modalidades.map((m) => m.id);
  const modalidadePadrao = modalidadeIds[0] || null;
  const oficiais = Array.isArray(disciplinasJson.disciplinas) ? disciplinasJson.disciplinas : [];
  const planos = Array.isArray(planosJson.planos) ? planosJson.planos : [];

  return {
    curso,
    oficiais,
    planos,
    modalidades,
    modalidadeIds,
    modalidadePadrao
  };
}

export function armazenamentoDisponivel() {
  try {
    const teste = '__sitemat_teste__';
    localStorage.setItem(teste, '1');
    localStorage.removeItem(teste);
    return true;
  } catch {
    return false;
  }
}

export function carregarEstadoLocal(oficiaisCtx) {
  const disponivel = armazenamentoDisponivel();
  const base = estadoInicial();
  base.aluno.modalidade = oficiaisCtx.modalidadePadrao;

  if (!disponivel) {
    return {
      estado: base,
      storageDisponivel: false,
      avisoStorage: 'Armazenamento local bloqueado neste navegador: alterações serão perdidas ao recarregar a página. Use "Exportar backup" para salvar.'
    };
  }

  let brutoTexto = null;
  try {
    brutoTexto = localStorage.getItem(CHAVE_STORAGE);
  } catch {
    return {
      estado: base,
      storageDisponivel: false,
      avisoStorage: 'Não foi possível ler o localStorage deste navegador.'
    };
  }

  if (!brutoTexto) {
    return { estado: base, storageDisponivel: true, avisoStorage: null };
  }

  try {
    const obj = JSON.parse(brutoTexto);
    const resMig = migrar(obj);
    if (!resMig.ok) {
      return {
        estado: base,
        storageDisponivel: true,
        avisoStorage: resMig.erro
      };
    }
    const resHig = higienizarEstado(resMig.dados, {
      oficiais: oficiaisCtx.oficiais,
      modalidades: oficiaisCtx.modalidadeIds
    }, false);
    const limpo = resHig.estado;
    if (!limpo.aluno.modalidade) {
      limpo.aluno.modalidade = oficiaisCtx.modalidadePadrao;
    }
    const avisoDescartadas = resHig.descartadas?.length
      ? `Alguns itens salvos ficaram incompatíveis e foram ignorados: ${resHig.descartadas.join(' ')}`
      : null;
    return { estado: limpo, storageDisponivel: true, avisoStorage: avisoDescartadas };
  } catch {
    return {
      estado: base,
      storageDisponivel: true,
      avisoStorage: 'Os dados salvos no navegador estavam corrompidos e não puderam ser carregados.'
    };
  }
}

export function salvarEstadoLocal(estado) {
  try {
    localStorage.setItem(CHAVE_STORAGE, JSON.stringify(estado));
    return true;
  } catch {
    return false;
  }
}

export function construirContextoCatalogo(dadosOficiais, estado) {
  return montarCatalogo(dadosOficiais.oficiais, estado.materiasCriadas);
}

export function exportarEstadoComoBackup(estado, curso) {
  return criarBackup(estado, curso, new Date());
}

export function importarBackupParaEstado(textoJson, dadosOficiais) {
  return lerBackup(textoJson, {
    oficiais: dadosOficiais.oficiais,
    modalidades: dadosOficiais.modalidadeIds,
    modalidadePadrao: dadosOficiais.modalidadePadrao
  });
}
