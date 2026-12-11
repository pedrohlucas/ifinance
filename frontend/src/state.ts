import type { Status } from "./api";

export type Tab = "overview" | "transactions" | "connections";

export const state: {
  status: Status | null;
  month: string;
  tx: { offset: number; limit: number; total: number };
} = {
  status: null,
  month: new Date().toISOString().slice(0, 7),
  tx: { offset: 0, limit: 50, total: 0 },
};
