// The hourly run's first part: finishes what a stop left halfway. Never sends an email again.
import type { Env } from "../app.js";
import { alertOwner } from "../email/alerts.js";
import { settle } from "./deliver.js";
import { LIMIT_REASON } from "./domain.js";
import { runEach } from "./follow-up.js";
import { answerHeld, handleReply } from "./handle-email.js";
import * as store from "./store.js";

const OWED = {
  needs_you: "This case needs you.",
  stuck: "No person has answered.",
  person: "A person replied.",
};

export async function recoverAll(env: Env, send: typeof fetch) {
  const again = new Date().toISOString();
  const emails = async () =>
    runEach(await store.listStaleSends(env.DB), async (e) => {
      const c = (await store.getCase(env.DB, e.case_id))!;
      // With no `claimed_at` it was never to be sent: the daily limit.
      await settle(env, send, c.site, c, e.id, {
        state: e.claimed_at ? "uncertain" : "failed",
        reason: e.claimed_at ? "The app stopped while sending this email." : LIMIT_REASON,
      });
    });
  const replies = async () =>
    runEach(await store.claimUnfinished(env.DB), async (reply) => {
      const c = await store.getCase(env.DB, reply.case_id);
      // Closed since it was claimed.
      if (!c) return;
      // A `bot` one is not judged again: the owner may have said that it is a bot.
      if (reply.verdict) await answerHeld(env, send, c.site, c, reply, again);
      else await handleReply(env, send, c.site, c.id, reply, again);
    });
  const alerts = async () =>
    runEach(await store.claimOwedAlerts(env.DB), (c) =>
      alertOwner(send, env, {
        c,
        what: OWED[c.state as keyof typeof OWED],
        note: "An earlier alert about this may not have reached you. The case page shows what happened.",
        link: `${c.site}/cases/${c.id}`,
        emailId: `owed-${c.id}-${c.alert_due}`,
      }),
    );
  const sends = () => store.forgetSends(env.DB);
  await runEach([sends, emails, replies, alerts], (step) => step());
}
