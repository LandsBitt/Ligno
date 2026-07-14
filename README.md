# Ligno

Leitor de EPUB para navegador — biblioteca pessoal, leitura offline, tipografia
ajustável e temas. **React + TypeScript + Vite.**

![stack](https://img.shields.io/badge/React-18-61dafb) ![ts](https://img.shields.io/badge/TypeScript-5-3178c6) ![vite](https://img.shields.io/badge/Vite-7-646cff) ![pwa](https://img.shields.io/badge/PWA-offline-B67E3C)

## Rodando localmente

```bash
npm install
npm run dev        # http://localhost:5173
```

Build de produção (estático, sem servidor):

```bash
npm run build      # gera dist/
npm run preview    # serve o build em http://localhost:8099
```

Deploy grátis: publique a pasta `dist/` em GitHub Pages, Netlify ou Vercel.
`base: './'` no Vite mantém os caminhos relativos, então funciona em qualquer subpasta.

## Destaques técnicos

- **Parsing real de EPUB no cliente** (`JSZip`): unzip, leitura de OPF/spine,
  metadados, capa e sumário (EPUB3 `nav` ou EPUB2 `ncx`), com **sanitização**
  do HTML (EPUB é conteúdo não confiável: handlers `on*`, iframes e URLs
  `javascript:` são removidos).
- **PWA instalável e 100% offline** — `vite-plugin-pwa` pré-cacheia o shell e
  todas as fontes (self-hosted via `@fontsource`, zero CDN); IndexedDB guarda
  livros (blobs), progresso, destaques e preferências.
- **Posição de leitura à prova de layout** — a localização é salva como offset
  de caractere (`lib/epub/position.ts`), então mudar fonte, janela, dispositivo
  ou o modo paginado↔rolagem devolve você ao mesmo trecho.
- **Notas de rodapé em popup** (padrão Kindle) e links internos navegáveis;
  sumário respeita âncoras `#fragment` (capítulos no meio de um arquivo).
- **Métricas reais** — progresso ponderado pelo tamanho de texto de cada seção
  e tempo restante calculado com a velocidade de leitura medida do usuário.
- **Busca no livro** (sem acento, com contexto) com salto direto ao trecho;
  **swipe** com acompanhamento do dedo no touch; modais próprios e remoção
  com "Desfazer" (nada de `prompt`/`confirm` nativos — funciona no Tauri).
- **Robustez** — dedupe de import por `dc:identifier`, capas como Blob em
  store próprio (IndexedDB v2) e Error Boundary com tela de recuperação.
- **Motor de leitura imperativo** (`ReaderEngine`) para paginação por colunas
  CSS — mede o DOM (`scrollWidth`), aplica `translateX` e virada de página. É
  controlado por um componente React via `ref`, e publica um snapshot via
  `useSyncExternalStore`. Deixar a paginação imperativa (em vez de forçá-la ao
  modelo declarativo) é uma decisão consciente.
- **Camada de armazenamento com providers**: a UI fala só com o facade `library`;
  trocar/somar backend (ex.: Google Drive) é implementar `StorageProvider`.
- **Tipagem completa** (TypeScript estrito) e **CSS Modules** por componente,
  com um design system de variáveis de tema.
- **Qualidade**: ESLint (flat config, ts + react-hooks), 17 testes unitários
  Vitest (`test/unit/` — parser e anchoring), 5 suítes E2E Playwright — fluxo
  completo (`test/e2e.mjs`), posição entre layouts (`e2e-position`), EPUB
  malicioso (`e2e-sanitize`), notas/âncoras/progresso (`e2e-links`),
  swipe/busca/modais/dedupe/undo (`e2e-ux`) — e **CI no GitHub Actions**
  rodando tudo em cada push.

## Estrutura

```
index.html                 # entry do Vite
src/
  main.tsx                 # bootstrap (carrega settings, monta o React)
  App.tsx                  # roteamento Biblioteca <-> Leitor + feature flags
  types.ts                 # tipos do domínio (BookMeta, Settings, StorageProvider…)
  lib/
    constants.ts           # THEMES, FONTS, paletas, applyTheme
    dictionary.ts          # lookup (Dicionário Aberto + fallback)
    epub/
      parser.ts            # EpubBook: unzip, OPF/spine/metadata/capa/TOC
      import.ts            # importar arquivo -> metadados + blob
      pick.ts              # file picker + drag-drop + feedback
    storage/
      db.ts                # wrapper IndexedDB
      providers.ts         # LocalProvider + GoogleDriveProvider (stub) + `library`
  state/
    settingsStore.ts       # store observável (framework-agnostic)
    useSettings.ts         # hook React (useSyncExternalStore)
  components/
    Library/               # Library, BookCard (+ CSS Modules)
    Reader/                # Reader, ReaderEngine, AppearancePanel (+ CSS Modules)
    ui/                    # Icon, ícones, feedback (toast/loader)
  styles/global.css        # reset, tokens/temas, regras do conteúdo EPUB injetado
```

## Funcionalidades

- Importar `.epub` (botão ou arrastar), biblioteca com busca / ordenação /
  coleções, capas reais ou geradas, remoção.
- Leitor: paginado (colunas) e rolagem, virar página por borda/setas/espaço,
  sumário real, estatísticas, progresso e localização, chrome que oculta sozinho.
- Aparência: 4 temas, 12 fontes com preview, tamanho/peso/espaçamento, largura
  da coluna, 1–2 páginas, alinhamento, hifenização e brilho — tudo persistido.
- Seleção de texto: destacar, anotar, definir (dicionário).

## Roadmap

- **Fase 2** — destaques/anotações navegáveis; dicionário + tradução reais.
- **Fase 3** — camada premium: login, sem anúncios no premium, anúncios discretos
  no grátis, e `GoogleDriveProvider` para backup **manual** + sync de progresso
  (grátis com anúncios sem backup; premium R$5 com Drive).

## Testes

```bash
npm run lint            # ESLint
npm run test:unit       # Vitest (parser + anchor)

npm run build
npm run preview &       # http://localhost:8099
npm run test:e2e        # fluxo completo
npm run test:position   # posição por offset entre layouts
npm run test:sanitize   # EPUB malicioso
npm run test:links      # notas de rodapé / âncoras / progresso
npm run test:ux         # swipe / busca / modais / dedupe / undo
```

O CI (`.github/workflows/ci.yml`) roda exatamente essa sequência em cada push.
