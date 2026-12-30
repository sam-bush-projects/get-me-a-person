// The few D1 calls the app uses.
export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first(): Promise<unknown>;
  all(): Promise<{ results: unknown[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Db {
  prepare(query: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>; // one transaction
}
