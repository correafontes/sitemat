import { el, limpar, baixarJson, lerArquivoTexto } from './dom.js';
import {
  carregarDadosOficiais,
  carregarEstadoLocal,
  salvarEstadoLocal,
  construirContextoCatalogo,
  exportarEstadoComoBackup,
  importarBackupParaEstado
} from './armazenamento.js';
import { VERSAO_ESTADO } from './core/estado.js';
import { MODALIDADE_AMBAS } from './core/catalogo.js';

export const PAGINAS = [
  { href: './index.html', rotulo: 'Montador de grade', chave: 'montador' },
  { href: './materias.html', rotulo: 'Matérias', chave: 'materias' },
  { href: './historico.html', rotulo: 'Histórico', chave: 'historico' },
  { href: './planejador.html', rotulo: 'Planejador de rotas', chave: 'planejador' }
];

function montarBanner(classe, titulo, texto, acao = null, compacto = false) {
  return el('div', { class: `aviso-caixa${compacto ? ' aviso-compacto' : ''} aviso-${classe}`, role: classe === 'erro' ? 'alert' : 'status' },
    el('div', { class: 'aviso-conteudo' },
      titulo ? el('strong', null, `${titulo}: `) : null,
      el('span', null, texto)
    ),
    acao
  );
}

export async function iniciarAplicacao({ paginaAtiva, aoAtualizar }) {
  const cabecalhoEl = document.getElementById('cabecalho-app');
  const faixasEl = document.getElementById('faixas-aviso');
  const rodapeEl = document.getElementById('rodape-app');
  const conteudoEl = document.getElementById('conteudo');

  let dadosOficiais;
  try {
    dadosOficiais = await carregarDadosOficiais();
  } catch (err) {
    if (conteudoEl) {
      limpar(conteudoEl);
      conteudoEl.appendChild(
        montarBanner(
          'erro',
          'Não foi possível carregar os dados do curso',
          `${err.message} Se você abriu o arquivo HTML diretamente pelo explorador (file://), execute um servidor HTTP local (por exemplo: "python -m http.server") e acesse pelo navegador.`
        )
      );
    }
    throw err;
  }

  const cargaLocal = carregarEstadoLocal(dadosOficiais);
  const app = {
    dadosOficiais,
    curso: dadosOficiais.curso,
    modalidades: dadosOficiais.modalidades,
    planos: dadosOficiais.planos,
    estado: cargaLocal.estado,
    catalogo: construirContextoCatalogo(dadosOficiais, cargaLocal.estado),
    storageDisponivel: cargaLocal.storageDisponivel,
    avisoStorage: cargaLocal.avisoStorage,
    mensagemTransiente: null,
    notificar(texto, tipo = 'sucesso') {
      app.mensagemTransiente = texto ? { texto, tipo } : null;
      renderFaixas();
    },
    modalidadeAtual() {
      const m = app.estado.aluno?.modalidade;
      if (m === MODALIDADE_AMBAS && dadosOficiais.modalidadeIds.length >= 2) return MODALIDADE_AMBAS;
      if (m && dadosOficiais.modalidadeIds.includes(m)) return m;
      return dadosOficiais.modalidadePadrao;
    },
    infoModalidadesPorId() {
      return Object.fromEntries(dadosOficiais.modalidades.map((m) => [m.id, m]));
    },
    infoModalidadeAtual() {
      const id = app.modalidadeAtual();
      if (id === MODALIDADE_AMBAS) {
        const porId = app.infoModalidadesPorId();
        return {
          id: MODALIDADE_AMBAS,
          nome: 'Licenciatura + Bacharelado',
          creditosOptativas: Math.max(porId.licenciatura?.creditosOptativas ?? 0, porId.bacharelado?.creditosOptativas ?? 0),
          horasAtividades: porId.licenciatura?.horasAtividades ?? porId.bacharelado?.horasAtividades ?? 0,
          nomeAtividades: 'ATPA / Atividades Complementares',
          trabalhoConclusao: false,
          textoRequisitos: 'Integralização combinada das duas modalidades (núcleo comum + específicas da Licenciatura com estágios + específicas do Bacharelado + 8 créditos de optativas do rol da Licenciatura).'
        };
      }
      return dadosOficiais.modalidades.find((m) => m.id === id) || dadosOficiais.modalidades[0] || null;
    },
    limiteCreditosAtual() {
      const custom = Number(app.estado.aluno?.limiteCreditos);
      if (Number.isInteger(custom) && custom >= 1) return custom;
      return dadosOficiais.curso.limiteCreditosSemestre || 28;
    },
    salvar({ reconstruir = false, renderizar = true } = {}) {
      if (reconstruir) {
        app.catalogo = construirContextoCatalogo(dadosOficiais, app.estado);
      }
      const ok = salvarEstadoLocal(app.estado);
      if (!ok && app.storageDisponivel) {
        app.avisoStorage = 'Não foi possível salvar no navegador (cota excedida ou armazenamento bloqueado). Exporte um backup em JSON para não perder suas alterações.';
        renderFaixas();
      }
      if (renderizar) {
        renderCabecalho();
        aoAtualizar(app);
      }
    }
  };

  let inputBackup = null;

  function executarExportacaoBackup() {
    const bkp = exportarEstadoComoBackup(app.estado, app.curso);
    const dataStr = new Date().toISOString().slice(0, 10);
    baixarJson(bkp, `sitemat-backup-${dataStr}.json`);
    app.notificar('Backup exportado em arquivo JSON.', 'sucesso');
  }

  async function lidarImportacaoArquivo(evento) {
    const arquivo = evento.target?.files?.[0];
    evento.target.value = '';
    if (!arquivo) return;
    try {
      const texto = await lerArquivoTexto(arquivo);
      const res = importarBackupParaEstado(texto, dadosOficiais);
      if (!res.ok) {
        app.notificar(res.erros.join(' '), 'erro');
        return;
      }
      app.estado = res.estado;
      app.catalogo = construirContextoCatalogo(dadosOficiais, app.estado);
      salvarEstadoLocal(app.estado);
      renderCabecalho();
      renderFaixas();
      aoAtualizar(app);
      app.notificar('Backup importado e dados restaurados com sucesso.', 'sucesso');
    } catch (err) {
      app.notificar(err.message || 'Erro ao ler arquivo de backup.', 'erro');
    }
  }

  function renderCabecalho() {
    if (!cabecalhoEl) return;
    limpar(cabecalhoEl);

    const modAtual = app.modalidadeAtual();
    const opcoesModalidade = app.modalidades.map((m) => ({ id: m.id, nome: m.nome }));
    if (app.modalidades.length >= 2) {
      opcoesModalidade.push({ id: MODALIDADE_AMBAS, nome: 'Lic + Bach' });
    }
    const grupoModalidade = el('div', {
      class: 'seletor-modalidade',
      role: 'radiogroup',
      'aria-label': 'Habilitação ativa do curso'
    },
    opcoesModalidade.map((op) =>
      el('button', {
        type: 'button',
        role: 'radio',
        class: `mod-pill${modAtual === op.id ? ' ativo' : ''}`,
        'aria-checked': String(modAtual === op.id),
        onClick: () => {
          if (app.estado.aluno.modalidade === op.id) return;
          app.estado.aluno.modalidade = op.id;
          app.salvar({ renderizar: true });
        }
      }, op.nome)
    ));

    if (!inputBackup) {
      inputBackup = el('input', {
        type: 'file',
        accept: '.json,application/json',
        class: 'oculto-visualmente',
        'aria-label': 'Selecionar arquivo JSON de backup',
        onChange: lidarImportacaoArquivo
      });
    }

    const nav = el('nav', { class: 'nav-principal', 'aria-label': 'Páginas do sistema' },
      el('ul', { class: 'nav-lista' },
        PAGINAS.map((p) => {
          const ativa = p.chave === paginaAtiva;
          return el('li', null,
            el('a', {
              href: p.href,
              class: `nav-link${ativa ? ' ativo' : ''}`,
              'aria-current': ativa ? 'page' : null
            }, p.rotulo)
          );
        })
      )
    );

    const topo = el('div', { class: 'cabecalho-conteudo' },
      el('div', { class: 'marca-bloco' },
        el('a', { href: './index.html', class: 'marca-titulo' },
          `${app.curso.curso} — Grade e Formatura`
        ),
        el('p', { class: 'marca-subtitulo' },
          `${app.curso.instituicao} • ${app.curso.campus} (Currículo ${app.curso.curriculo}, ${app.curso.turno})`
        )
      ),
      el('div', { class: 'cabecalho-controles' },
        grupoModalidade,
        el('div', { class: 'acoes-backup' },
          el('button', { type: 'button', class: 'btn btn-secundario', onClick: executarExportacaoBackup }, 'Exportar backup'),
          el('button', { type: 'button', class: 'btn btn-secundario', onClick: () => inputBackup.click() }, 'Importar backup'),
          inputBackup
        )
      )
    );

    cabecalhoEl.append(topo, nav);
  }

  function renderFaixas() {
    if (!faixasEl) return;
    limpar(faixasEl);

    if (app.mensagemTransiente) {
      faixasEl.appendChild(
        montarBanner(
          app.mensagemTransiente.tipo,
          null,
          app.mensagemTransiente.texto,
          el('button', {
            type: 'button',
            class: 'btn-fechar-aviso',
            'aria-label': 'Fechar aviso',
            onClick: () => {
              app.mensagemTransiente = null;
              renderFaixas();
            }
          }, '✕')
        )
      );
    }

    if (app.curso.dadosExemplo) {
      faixasEl.appendChild(
        montarBanner('aviso', 'Dados de exemplo', 'Este site está exibindo um conjunto fictício de exemplo. Substitua os JSONs em data/ pelos dados reais do curso.')
      );
    }

    if (app.curso.horariosReferencia?.texto) {
      faixasEl.appendChild(
        montarBanner('info', 'Referência dos horários', app.curso.horariosReferencia.texto, null, true)
      );
    }

    if (app.avisoStorage) {
      faixasEl.appendChild(montarBanner('aviso', 'Armazenamento local', app.avisoStorage, null, true));
    }

    if (app.catalogo.ignoradas.length > 0) {
      const lista = app.catalogo.ignoradas.map((x) => x.id).join(', ');
      faixasEl.appendChild(
        montarBanner('aviso', 'Códigos ignorados', `Matérias criadas com código idêntico ao oficial foram ignoradas para preservar o catálogo oficial: ${lista}.`)
      );
    }
  }

  function renderRodape() {
    if (!rodapeEl) return;
    limpar(rodapeEl);
    const fontes = Array.isArray(app.curso.fontes) ? app.curso.fontes.join(' | ') : '';
    rodapeEl.appendChild(
      el('div', { class: 'rodape-conteudo' },
        app.curso.avisoGeral ? el('p', null, app.curso.avisoGeral) : null,
        fontes ? el('p', { class: 'texto-suave' }, `Fontes: ${fontes}.`) : null,
        el('p', { class: 'texto-suave' }, `Formato local v${VERSAO_ESTADO} • Os dados ficam salvos apenas no seu navegador (faça backup em JSON antes de limpar o navegador).`)
      )
    );
  }

  renderCabecalho();
  renderFaixas();
  renderRodape();
  aoAtualizar(app);
  return app;
}
