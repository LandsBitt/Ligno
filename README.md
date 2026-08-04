<div align="center">

<img src="public/favicon.svg" width="72" alt="Ligno" />

# Ligno

**Leitor de EPUB que roda inteiro no navegador.** Sem servidor, sem upload,
sem conta — a biblioteca vive no seu dispositivo e funciona offline.

[**▶ Demo ao vivo**](https://lignoreader.netlify.app/) &nbsp;·&nbsp;
[Destaques técnicos](#destaques-técnicos) &nbsp;·&nbsp;
[Arquitetura](#arquitetura) &nbsp;·&nbsp;
[Testes](#testes-e-ci)

[![CI](https://github.com/LandsBitt/Ligno/actions/workflows/ci.yml/badge.svg)](https://github.com/LandsBitt/Ligno/actions/workflows/ci.yml)
![React 18](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=white)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Vite 7](https://img.shields.io/badge/Vite-7-646cff?logo=vite&logoColor=white)
![PWA offline](https://img.shields.io/badge/PWA-offline-B67E3C)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![runtime deps](https://img.shields.io/badge/runtime-react%20%2B%20jszip-success)
[![licença PolyForm NC](https://img.shields.io/badge/licen%C3%A7a-PolyForm%20NC%201.0.0-informational)](LICENSE)

<img src="docs/screenshot-library.png" width="49%" alt="Biblioteca" />
<img src="docs/screenshot-reader-dark.png" width="49%" alt="Leitor no tema escuro com o painel de aparência" />

</div>

---

## O que é

Ligno abre um arquivo `.epub` e o transforma em uma experiência de leitura
comparável à do Kindle ou do Apple Books — paginação por colunas, tipografia
ajustável, destaques, notas de rodapé em popup, busca no livro — **usando só
APIs do navegador**. Nenhum byte do seu livro sai do dispositivo.

O mesmo código-fonte gera três produtos: um site estático, um PWA instalável e
um aplicativo desktop nativo (Tauri/Rust).

| | |
|---|---|
| **Runtime deps** | `react` + `jszip`. O parser de EPUB, o motor de paginação, o store de estado e a camada de persistência são escritos à mão. |
| **Backend** | Nenhum. `dist/` é estático e roda de qualquer subpasta (`base: './'`). |
| **Persistência** | IndexedDB (blobs dos livros, capas, progresso, destaques) atrás de uma interface de provider. |
| **Tamanho** | ~3.700 linhas de TypeScript/CSS em `src/`. |

---

## Destaques técnicos

Estes são os problemas que fizeram o projeto valer a pena — cada um com o
arquivo onde ele foi resolvido.

### Posição de leitura imune ao layout · [`lib/epub/position.ts`](src/lib/epub/position.ts)

O pior bug possível num leitor é perder o lugar. Salvar "página 42" quebra
assim que o usuário troca a fonte, gira o celular ou muda de paginado para
rolagem — a página 42 passa a ser outro texto.

Ligno persiste um **offset de caractere** dentro da seção, o mesmo sistema de
coordenadas usado pelas âncoras de destaque. Na restauração, o offset é
remapeado para a geometria atual via `TreeWalker` + `Range.getClientRects()`,
com **busca binária** sobre os retângulos para achar a página correspondente.
A reancoragem roda também em `resize`, no reflow de tipografia e na troca
paginado↔rolagem.

### Motor de paginação imperativo · [`components/Reader/ReaderEngine.ts`](src/components/Reader/ReaderEngine.ts)

Paginação por colunas CSS exige medir o DOM (`scrollWidth`), calcular o passo
e aplicar `translateX` — um laço de leitura/escrita que o modelo declarativo do
React atrapalha mais do que ajuda. A decisão consciente foi isolar isso numa
classe imperativa de ~800 linhas, controlada por `ref` e que publica um
snapshot imutável via **`useSyncExternalStore`**. O React continua dono da UI;
o engine é dono do layout.

Dois detalhes que só aparecem quando você realmente usa o leitor:

- **Passo de coluna fracionário** — `clientWidth` é arredondado para inteiro e
  acumulava ~3 px de erro por página; trocar para `getBoundingClientRect()`
  eliminou o desalinhamento progressivo.
- **`settleImages()`** — espera `img.decode()` de todas as imagens pendentes
  antes de medir, com timeout de 800 ms para nunca travar numa imagem quebrada.

### EPUB é conteúdo não confiável · [`lib/epub/parser.ts`](src/lib/epub/parser.ts)

Um `.epub` é um ZIP com XHTML arbitrário que será injetado no DOM da aplicação.
`loadSection` remove `script`/`iframe`/`object`/`embed`/`form`/`base`/`link`,
todos os atributos `on*` e URLs `javascript:`, `vbscript:` e `data:text/html`;
links externos ganham `rel="noopener noreferrer"`.
Há uma suíte E2E dedicada que abre um **EPUB malicioso** e verifica que nada
executa: [`test/e2e-sanitize.mjs`](test/e2e-sanitize.mjs).

### Métricas que não mentem

- **Progresso ponderado** pelo tamanho de texto de cada seção (prefix-sums
  sobre `sectionSizes()`), não pela contagem de capítulos — capítulo de 2
  páginas não vale o mesmo que um de 40.
- **Tempo restante real**: EMA da velocidade de leitura medida do usuário
  (chars/min entre viradas de página, filtrando saltos e ociosidade),
  persistida entre sessões.
- **`furthest` separado de `progress`**: o progresso exibido nunca anda para
  trás, e só *gestos de leitura* o avançam — pular para uma nota no fim do
  livro não marca o livro como concluído.

### Offline de verdade

`vite-plugin-pwa` pré-cacheia o shell e **todas as fontes self-hosted**
(`@fontsource`, zero CDN — uma CDN quebraria a promessa de offline e vazaria
requests). Livros, capas, progresso e destaques ficam em IndexedDB. Depois da
primeira visita, o avião não muda nada.

### Camada de storage plugável · [`lib/storage/providers.ts`](src/lib/storage/providers.ts)

A UI nunca fala com IndexedDB; ela fala com o facade `library`. Adicionar
backup no Google Drive é implementar a interface `StorageProvider`
(`listBooks`, `saveFile`, `saveProgress`, `listHighlights`…) — nenhum
componente muda.

### Detalhes de produto

Notas de rodapé em **popup** (padrão Kindle) com heurística de `epub:type` e
tamanho; sumário que respeita `#fragment` (capítulo que começa no meio de um
arquivo); busca no livro sem acento e com contexto; **swipe** que acompanha o
dedo com resistência nas bordas e virada por distância ou velocidade; modais
próprios em vez de `prompt`/`confirm` nativos (que não funcionam no Tauri);
remoção com **Desfazer** de 5 s; dedupe de import por `dc:identifier`;
Error Boundary com tela de recuperação.

---

## Arquitetura

```
index.html                  entry do Vite
src/
  main.tsx                  bootstrap — carrega settings antes de montar o React
  App.tsx                   roteamento Biblioteca <-> Leitor + feature flags
  types.ts                  domínio: BookMeta, Settings, Highlight, StorageProvider
  lib/
    constants.ts            THEMES, FONTS, applyTheme (design tokens em CSS vars)
    dictionary.ts           Dicionário Aberto (TEI) com cache em IndexedDB
    epub/
      parser.ts             EpubBook: unzip, OPF/spine, metadados, capa, TOC, sanitize
      position.ts           offset de caractere <-> página/scrollTop  ← núcleo
      anchor.ts             offsets de destaque, wrap/unwrap, recolor
      import.ts             arquivo -> metadados + blob (com dedupe)
      pick.ts               file picker + drag-and-drop
    storage/
      db.ts                 wrapper de IndexedDB (v2: books, files, covers, highlights)
      providers.ts          LocalProvider + GoogleDriveProvider (stub) + facade `library`
  state/
    settingsStore.ts        store observável, framework-agnostic
    useSettings.ts          ponte para React via useSyncExternalStore
  components/
    Library/                Library, BookCard
    Reader/                 Reader (React) + ReaderEngine (imperativo) + AppearancePanel
    ui/                     Icon, toasts, loaders, promptText()
  styles/global.css         reset, tokens de tema, regras do XHTML injetado
src-tauri/                  shell desktop (Rust) — bundles MSI/NSIS
```

**Princípio que guia o desenho:** o React cuida do que é declarativo (listas,
painéis, estado de UI) e sai da frente do que é medição de layout. As fronteiras
entre os dois mundos são explícitas — `ref` para dentro, `useSyncExternalStore`
para fora.

---

## Rodando localmente

```bash
npm install
npm run dev          # http://localhost:5173
```

**Build de produção** (estático, sem servidor):

```bash
npm run build        # tsc -b + Vite + geração do service worker -> dist/
npm run preview      # http://localhost:8099
```

**Desktop (Tauri 2):**

```bash
npm run desktop:dev
npm run desktop:build    # bundles MSI/NSIS em src-tauri/target/release/bundle
```

Deploy: a pasta `dist/` sobe direto em Netlify, Vercel ou GitHub Pages.

---

## Testes e CI

Três camadas, todas rodando em cada push via
[GitHub Actions](.github/workflows/ci.yml):

```bash
npm run lint             # ESLint 10 flat config (typescript-eslint + react-hooks)
npm run test:unit        # Vitest + jsdom — 17 testes de parser.ts e anchor.ts

npm run build && npm run preview &
npm run test:e2e         # fluxo completo: import -> leitura -> persistência
npm run test:position    # posição preservada entre fonte/janela/paginado<->rolagem
npm run test:sanitize    # EPUB malicioso não executa nada
npm run test:links       # notas de rodapé, âncoras de TOC, progresso monotônico
npm run test:ux          # swipe, busca, modais, dedupe, undo
```

Os E2E usam Playwright contra o build real de produção (não o dev server) e um
EPUB de teste versionado no repositório. O pipeline é
`lint → unit → build → 5 suítes E2E com Chromium`.

---

## Roadmap

- **Acessibilidade** — `aria-label` nos controles de página, focus-trap nos
  drawers, navegação de menus por teclado, `prefers-reduced-motion`.
- **Fase 2** — tradução inline, exportar destaques em Markdown, leitura em voz
  alta (Web Speech API), estatísticas de leitura (sequência de dias, tempo por
  sessão).
- **Fase 3** — `GoogleDriveProvider` para backup manual e sincronização de
  progresso entre dispositivos.

---

## Licença

[PolyForm Noncommercial 1.0.0](LICENSE) — o código é público e pode ser lido,
estudado, modificado e executado livremente para **fins não comerciais**: uso
pessoal, estudo, pesquisa, projetos de hobby, instituições de ensino e
organizações sem fins lucrativos.

**Uso comercial não é permitido** sem autorização por escrito. Se você quer usar
o Ligno (ou parte dele) em um produto comercial, [abra uma
issue](https://github.com/LandsBitt/Ligno/issues) ou entre em contato.

---

<div align="center">

Feito por **[Roland Bittencourt](https://github.com/LandsBitt)** ·
[lignoreader.netlify.app](https://lignoreader.netlify.app/)

</div>
