import { useState } from "react";
import type { AppContext } from "../App";
import { Icon } from "../components/Icon";
import { Button, Card, ErrorBox, Loading } from "../components/ui";
import { api, type DuplicatePair, type Transaction } from "../lib/api";
import { brl, longDay } from "../lib/format";
import { PATHS, useLoad } from "../lib/hooks";
import { describe } from "../lib/text";

/**
 * Revisão de possíveis duplicadas: cada par lado a lado (a suspeita e a original).
 * Enquanto não há decisão, as duas contam nos totais.
 */
export function Duplicates({ ctx }: { ctx: AppContext }) {
  const state = useLoad(() => api.duplicates(), [ctx.reloadKey]);
  const [done, setDone] = useState<Record<string, "dup" | "ok">>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const pairs = state.data;
  const pending = pairs.filter((p) => !done[p.transaction.id]).length;

  async function decide(p: DuplicatePair, isDup: boolean) {
    setBusy(p.transaction.id);
    setError(null);
    try {
      await api.editTransaction(p.transaction.id, {
        reset_category: false,
        same_description: false,
        ...(isDup ? { duplicate: true } : { not_duplicate: true }),
      });
      setDone((d) => ({ ...d, [p.transaction.id]: isDup ? "dup" : "ok" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  if (!pairs.length)
    return (
      <Card className="flex flex-col items-center gap-2 py-10 text-center">
        <span className="grid size-10 place-items-center rounded-full bg-pos/15 text-pos">✓</span>
        <p className="font-semibold">Nenhuma possível duplicada</p>
        <p className="text-sm text-muted">Quando duas transações parecerem repetidas, elas aparecem aqui para você decidir.</p>
        <a href={PATHS.transactions} className="mt-2 text-sm font-semibold text-accent hover:underline">
          Voltar para Transações
        </a>
      </Card>
    );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <p className="font-semibold">
          {pending ? `${pending} ${pending === 1 ? "par para revisar" : "pares para revisar"}` : "Tudo revisado"}
        </p>
        <p className="mt-1 text-sm text-muted">
          Mesmo valor e descrição em datas próximas. Por enquanto as duas contam nos totais. Atenção: parcelas do cartão e
          débitos mensais às vezes parecem repetidos sem ser.
        </p>
        {!pending && (
          <Button onClick={ctx.refresh}>
            <Icon name="sync" className="size-4" />
            Atualizar lista
          </Button>
        )}
      </Card>
      {error && <p className="text-sm text-neg">{error}</p>}
      <ul className="flex flex-col gap-3">
        {pairs.map((p) => {
          const d = done[p.transaction.id];
          return (
            <li key={p.transaction.id}>
              <Card className={d ? "opacity-60" : ""}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Side t={p.transaction} label="Possível duplicada" />
                  <Side t={p.original} label="Original" />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {d ? (
                    <p className={`text-sm font-semibold ${d === "dup" ? "text-warn" : "text-pos"}`}>
                      {d === "dup" ? "Marcada como duplicada: saiu dos totais." : "Mantida: as duas continuam contando."}
                    </p>
                  ) : (
                    <>
                      <Button variant="primary" disabled={busy === p.transaction.id} onClick={() => decide(p, true)}>
                        É duplicada, tirar dos totais
                      </Button>
                      <Button disabled={busy === p.transaction.id} onClick={() => decide(p, false)}>
                        Não é, são duas
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Side({ t, label }: { t: Transaction; label: string }) {
  const { title, detail } = describe(t.description);
  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-3">
      <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-1 truncate font-medium" title={t.description ?? ""}>
        {title}
      </p>
      <p className="text-xs text-muted first-letter:uppercase">
        {[longDay(t.date), detail, t.account].filter(Boolean).join(" · ")}
      </p>
      <p className="num mt-1 text-lg font-bold">
        {t.type === "CREDIT" ? "+" : "−"}
        {brl(t.amount)}
      </p>
    </div>
  );
}
