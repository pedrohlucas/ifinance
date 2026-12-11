import { PluggyConnect } from "pluggy-connect-sdk";
import { useState } from "react";
import type { AppContext } from "../App";
import { Badge, Button, Card, CardTitle } from "../components/ui";
import { api } from "../lib/api";

export function Connections({ ctx }: { ctx: AppContext }) {
  const { status, refresh } = ctx;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [itemId, setItemId] = useState("");

  async function run(key: string, fn: () => Promise<string | void>) {
    setBusy(key);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ text, error: false });
      refresh();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), error: true });
    } finally {
      setBusy(null);
    }
  }

  async function openConnect(updateItem?: string) {
    const { accessToken } = await api.connectToken(updateItem);
    const widget = new PluggyConnect({
      connectToken: accessToken,
      includeSandbox: true,
      language: "pt",
      theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
      ...(updateItem ? { updateItem } : {}),
      onSuccess: async ({ item }) => {
        await run("add", async () => {
          const r = await api.addItem(item.id);
          return `${r.connector ?? item.id}: ${r.accounts} contas, ${r.transactions} transações.`;
        });
      },
      onError: (err) => setMsg({ text: err.message || "Erro ao conectar", error: true }),
    });
    await widget.init();
  }

  return (
    <div className="flex flex-col gap-4">
      {msg && <p className={`text-sm ${msg.error ? "text-neg" : "text-pos"}`}>{msg.text}</p>}
      <Card>
        <CardTitle
          aside={
            <Button variant="primary" disabled={busy !== null || !status.has_credentials} onClick={() => run("connect", () => openConnect())}>
              + Conectar banco
            </Button>
          }
        >
          Bancos conectados
        </CardTitle>
        {!status.has_credentials && (
          <p className="mb-3 text-sm text-warn">
            Credenciais da Pluggy não configuradas: preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env e reinicie o app.
          </p>
        )}
        <ul className="divide-y divide-line">
          {status.items.length === 0 && <li className="py-3 text-sm text-muted">Nenhum banco conectado.</li>}
          {status.items.map((i) => {
            const ok = ["UPDATED", "UPDATING"].includes(i.status ?? "");
            const demo = i.id.startsWith("demo-");
            const meu = i.connector === "MeuPluggy";
            return (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-medium">
                    {i.connector ?? i.id}
                    <Badge tone={ok ? "accent" : "warn"}>{ok ? "Atualizado" : i.status ?? "?"}</Badge>
                  </p>
                  <p className="text-xs text-muted">
                    {i.accounts} conta(s) · última atualização{" "}
                    {i.last_updated ? new Date(i.last_updated).toLocaleString("pt-BR") : "—"}
                  </p>
                  {meu && (
                    <p className="mt-1 text-xs text-faint">
                      O MeuPluggy atualiza sozinho. Para trazer um Pix recente na hora, atualize a conta no app do MeuPluggy e depois
                      clique em Sincronizar.
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  {!demo && !meu && (
                    <Button disabled={busy !== null} onClick={() => run(i.id, () => openConnect(i.id))}>
                      Reconectar
                    </Button>
                  )}
                  <Button
                    variant="danger"
                    disabled={busy !== null}
                    onClick={() =>
                      confirm("Remover esta conexão e todos os dados dela deste computador?") &&
                      run(i.id, async () => {
                        await api.removeItem(i.id);
                        return "Conexão removida.";
                      })
                    }
                  >
                    Remover
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardTitle>Adicionar por ID</CardTitle>
          <p className="mb-3 text-sm text-muted">Já conectou pelo painel da Pluggy? Cole o ID do item.</p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run("id", async () => {
                const r = await api.addItem(itemId.trim());
                setItemId("");
                return `${r.connector ?? r.item_id}: ${r.accounts} contas, ${r.transactions} transações.`;
              });
            }}
          >
            <input
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              required
              placeholder="ID do item"
              className="min-h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm"
            />
            <Button type="submit" disabled={busy !== null}>
              Adicionar
            </Button>
          </form>
        </Card>
        <Card>
          <CardTitle>Dados de demonstração</CardTitle>
          <p className="mb-3 text-sm text-muted">Contas fictícias para testar o app. Ficam só neste computador.</p>
          <div className="flex gap-2">
            <Button disabled={busy !== null} onClick={() => run("demo", async () => (await api.loadDemo(), "Demonstração carregada."))}>
              Carregar
            </Button>
            <Button variant="danger" disabled={busy !== null} onClick={() => run("demo", async () => (await api.clearDemo(), "Demonstração removida."))}>
              Remover
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
