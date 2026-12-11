import { useLayoutEffect, useRef, useState } from "react";

/** Marcas "redondas" para o eixo: ~4 divisões de 1, 2, 2,5 ou 5 × 10^n. */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 1e-9; v += step) out.push(v);
  return out;
}

/** Largura do elemento, atualizada quando ele muda de tamanho. */
export function useWidth<T extends HTMLElement>(initial = 640, min = 280) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(min, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return { ref, width };
}

/** Retângulo com só os cantos de cima arredondados (barra crescendo a partir da base). */
export function topRoundedBar(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** Barra que pode ir para cima ou para baixo da linha zero, arredondada na ponta livre. */
export function signedBar(x: number, zero: number, w: number, end: number, r = 3): string {
  if (end === zero || w <= 0) return "";
  if (end < zero) return topRoundedBar(x, end, w, zero - end, r);
  const h = end - zero;
  const rr = Math.min(r, w / 2, h);
  return `M${x},${zero}V${end - rr}Q${x},${end} ${x + rr},${end}H${x + w - rr}Q${x + w},${end} ${x + w},${end - rr}V${zero}Z`;
}
