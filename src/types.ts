/* Shared domain types. */

export type BookStatus = 'unread' | 'reading' | 'finished';
export type ReadingMode = 'paged' | 'scroll';
export type ThemeKey = 'light' | 'sepia' | 'dark' | 'amoled';
export type AlignKey = 'left' | 'justify';

export interface BookLocation {
  section: number;
  page: number;
}

/** Lightweight metadata stored in the `books` object store. */
export interface BookMeta {
  id: string;
  title: string;
  author: string;
  language: string;
  publisher: string;
  imprint: string;
  fileName: string;
  fileSize: number;
  cover: string | null;      // data URL, or null when there's no embedded cover
  hasCover: boolean;
  spineCount: number;
  addedAt: number;
  updatedAt: number;
  status: BookStatus;
  progress: number;          // 0..1 across the whole book
  location: BookLocation;
  tags: string[];
}

export type HighlightColor = 'default' | 'amarelo' | 'verde' | 'azul' | 'rosa';

export interface Highlight {
  id: string;
  bookId: string;
  text: string;
  note: string;
  color: HighlightColor;
  section: number;
  /** Character offsets within the section's text content — stable across
   *  font/size changes (layout-independent). Optional for legacy records. */
  startOffset?: number;
  endOffset?: number;
  createdAt: number;
}

export interface Settings {
  theme: ThemeKey;
  font: string;              // FontDef.key
  fontSize: number;
  weight: number;
  lineHeight: number;
  paraGap: number;
  letterSpace: number;
  colWidth: number;          // ch
  cols: number;              // 1 | 2
  align: AlignKey;
  hyphens: boolean;
  brightness: number;
  mode: ReadingMode;
}

export interface ThemeDef {
  pageBg: string; fg: string; fgSoft: string; track: string;
  chromeBg: string; panelBg: string; cardBg: string; border: string;
  shadow: string; hl: string; label: string; chip: [string, string];
}

export interface FontDef {
  key: string;
  label: string;
  stack: string;
  w?: number;
}

export interface TocEntry {
  label: string;
  href: string;
  path: string;
  spineIndex: number | null;
}

export interface DictSense {
  pos: string;
  definition: string;
}

export interface DictResult {
  word: string;
  pos: string;
  definition: string;      // primary sense (kept for compatibility)
  senses?: DictSense[];    // all senses when available
  synonyms?: string[];
  source?: string;
  offline?: boolean;
}

/** Progress patch persisted after reading. */
export interface ProgressPatch {
  progress: number;
  status: BookStatus;
  location: BookLocation;
}

/** Contract every storage backend must satisfy (LocalProvider today,
 *  GoogleDriveProvider in Fase 3). The UI only ever talks to this. */
export interface StorageProvider {
  id: string;
  label: string;
  listBooks(): Promise<BookMeta[]>;
  getBook(id: string): Promise<BookMeta | undefined>;
  saveBook(meta: BookMeta): Promise<unknown>;
  deleteBook(id: string): Promise<unknown>;
  saveFile(id: string, blob: Blob): Promise<unknown>;
  getFile(id: string): Promise<Blob | null>;
  saveProgress(id: string, patch: ProgressPatch): Promise<unknown>;
  listHighlights(bookId: string): Promise<Highlight[]>;
  saveHighlight(h: Highlight): Promise<unknown>;
  deleteHighlight(id: string): Promise<unknown>;
}
