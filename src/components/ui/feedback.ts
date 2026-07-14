/* Imperative toast + loader + modal singletons.
   These are fire-and-forget UI signals invoked from async flows (import,
   reader engine), so a small imperative API is cleaner than threading
   context through every caller. They use the global .toast / .app-loader /
   .modal-* CSS. */

let toastWrap: HTMLDivElement | null = null;

export interface ToastOpts {
  ms?: number;
  /** Optional action button (e.g. "Desfazer"). */
  action?: { label: string; onClick: () => void };
  /** Runs when the toast times out WITHOUT the action being clicked —
   *  the hook for undo-style deferred operations. */
  onExpire?: () => void;
}

export function toast(msg: string, kind: '' | 'error' = '', opts: ToastOpts = {}): void {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-wrap';
    document.body.appendChild(toastWrap);
  }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  const span = document.createElement('span');
  span.textContent = msg;
  t.appendChild(span);

  let settled = false;
  let timer = 0;
  const dismiss = (expired: boolean) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    t.style.transition = 'opacity .3s';
    t.style.opacity = '0';
    setTimeout(() => t.remove(), 300);
    if (expired) opts.onExpire?.();
  };

  if (opts.action) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = opts.action.label;
    btn.addEventListener('click', () => { opts.action!.onClick(); dismiss(false); });
    t.appendChild(btn);
  }

  toastWrap.appendChild(t);
  timer = window.setTimeout(() => dismiss(true), opts.ms ?? 2800);
}

let loaderEl: HTMLDivElement | null = null;

export function showLoader(msg = 'Carregando…'): void {
  hideLoader();
  loaderEl = document.createElement('div');
  loaderEl.className = 'app-loader';
  loaderEl.innerHTML = `<div class="spinner"></div><div class="msg"></div>`;
  loaderEl.querySelector('.msg')!.textContent = msg;
  document.body.appendChild(loaderEl);
}
export function hideLoader(): void {
  if (loaderEl) { loaderEl.remove(); loaderEl = null; }
}

/* ---- text prompt modal (replaces window.prompt, which is ugly and
   doesn't work in Tauri's webview) ---- */

export interface PromptOpts {
  title: string;
  initial?: string;
  placeholder?: string;
  saveLabel?: string;
}

/** Async replacement for prompt(): resolves the typed text, or null on cancel. */
export function promptText(opts: PromptOpts): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-title"></div>
        <textarea class="modal-input" rows="4" data-testid="modal-input"></textarea>
        <div class="modal-actions">
          <button class="modal-btn" data-act="cancel">Cancelar</button>
          <button class="modal-btn primary" data-act="save" data-testid="modal-save"></button>
        </div>
      </div>`;
    overlay.querySelector('.modal-title')!.textContent = opts.title;
    const ta = overlay.querySelector('textarea')!;
    ta.value = opts.initial ?? '';
    ta.placeholder = opts.placeholder ?? '';
    overlay.querySelector('[data-act="save"]')!.textContent = opts.saveLabel ?? 'Salvar';

    const close = (v: string | null) => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); close(ta.value.trim()); }
    };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(null); });
    overlay.querySelector('[data-act="cancel"]')!.addEventListener('click', () => close(null));
    overlay.querySelector('[data-act="save"]')!.addEventListener('click', () => close(ta.value.trim()));

    document.body.appendChild(overlay);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  });
}
