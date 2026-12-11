import { PluggyConnect } from "pluggy-connect-sdk";
import { api, type Item } from "../api";
import { $, busy, toast } from "../dom";
import { esc } from "../format";

const HEALTHY = new Set(["UPDATED", "UPDATING"]);

export function renderConnections(items: Item[], hasCredentials: boolean): void {
  $("#credsWarning").hidden = hasCredentials;
  $("#itemsList").innerHTML = items.length
    ? items
        .map((i) => {
          const updated = i.last_updated ? new Date(i.last_updated).toLocaleString("pt-BR") : "—";
          const isDemo = i.id.startsWith("demo-");
          return `<li>
        <div class="meta">
          <div class="title">${esc(i.connector || i.id)}<span class="badge ${HEALTHY.has(i.status ?? "") ? "ok" : "err"}">${esc(i.status || "?")}</span></div>
          <div class="muted">${i.accounts} conta(s) · atualizado ${esc(updated)} · <code>${esc(i.id)}</code></div>
        </div>
        <div class="row">
          ${isDemo ? "" : `<button class="btn small" type="button" data-reconnect="${esc(i.id)}">Reconectar</button>`}
          <button class="btn small danger" type="button" data-remove="${esc(i.id)}">Remover</button>
        </div>
      </li>`;
        })
        .join("")
    : `<li class="muted">Nenhum banco conectado.</li>`;
}

/** Abre o widget oficial da Pluggy. Sem itemId: nova conexão; com itemId: atualiza/reconecta. */
export async function openPluggyConnect(onConnected: () => Promise<void>, itemId?: string): Promise<void> {
  const { accessToken } = await api.connectToken(itemId);
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const widget = new PluggyConnect({
    connectToken: accessToken,
    includeSandbox: true,
    language: "pt",
    theme: dark ? "dark" : "light",
    ...(itemId ? { updateItem: itemId } : {}),
    onSuccess: async ({ item }) => {
      toast(`Conectado: ${item.connector?.name ?? item.id}. Sincronizando…`);
      await busy(null, async () => {
        const r = await api.addItem(item.id);
        toast(`${r.connector ?? item.id}: ${r.accounts} contas, ${r.transactions} transações.`);
        await onConnected();
      });
    },
    onError: (err) => toast(err.message || "Erro ao conectar", true),
  });
  await widget.init();
}
