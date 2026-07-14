import { importFiles } from './import';
import { showLoader, hideLoader, toast } from '../../components/ui/feedback';
import type { BookMeta } from '../../types';

/** Run the import flow with loader + toasts. Returns the added books. */
export async function runImport(files: FileList | File[]): Promise<BookMeta[]> {
  const list = Array.from(files).filter((f) => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
  if (!list.length) { toast('Selecione arquivos .epub', 'error'); return []; }

  showLoader(list.length > 1 ? `Importando ${list.length} livros…` : 'Importando livro…');
  const { added, skipped, errors } = await importFiles(list);
  hideLoader();

  errors.forEach((e) => toast(`Falha ao importar "${e.name}": ${e.message}`, 'error'));
  skipped.forEach((s) => toast(`"${s.title}" já está na biblioteca`));
  if (added.length) toast(added.length === 1 ? 'Livro importado' : `${added.length} livros importados`);
  return added;
}

/** Open the native file picker and import the chosen .epub files. */
export function pickEpubFiles(onDone: (added: BookMeta[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.epub,application/epub+zip';
  input.multiple = true;
  input.style.display = 'none';
  input.addEventListener('change', async () => {
    const added = await runImport(input.files || []);
    input.remove();
    onDone(added);
  });
  document.body.appendChild(input);
  input.click();
}
