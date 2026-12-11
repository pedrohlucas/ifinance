import type { AppContext } from "../App";
import { Card, CardTitle, ErrorBox, Kpi, Loading } from "../components/ui";
import { api, type Position, type Suggestion } from "../lib/api";
import { brl, pct, shortDate } from "../lib/format";
import { useLoad } from "../lib/hooks";

const LEVEL: Record<Suggestion["level"], { label: string; dot: string }> = {
  attention: { label: "Atenção", dot: "bg-warn" },
  info: { label: "Oportunidade", dot: "bg-series-1" },
  good: { label: "Tudo certo", dot: "bg-pos" },
};

export function Investments({ ctx }: { ctx: AppContext }) {
  const state = useLoad(() => api.portfolio(), [ctx.reloadKey]);
  if (state.kind === "loading") return <Loading />;
  if (state.kind === "error") return <ErrorBox message={state.message} />;
  const p = state.data;

  if (p.count === 0)
    return (
      <Card>
        <p className="font-semibold">Nenhum investimento encontrado nas suas conexões.</p>
        <p className="mt-1 text-sm text-muted">Se você investe em outra instituição, conecte-a em Conexões.</p>
      </Card>
    );

  const profitPct = p.invested ? p.profit / p.invested : 0;
  const positions = [...p.positions].sort((a, b) => b.net - a.net);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Valor da carteira (líquido)" value={brl(p.total)}>
          {p.count} aplicações · já descontado {brl(p.taxes)} de IR
        </Kpi>
        <Kpi label="Rendimento" value={`+${brl(p.profit)}`} tone="pos">
          {pct(profitPct)} sobre {brl(p.invested)} aplicados
        </Kpi>
        <Kpi
          label="Reserva de emergência"
          value={p.months_covered !== null ? `${p.months_covered.toLocaleString("pt-BR")} ${p.months_covered < 2 ? "mês" : "meses"}` : "—"}
          tone={p.months_covered !== null && p.months_covered < 3 ? "neg" : "neutral"}
        >
          de gastos cobertos (média de {brl(p.avg_monthly_expenses)}/mês). Referência: 3 a 6.
        </Kpi>
        <Kpi label="Próximo vencimento" value={p.next_maturity ? shortDate(p.next_maturity) : "—"}>
          {p.next_maturity ? "Aplicação com data de vencimento mais próxima" : "Sem vencimentos"}
        </Kpi>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle aside="calculadas com seus gastos e carteira">Sugestões</CardTitle>
          <ul className="flex flex-col gap-3">
            {p.suggestions.map((s) => (
              <li key={s.title} className="rounded-xl border border-line bg-surface-2/50 p-4">
                <p className="flex items-center gap-2 text-xs font-semibold text-muted uppercase">
                  <span className={`size-2 rounded-full ${LEVEL[s.level].dot}`} aria-hidden="true" />
                  {LEVEL[s.level].label}
                </p>
                <p className="mt-1 font-semibold">{s.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted">{s.body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-faint">
            Sugestões educativas geradas a partir dos seus dados. Não são recomendação de investimento: avalie seu
            perfil e, se precisar, fale com um profissional certificado.
          </p>
        </Card>

        <div className="flex flex-col gap-4">
          <Allocation title="Por tipo" slices={p.by_type} total={p.total} />
          <Allocation title="Por instituição" slices={p.by_issuer} total={p.total} />
        </div>
      </div>

      <Card>
        <CardTitle aside={`${positions.length} aplicações`}>Aplicações</CardTitle>
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Aplicação</th>
                <th className="py-2 pr-3 font-medium">Rentabilidade</th>
                <th className="py-2 pr-3 text-right font-medium">Aplicado</th>
                <th className="py-2 pr-3 text-right font-medium">Valor líquido</th>
                <th className="py-2 pr-3 text-right font-medium">Rendimento</th>
                <th className="py-2 pr-3 text-right font-medium">IR hoje</th>
                <th className="py-2 text-right font-medium">Vencimento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {positions.map((x) => (
                <PositionRow key={x.id} x={x} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function PositionRow({ x }: { x: Position }) {
  return (
    <tr>
      <td className="py-3 pr-3">
        <p className="font-medium">{x.name}</p>
        <p className="text-xs text-muted">
          {x.type_label}
          {x.start_date && ` · desde ${shortDate(x.start_date)}`}
        </p>
      </td>
      <td className="py-3 pr-3 text-muted">{x.rate_label ?? "—"}</td>
      <td className="num py-3 pr-3 text-right">{x.invested !== null ? brl(x.invested) : "—"}</td>
      <td className="num py-3 pr-3 text-right font-semibold">{brl(x.net)}</td>
      <td className={`num py-3 pr-3 text-right ${x.profit && x.profit > 0 ? "text-pos" : ""}`}>
        {x.profit !== null ? `${x.profit >= 0 ? "+" : "−"}${brl(x.profit)}` : "—"}
      </td>
      <td className="num py-3 pr-3 text-right text-muted">{x.ir_rate !== null ? `${x.ir_rate.toLocaleString("pt-BR")}%` : "—"}</td>
      <td className="num py-3 text-right text-muted">{x.due_date ? shortDate(x.due_date) : "—"}</td>
    </tr>
  );
}

function Allocation({ title, slices, total }: { title: string; slices: { label: string; value: number }[]; total: number }) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      <ul className="flex flex-col gap-3">
        {slices.map((s) => (
          <li key={s.label}>
            <div className="flex justify-between gap-3 text-sm">
              <span className="truncate">{s.label}</span>
              <span className="num shrink-0">
                <span className="font-semibold">{brl(s.value)}</span>
                <span className="ml-2 text-xs text-muted">{pct(total ? s.value / total : 0)}</span>
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-series-1" style={{ width: `${total ? (s.value / total) * 100 : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
