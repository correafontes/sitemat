# Planejador de Grade e Formatura — Matemática (Unesp Rio Claro)

Site 100% estático em português do Brasil (HTML, CSS e JavaScript com módulos ES, sem etapa de build) para estudantes do curso de **Matemática** montarem sua grade horária semanal, gerenciarem matérias personalizadas, acompanharem o histórico até a formatura e compararem rotas até a conclusão do curso.

Compatível com celulares a partir de **360 px** (sem rolagem horizontal), teclado e hospedagem em subcaminho no **GitHub Pages** (`usuario.github.io/nome-do-repositorio/`).

---

## Páginas do site

- **`index.html` — Montador de grade**: montagem semanal com clique/toque, seletor global entre **Licenciatura**, **Bacharelado** e **Lic + Bach**, troca de turma, busca e filtros (*semestre sugerido*, *tipo*, *"só as que posso cursar"*, *"só as que cabem nos horários livres"*), verificação imediata de choques de horário, pré-requisitos, correquisitos, créditos mínimos, matéria já concluída, período de oferta e excesso de créditos; salvar/carregar múltiplas grades e exportar em **PDF (A4 paisagem)**.
- **`materias.html` — Cadastro de matérias**: criar, editar e excluir disciplinas personalizadas no navegador (`localStorage`), enquadrando-as na Licenciatura e/ou no Bacharelado, validar códigos repetidos, horários inválidos e ciclos de pré-requisitos, avisar sobre dependentes antes de excluir e exportar as matérias criadas em JSON para incorporação no repositório.
- **`historico.html` — Histórico e progresso**: marcar disciplinas como *Concluída*, *Cursando* ou *Não feita* (com atalho *"Marcar semestre inteiro"*), registrar horas de ATPA/Atividades Complementares, acompanhar o progresso da **Licenciatura** (`201 cr`), do **Bacharelado** (`174 cr`, sem estágio) ou o painel combinado **Lic + Bach** (`249 cr` únicos) e listar o que fica liberado.
- **`planejador.html` — Planejador de rotas**: carregar planos prontos de 1 ou 2 modalidades (`data/planos.json`), planejar **Só Licenciatura**, **Só Bacharelado**, ou os **3 caminhos possíveis para fazer as duas modalidades** (**Lic → Bach**, **Bach → Lic**, **Misto** em paralelo e **Comparar os 3 caminhos** lado a lado); calcular rotas via **Web Worker**, exibir limite inferior teórico, marcos de formatura e abrir qualquer semestre planejado diretamente no montador.

---

## Dados incluídos no repositório (`data/`)

Em vez de dados fictícios, o diretório `data/` foi preenchido com os documentos oficiais fornecidos para o curso:

- **`data/curso.json`** — Instituição, campus, turno, habilitações (`licenciatura` e `bacharelado`), requisitos para formatura e referências da minuta.
- **`data/disciplinas.json`** — 84 disciplinas do Currículo 2023 do IGCE/Unesp Rio Claro, com pré-requisitos, correquisitos, créditos mínimos e turmas/horários da Minuta de Horários 2027 (atualizada em 18/11/2026).
- **`data/planos.json`** — Modelos prontos para uma modalidade (*Grade sugerida do curso*, *Formar mais rápido* e *Carga reduzida*) e para duas modalidades (*Dupla: Licenciatura -> Bacharelado*, *Dupla: Bacharelado -> Licenciatura* e *Dupla: Caminho misto*), que se adaptam ao histórico marcado ao carregar.

> **Nota:** `data/curso.json` está configurado com `"dadosExemplo": false`. Caso deseje testar outro curso com conjunto fictício, ative `"dadosExemplo": true` para exibir o aviso de dados de exemplo no topo das páginas.

### Decisões registradas nos dados e regras

1. **Limite de créditos por semestre (`28`, provisório)**: o PPP 2023 não fixa um teto explícito por semestre; adotou-se `28` (a maior carga semestral sugerida na Licenciatura) com `"limiteCreditosConfirmado": false`, aviso no montador e campo editável pelo estudante.
2. **Estágio I (`EDO2131`) com `creditosMinimos: 96`**: o PPP estabelece início do estágio supervisionado *"a partir do terceiro ano"*; os `96` créditos correspondem à soma das disciplinas obrigatórias dos 4 primeiros semestres da Licenciatura.
3. **Disciplinas ausentes na minuta 2027 (`SC-CDI2` e `SC-EDFIN`)**: *Cálculo Diferencial e Integral II* (prevista para retorno em 2028) e *Educação Financeira* (prevista para 2030) não constam na minuta 2027; estão cadastradas com código interno provisório, `"turmas": []`, `"codigoOficial": false` e `"horarioPendente": true`.
4. **Rol de 25 optativas sem horário publicado (`OPT-*`)**: incluídas conforme as tabelas do PPP (pp. 41–42 e 61) com `"oferta": "ambos"`, `"turmas": []`, `"codigoOficial": false` e `"horarioPendente": true` para permitir o planejamento dos `8` créditos optativos exigidos.
5. **Oferta conjunta (`MAT0087` + `MAT0088`)**: em 2027, *Geometria Analítica Plana* e *Geometria Analítica Espacial* compartilham turma única na minuta; ambas usam `"grupoAula": "GA-2027"` para que a regra de choque não bloqueie a matrícula simultânea excepcional.
6. **Observação em `MAT0085`**: *Cálculo I* possui `6` créditos no PPP e `4h` semanais na minuta 2027, além de choque conhecido na minuta com `FSI2266` (*Física Geral I*).
7. **Sem TCC obrigatório e ATPA/AC de 210h**: ambas as modalidades têm `"trabalhoConclusao": false` e `210` horas de atividades complementares/ATPA; a Licenciatura totaliza `193` créditos obrigatórios (`166` regulares + `27` de estágio em 4 disciplinas) + `8` de optativas, e o Bacharelado totaliza `166` créditos obrigatórios + `8` de optativas.
8. **Horários futuros**: o planejador e o montador assumem que as turmas e períodos de oferta publicados na minuta atual se repetem nos próximos semestres, exibindo esse aviso na tela.
9. **Otimização e rótulo de otimalidade**: o planejador calcula um limite inferior teórico (`max(maior cadeia pré-requisito/oferta, créditos restantes ÷ limite)`) e só exibe o selo **"Ótima"** quando uma rota atinge esse limite ou quando a busca foi exaustiva sem omissão de optativas; nos demais casos, exibe **"Melhor encontrada"**.
10. **Caminhos para fazer as duas modalidades (PPP 2023, p. 65)**: como `28` disciplinas (`118 cr`) são comuns, quem conclui uma habilitação precisa apenas das específicas da outra (`Lic → Bach`: +`48 cr` em ~`3–4` semestres; `Bach → Lic`: +`75 cr` incluindo a cadeia de 4 estágios; `Misto`: cursa ambas em paralelo desde o início). O planejador modela os três caminhos com prazo expandido de planejamento (`16` semestres) e sinaliza quando uma rota ultrapassa os `12` semestres regulamentares de uma graduação simples.

---

## Como rodar localmente

Como o projeto utiliza módulos ES (`<script type="module">`) e `fetch('./data/...')`, abrir `index.html` diretamente pelo protocolo `file://` é bloqueado pelo navegador. Use qualquer servidor HTTP estático na raiz do projeto:

```bash
python -m http.server 8000
```

Depois acesse no navegador:

```text
http://localhost:8000/index.html
```

---

## Como rodar os testes automatizados

Os testes das regras de horário, pré-requisitos, ciclos, validação, backup, dados oficiais, Bacharelado e dupla modalidade (`tests/dupla-modalidade.test.js`), rotas e geração de PDF rodam com Node.js nativo (v20+ recomendada; testado em Node v22):

```bash
node --test
```

---

## Como publicar no GitHub Pages

1. Suba todos os arquivos do projeto para um repositório no GitHub (incluindo o arquivo `.nojekyll`, que impede o processamento Jekyll e garante o carregamento direto de todos os caminhos).
2. No GitHub, acesse **Settings → Pages**.
3. Em **Build and deployment**, selecione **Deploy from a branch**, escolha a branch principal (por exemplo `main`) e a pasta `/ (root)`.
4. Salve e aguarde a publicação em `https://usuario.github.io/nome-do-repositorio/`.

Todos os links entre páginas, folhas de estilo, scripts, `data/*.json`, `vendor/` e o Web Worker usam caminhos relativos (`./...`), portanto funcionam automaticamente tanto na raiz quanto em subcaminhos.

---

## Como atualizar matérias, horários ou adaptar para outro curso

A cada semestre (ou ao receber nova grade horária oficial):

1. **Ajuste os dados em `data/`**:
   - Atualize turmas, horários e pré-requisitos em `data/disciplinas.json` (caso tenha cadastrado disciplinas novas pela tela `materias.html`, clique em **Exportar matérias criadas (JSON)** e copie os objetos para `data/disciplinas.json`).
   - Se o período de referência, limite de créditos ou habilitações mudarem, atualize `data/curso.json` (ou troque todo o conjunto de arquivos em `data/` pelos do seu curso/campus).
   - Se desejar novos planos prontos no planejador, edite `data/planos.json`.
2. **Valide antes de publicar**:
   - Execute `node --test` para conferir integridade dos códigos, soma de créditos, ausência de ciclos nos requisitos e geração válida de rotas e PDF.
3. **Salve um backup antes de mudanças grandes**:
   - Dados dos alunos ficam no `localStorage` do navegador (chave `sitemat.estado.v1`). Sempre oriente os usuários a utilizarem **Exportar backup** em JSON antes de limpar dados do navegador.

---

## Bibliotecas externas

- **jsPDF `2.5.2`** (MIT License) incluída localmente em `vendor/jspdf-2.5.2.umd.min.js` para geração client-side do PDF em A4 paisagem sem dependência de servidor nem CDNs externos em tempo de execução.
