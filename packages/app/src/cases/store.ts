// All SQL lives here.
import type { Db } from "../db.js";

export interface CaseSummary {
  company: string;
  state: string;
}

export async function listCases(db: Db) {
  const query = "SELECT company, state FROM cases ORDER BY created_at DESC";
  const { results } = await db.prepare(query).all();
  return results as CaseSummary[];
}
