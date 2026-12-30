// What happens to one new email on one case.
import { judge } from "../ai/judge.js";
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { NO_TEXT } from "./domain.js";
import * as store from "./store.js";

const HAPPENED = {
  person: "A person replied.",
  unsure: "A reply may be from a person.",
  failed: "A reply could not be checked.",
};

export async function handleReply(
  env: Env,
  send: typeof fetch,
  origin: string,
  caseId: string,
  reply: store.NewReply,
) {
  // Until the first email is approved, nobody has the case's address.
  if ((await store.getEmail(env.DB, caseId)).state === "draft") return;
  const c = (await store.getCase(env.DB, caseId))!;
  const alert = (what: string, note: string) =>
    alertOwner(send, env, { c, reply, what, note, link: `${origin}/cases/${caseId}` });
  if (c.state === "person") return alert("Another email arrived after a person replied.", "");
  const { verdict, note } =
    reply.body === NO_TEXT
      ? { verdict: "unsure" as const, note: "There was no text to check." }
      : await judge(send, env.ANTHROPIC_API_KEY, reply);
  await store.recordVerdict(env.DB, caseId, reply.email_id, verdict, note);
  if (verdict !== "bot") await alert(HAPPENED[verdict], note);
}
