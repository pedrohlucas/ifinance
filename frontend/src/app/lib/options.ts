import { useEffect, useState } from "react";
import { api, type CategoryOption } from "./api";

// carregadas uma vez por sessão; mudam pouco
let cache: Promise<CategoryOption[]> | null = null;

export function loadCategoryOptions(): Promise<CategoryOption[]> {
  cache ??= api.categoryOptions().catch((e: unknown) => {
    cache = null;
    throw e;
  });
  return cache;
}

/** Categorias que dá para escolher (rótulo em português, valor = chave da Pluggy). */
export function useCategoryOptions(): CategoryOption[] {
  const [options, setOptions] = useState<CategoryOption[]>([]);
  useEffect(() => {
    loadCategoryOptions().then(setOptions).catch(() => {});
  }, []);
  return options;
}
