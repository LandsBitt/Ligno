/* Imperative toast + loader singletons.
   These are fire-and-forget UI signals invoked from async flows (import,
   reader engine), so a small imperative API is cleaner than threading
   context through every caller. They use the global .toast / .app-loader CSS. */

let toastWrap: HTMLDivElement | null = null;

export function toast(msg: string, kind: '' | 'error' = ''): void {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-wrap';
    document.body.appendChild(toastWrap);
  }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  toastWrap.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'opacity .3s';
    t.style.opacity = '0';
    setTimeout(() => t.remove(), 300);
  }, 2800);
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
