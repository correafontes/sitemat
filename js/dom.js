/**
 * Utilitários seguros de manipulação de DOM (sem innerHTML) e arquivos.
 */

/**
 * Cria um elemento HTML com atributos, listeners e filhos (strings viram textNode).
 */
export function el(tag, attrs = null, ...filhos) {
  const nodo = document.createElement(tag);
  if (attrs) {
    for (const [chave, valor] of Object.entries(attrs)) {
      if (valor === null || valor === undefined || valor === false) continue;
      if (chave === 'class' || chave === 'className') {
        nodo.className = String(valor);
      } else if (chave === 'dataset' && typeof valor === 'object') {
        for (const [dk, dv] of Object.entries(valor)) {
          if (dv !== null && dv !== undefined) nodo.dataset[dk] = String(dv);
        }
      } else if (chave.startsWith('on') && typeof valor === 'function') {
        nodo.addEventListener(chave.slice(2).toLowerCase(), valor);
      } else if (chave === 'value' && ('value' in nodo)) {
        nodo.value = String(valor);
      } else if (chave === 'checked' && ('checked' in nodo)) {
        nodo.checked = Boolean(valor);
      } else if (chave === 'disabled' && ('disabled' in nodo)) {
        nodo.disabled = Boolean(valor);
      } else if (chave === 'selected' && ('selected' in nodo)) {
        nodo.selected = Boolean(valor);
      } else if (valor === true) {
        nodo.setAttribute(chave, '');
      } else {
        nodo.setAttribute(chave, String(valor));
      }
    }
  }

  for (const filho of filhos.flat(Infinity)) {
    if (filho === null || filho === undefined || filho === false) continue;
    if (typeof filho === 'string' || typeof filho === 'number') {
      nodo.appendChild(document.createTextNode(String(filho)));
    } else if (filho instanceof Node) {
      nodo.appendChild(filho);
    }
  }
  return nodo;
}

export function limpar(nodo) {
  if (!nodo) return nodo;
  nodo.replaceChildren();
  return nodo;
}

export function normalizarBusca(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function baixarJson(objeto, nomeArquivo) {
  const conteudo = JSON.stringify(objeto, null, 2);
  const blob = new Blob([conteudo], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: nomeArquivo });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function lerArquivoTexto(arquivo, limiteBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (!arquivo) {
      reject(new Error('Nenhum arquivo selecionado.'));
      return;
    }
    if (arquivo.size > limiteBytes) {
      reject(new Error('O arquivo excede o tamanho máximo permitido (2 MB).'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.readAsText(arquivo, 'utf-8');
  });
}

export function formatarDataBr(data = new Date()) {
  const d = data instanceof Date ? data : new Date(data);
  if (Number.isNaN(d.getTime())) return '';
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = String(d.getFullYear());
  return `${dia}/${mes}/${ano}`;
}
