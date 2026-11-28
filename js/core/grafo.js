// Grafo de requisitos: detecção de ciclos e dependentes. Sem dependência de DOM.

/**
 * Procura ciclos inviáveis de requisitos.
 *
 * Aresta A -> B quer dizer "A depende de B".
 *  - pré-requisito é aresta forte (B precisa estar concluído ANTES de A);
 *  - correquisito é aresta fraca (B pode ser cursado junto com A).
 *
 * Um ciclo só é inviável se tiver pelo menos uma aresta forte. Dois correquisitos
 * que apontam um para o outro são possíveis (cursam-se no mesmo semestre).
 *
 * @param {Array<{id:string, prerequisitos?:string[], correquisitos?:string[]}>} disciplinas
 * @returns {string[]|null} lista de ids que formam o ciclo (o primeiro se repete no fim) ou null.
 */
export function encontrarCiclo(disciplinas) {
  const mapa = new Map();
  for (const d of disciplinas) mapa.set(d.id, d);

  const vizinhos = (id) => {
    const d = mapa.get(id);
    if (!d) return [];
    const out = [];
    for (const p of d.prerequisitos ?? []) if (mapa.has(p)) out.push({ para: p, forte: true });
    for (const c of d.correquisitos ?? []) if (mapa.has(c)) out.push({ para: c, forte: false });
    return out;
  };

  // Tarjan (iterativo) para componentes fortemente conexos.
  let contador = 0;
  const indice = new Map();
  const baixo = new Map();
  const naPilha = new Set();
  const pilha = [];
  const componentes = [];

  for (const raiz of mapa.keys()) {
    if (indice.has(raiz)) continue;
    const trabalho = [{ id: raiz, i: 0, viz: vizinhos(raiz) }];
    indice.set(raiz, contador);
    baixo.set(raiz, contador);
    contador++;
    pilha.push(raiz);
    naPilha.add(raiz);
    while (trabalho.length) {
      const topo = trabalho[trabalho.length - 1];
      if (topo.i < topo.viz.length) {
        const w = topo.viz[topo.i++].para;
        if (!indice.has(w)) {
          indice.set(w, contador);
          baixo.set(w, contador);
          contador++;
          pilha.push(w);
          naPilha.add(w);
          trabalho.push({ id: w, i: 0, viz: vizinhos(w) });
        } else if (naPilha.has(w)) {
          baixo.set(topo.id, Math.min(baixo.get(topo.id), indice.get(w)));
        }
      } else {
        if (baixo.get(topo.id) === indice.get(topo.id)) {
          const comp = [];
          let w;
          do {
            w = pilha.pop();
            naPilha.delete(w);
            comp.push(w);
          } while (w !== topo.id);
          componentes.push(comp);
        }
        trabalho.pop();
        if (trabalho.length) {
          const pai = trabalho[trabalho.length - 1];
          baixo.set(pai.id, Math.min(baixo.get(pai.id), baixo.get(topo.id)));
        }
      }
    }
  }

  for (const comp of componentes) {
    const conjunto = new Set(comp);
    // Existe aresta forte dentro do componente? (inclui auto-referência)
    let arestaForte = null;
    for (const id of comp) {
      for (const v of vizinhos(id)) {
        if (v.forte && conjunto.has(v.para)) {
          arestaForte = { de: id, para: v.para };
          break;
        }
      }
      if (arestaForte) break;
    }
    if (!arestaForte) continue;
    // Reconstrói um caminho de arestaForte.para de volta até arestaForte.de dentro do componente.
    const caminho = caminhoDentro(arestaForte.para, arestaForte.de, conjunto, vizinhos);
    return [arestaForte.de, ...(caminho ?? [arestaForte.para, arestaForte.de])];
  }
  return null;
}

function caminhoDentro(origem, destino, conjunto, vizinhos) {
  if (origem === destino) return [origem];
  const anterior = new Map([[origem, null]]);
  const fila = [origem];
  while (fila.length) {
    const atual = fila.shift();
    for (const v of vizinhos(atual)) {
      if (!conjunto.has(v.para) || anterior.has(v.para)) continue;
      anterior.set(v.para, atual);
      if (v.para === destino) {
        const out = [];
        for (let x = destino; x !== null; x = anterior.get(x)) out.push(x);
        return out.reverse();
      }
      fila.push(v.para);
    }
  }
  return null;
}

/** Mapa id -> ids das disciplinas que dependem dela (como pré-requisito ou correquisito). */
export function mapaDependentes(disciplinas) {
  const dep = new Map();
  for (const d of disciplinas) dep.set(d.id, []);
  for (const d of disciplinas) {
    for (const r of new Set([...(d.prerequisitos ?? []), ...(d.correquisitos ?? [])])) {
      if (dep.has(r)) dep.get(r).push(d.id);
    }
  }
  return dep;
}
