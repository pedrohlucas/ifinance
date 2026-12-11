/** Busca um elemento obrigatório; falha alto se o HTML e o TS saírem de sincronia. */
export function $<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Elemento não encontrado: ${selector}`);
  return el;
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

let toastTimer: number | undefined;
export function toast(message: string, isError = false): void {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast${isError ? " error" : ""}`;
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), isError ? 6000 : 3500);
}

/** Desabilita o botão enquanto a ação roda e mostra erros como toast. */
export async function busy<T>(button: HTMLButtonElement | null, action: () => Promise<T>): Promise<T | undefined> {
  if (button) button.disabled = true;
  try {
    return await action();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}
