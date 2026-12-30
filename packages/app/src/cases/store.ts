// All SQL lives here.
import type { Db } from "../db.js";

export interface CaseSummary {
  id: string;
  company: string;
  state: string;
}

export interface Case extends CaseSummary {
  support_address: string;
  problem: string;
  facts: string;
  address: string;
}

export interface Email {
  id: string;
  to_address: string;
  subject: string;
  body: string;
  state: string;
}

export async function listCases(db: Db) {
  const query = "SELECT id, company, state FROM cases ORDER BY created_at DESC";
  const { results } = await db.prepare(query).all();
  return results as CaseSummary[];
}

export async function createCase(
  db: Db,
  c: Omit<Case, "state">,
  email: Pick<Email, "id" | "subject" | "body">,
) {
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO cases
          (id, company, support_address, problem, facts, address, state, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'draft', ?)`,
      )
      .bind(c.id, c.company, c.support_address, c.problem, c.facts, c.address, now),
    db
      .prepare(
        `INSERT INTO emails (id, case_id, to_address, subject, body, state, created_at)
          VALUES (?, ?, ?, ?, ?, 'draft', ?)`,
      )
      .bind(email.id, c.id, c.support_address, email.subject, email.body, now),
  ]);
}

export async function getCase(db: Db, id: string) {
  return (await db.prepare("SELECT * FROM cases WHERE id = ?").bind(id).first()) as Case | null;
}

// A case has one email until replies arrive.
export async function getEmail(db: Db, caseId: string) {
  const query = "SELECT * FROM emails WHERE case_id = ?";
  return (await db.prepare(query).bind(caseId).first()) as Email;
}
