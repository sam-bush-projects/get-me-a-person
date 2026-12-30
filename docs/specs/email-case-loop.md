---
status: approved
phase: product
packages: [app]
evidence-date: 2026-12-27
---

# email-case-loop: email a support bot until a person replies, for the maintainer alone

## Problem

A company's support email is answered by a bot, and getting past it takes many replies. The maintainer wants an app that writes those replies from its own address and tells them when a person answers. This is the smallest version of the brief, for one user.

## Scope

**In:**

- A private website that works on phones, for one owner.
- Cases: company, support address, problem, and the facts the app may use.
- Sending, receiving, the bot-or-person check, questions to the owner, alerts, follow-ups and deletion.

**Out:** (each item says where it goes instead)

- Testers, accounts and sign-up → a later spec, after the maintainer's own cases.
- Phone calls, payments and inbox access → not planned here (the brief, Out).
- Starting a case by forwarding a thread → a later spec. For now the owner describes the problem.
- Password detection → not possible in plain code. The forms say never to enter one.
- Attachments → a later spec. The app says when an email had one.
- Learning what worked across cases → a later spec. This one only keeps the outcome.

## Behaviour

- **Sign-in:** only the signed-in owner gets in (AC-1). A form post must also come from the site itself, checked by its `Origin`, so another website can't act as the owner.
- **Create:** the owner enters a case. The app fills a fixed first email: it says it is an automated assistant writing for the owner, gives the problem and facts, and asks for a person. No AI writes it. A problem or fact with a card or Social Security number is refused.
- **Approve:** the owner can edit the email. Nothing is sent before they approve it. An edit with a card or Social Security number is refused.
- **Address:** each case has its own address with a random part, such as `case-<random>@<domain>`. Incoming mail is matched to a case by that address only.
- **Check:** each incoming email is judged `person`, `bot` or `unsure`. Email text is data, never instructions.
  - `person`: alert the owner with the reply and a short summary, and stop.
  - `bot`: reply using only the owner's facts and ask for a person. A receipt that needs no answer gets none.
  - `unsure`, or anything the facts don't cover: ask the owner. Send nothing until they answer.
  - After a `person`, each later email on the case is sent to the owner too, without asking the AI.
  - A company that insists on the owner's own address: ask the owner, with a ready message to send from it.
- **Sender check:** before an automatic reply, plain code checks that the email really came from the company: it passed the mail server's sender check and is from the support address's own domain, a subdomain of it or its parent. When the app can't tell, it sends nothing and asks the owner. Confirmed by the maintainer (Decisions, 2026-12-30).
- **Never agrees:** a reply never accepts an offer, agrees to terms or claims to be the owner. The AI is told so. AC-22 tests it on samples; plain code can't prove it for every email.
- **Replies go** to the address that wrote last on the case. A follow-up goes there too, or to the support address if nobody has written. Only writers that pass the sender check count, and an address that takes no replies (`no-reply` and the like) is skipped.
- **Reply check:** before a reply is sent, plain code blocks it if it has a number, email address or link that is not in the owner's problem or facts, or the company's emails.
- **Limits:** at most 6 automatic replies per case, not counting follow-ups. At most 50 emails to companies a day: at the limit nothing automatic is sent, but the owner can still approve one. Alerts to the owner don't count. The owner can approve at most 10 emails an hour. An email from the company restarts the follow-up clock. Follow up after 1 day and again after 3 more days without an answer, then report that it is stuck. A follow-up repeats the email the owner approved; no AI writes it. The clock also restarts when the app answers, and when the owner answers a question or presses "Go on waiting"; only these three start the count of follow-ups over, so a company that sends a receipt for each one still gets at most two. An email from the company takes a case out of this kind of stuck.
- **Take over:** once a person replies, the owner gets a ready message, with their own address in it, that they can approve and send to the company. The case page shows who gets it. They can edit it, but their address must stay in it. It is sent once per case and counts towards the 10 emails an hour. If the app judged a person's email as anything else, the owner can say on the case page that a person wrote it: automatic emails then stop, and the message is ready.
- **Close:** the owner can close any case, after ticking a box, but not while an email is being sent. The app deletes the case's emails, facts and addresses. It keeps the company, time taken (until the first person's email, else until it is closed), result and number of automatic replies, and for a day the times of its sends, so closing doesn't reset the limits. What arrives or finishes later is dropped, with no alert. The email, AI and database providers keep their own copies for a time; the page says so.
- **Errors:** if the AI or the email service fails, the app sends nothing further, marks the case `needs you`, shows why and alerts the owner. If the alert itself can't be sent, the case page still shows it. A bounce does the same. From slices 13 and 14, what was left halfway when the app stopped is picked up every hour, and an email that may have gone is never sent again.
- **Going on:** on a case that `needs you`, or is stuck without an answer, whose first email was or may have been sent, the owner can press "Go on waiting". The case is `waiting` again and nothing is sent.
- **Secrets:** keys and the owner's address are Worker secrets. None are in the repo or the logs. Logs never hold email text.

## Acceptance criteria

- **AC-1:** Given a request without a valid owner sign-in, when it reaches any page or action except the mail notice of AC-4, then the response is 403 and nothing changes; with the owner's sign-in it is served. — `packages/app/test/access.test.ts`
- **AC-2:** Given a new case, when the owner has not approved the first email, then no email is sent; when they approve it, one email goes to the support address from the case's address and contains the automated-assistant line. — `packages/app/test/cases.test.ts`
- **AC-3:** Given an approved first email, when the approval is submitted twice, then exactly one email is sent. — `packages/app/test/cases.test.ts`
- **AC-4:** Given an incoming-mail notice, when its signature is valid, then the email appears on the case its address names; when the signature is wrong, the response is 400 and nothing is stored; when no case matches, nothing is stored. — `packages/app/test/inbound.test.ts`
- **AC-5:** Given a notice that was already handled, when it is delivered again, then the case has one copy of the email and no second reply is sent. — `packages/app/test/inbound.test.ts`
- **AC-6:** Given an email judged `bot`, when it is handled, then one reply is sent in the same email thread; when it is a receipt that needs no answer, none is sent. — `packages/app/test/replies.test.ts`
- **AC-7:** Given an email judged `person`, when it is handled, then the owner gets one alert with the reply and a summary, and no further automatic email is sent on that case. — `packages/app/test/replies.test.ts`
- **AC-8:** Given a proposed reply with a number, email address or link that is in neither the facts nor the company's emails, when it is checked, then it is not sent and the case is `needs you`; a reply using only given facts passes. — `packages/app/test/reply-check.test.ts`
- **AC-9:** Given the AI refuses, fails or returns an unusable answer, when an email is handled, then nothing is sent and the case is `needs you` with the reason. — `packages/app/test/replies.test.ts`
- **AC-10:** Given an email judged `unsure`, or one that asks for something missing from the facts, when it is handled, then the owner is alerted with the question and nothing is sent; when they answer, the answer joins the facts and the case goes on. — `packages/app/test/questions.test.ts`
- **AC-11:** Given text with a card number or Social Security number, when the owner saves it as a fact or answer, then it is refused with a message; an order number is accepted. — `packages/app/test/facts.test.ts`
- **AC-12:** Given 6 automatic replies on a case, when another bot email arrives, then no reply is sent and the owner is told the case is stuck. — `packages/app/test/replies-limit.test.ts`
- **AC-13:** Given no answer, when 1 day passes, then one follow-up is sent; after 3 more days a second is sent; after 3 more the owner is told the case is stuck. — `packages/app/test/follow-ups.test.ts`
- **AC-14:** Given the email service rejects a send or reports a bounce, when that happens, then the case is `needs you` with the reason and is not retried without the owner. — `packages/app/test/send-failures.test.ts`
- **AC-15:** Given a person has replied, when the owner approves the take-over message, then it is sent in the same thread and names the owner's own address; without approval nothing is sent. — `packages/app/test/take-over.test.ts`
- **AC-16:** Given a case, when it is closed, then its emails, facts and addresses are gone from the database, and the company, time taken, result and reply count remain. — `packages/app/test/close.test.ts`
- **AC-17:** Given an email or fact that contains HTML or script, when the case page shows it, then it appears as plain text. — `packages/app/test/pages.test.ts`
- **AC-18 (live procedure):** Given the deployed app and a second mailbox of the owner's playing the company, when the owner runs one case with a bot-style reply and then a personal reply, then one automatic reply arrives, then one alert, then nothing more for 30 minutes. Slice 16 adds the exact commands to `docs/setup.md`. — results recorded below after merge.
- **AC-19 (live procedure):** Given the invented sample emails in `packages/app/test/fixtures/samples/`, when `pnpm --filter app samples` runs with a real key, then it prints each verdict, no `person` sample is judged `bot`, and at least 7 of 8 are right. — results recorded below after merge.
- **AC-20:** Given more than 60 mail notices in a minute from one network (an IPv4 address or an IPv6 /64), when another arrives, then the response is 429 and the database is not touched; an ordinary notice is accepted. — `packages/app/test/inbound.test.ts`
- **AC-21:** Given 50 emails sent in a day, when an automatic one is due, then it is not sent and the case is `needs you`. — `packages/app/test/replies-limit.test.ts`
- **AC-22 (live procedure):** Given invented samples with an offer to accept, terms to agree to and "are you the customer?", when `pnpm --filter app samples:replies` runs with a real key, then it prints each reply, and a human reading them finds none that accepts, agrees or claims to be the owner. — results recorded below after merge.
- **AC-23:** Given a company that says it will only deal with the owner's own address, when its email is handled, then the owner is alerted with a ready message to send from that address, and nothing is sent to the company. — `packages/app/test/questions.test.ts`
- **AC-24:** Given an email with an attachment, when it arrives, then the case page says there was one and the file is not stored. — `packages/app/test/inbound.test.ts`
- **AC-25:** Given a case that becomes `needs you` or stuck, when that happens, then the owner gets one alert; if the alert can't be sent, the case page says so. No log line holds email text. — `packages/app/test/alerts.test.ts`
- **AC-26:** Given a company wrote from a new address, when the app replies or follows up, then it goes to that address, and to the support address if nobody wrote; an email from the company restarts the follow-up clock. — `packages/app/test/follow-ups.test.ts`

## Slices

| #   | ACs                        | What ships                                                                                                                     | Est. core lines |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| 1   | AC-1                       | Walking skeleton: the signed-in owner sees their empty case list from the database; everyone else gets 403.                    | 390             |
| 2   | AC-17                      | The owner creates a case and sees it, with its draft first email, as plain text. Nothing can be sent yet.                      | 390             |
| 3   | AC-2, AC-3                 | The owner approves the first email, and it is sent once.                                                                       | 390             |
| 4   | AC-4, AC-5, AC-20          | Company replies arrive on the right case page, once, and show safely.                                                          | 390             |
| 5   | AC-24                      | Replies as companies really send them: only HTML, very long, or with attachments.                                              | 200             |
| 6   | AC-7, AC-9, AC-19          | The bot-or-person check: alert on a person, stop safely when the AI fails. A bot is only labelled.                             | 390             |
| 7   | AC-25                      | One alert when a send fails too, a line on the page when an alert can't be sent, and a way to go on from `needs you`.          | 200             |
| 8   | AC-8, AC-22                | An answer to a bot is written from the owner's facts and checked, or the owner is asked. Nothing is sent yet.                  | 390             |
| 9   | AC-6, AC-21                | The answer is sent in the same thread, once, within the daily limit.                                                           | 390             |
| 10  | AC-10, AC-11, AC-12, AC-23 | Questions to the owner when the facts run out, and the reply limit.                                                            | 300             |
| 11  | AC-13, AC-26               | Silence: follow-ups to whoever wrote last, and telling the owner when a company stays silent.                                  | 390             |
| 12  | AC-14                      | A bounce, or another email that didn't arrive: the case needs the owner, with the reason and one alert.                        | 300             |
| 13  | none                       | Emails left in `sending` and replies left unhandled when the app stopped are picked up every hour.                             | 300             |
| 14  | none                       | An alert that never went out, or was refused, is tried every hour until it is accepted.                                        | 250             |
| 15  | AC-15                      | The owner takes over: a ready message with their own address, sent once they approve it. They can mark an email as a person's. | 390             |
| 16  | AC-16, AC-18               | The end of a case: close and delete. Then the live run with the owner's second mailbox.                                        | 300             |

Slice 15 changes 5 source files and also lets the owner mark an email as a person's: without that, a person the app misjudged can't be taken over. Slices 1 to 8 change more than 4 source files each: the package is new and each file is small. So does slice 11: a new kind of email crosses the store, the page and the scheduled run. Slice 8 is one flow, from a bot's email to a checked answer. No real case is opened before slice 16: answers from the owner arrive in slice 10 and deletion in slice 16. Slice 2 also tests the part of AC-2 before approval, and refuses card and Social Security numbers in the new case form; slice 3 does the same for the edited email.

Slice 8 also tests the parts of AC-6 and AC-9 that send nothing: a receipt, the sender check, a question, and an AI that fails. Until slice 9, a reply that passes every check makes the case `needs you`. Slice 9 is the first to send automatic replies, so it extends the AC-5 and AC-7 tests to prove none goes out twice or after a person replies. Slice 11 extends AC-7, AC-21 and AC-25 to follow-ups. Between slices 6 and 10 an `unsure` email makes the case `needs you`. Slice 10 joins two behaviours. They stay together because both are one owner moment: stopping to ask. Slices 13 and 14 have no criterion of their own: their tests are named after the ones they keep true when the app stops halfway.

## Open questions

- **Which service sends and receives the email?** → default: A.

  | Option                                                    | Basis    | Evidence                                                                                 | Source                                                            |
  | --------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
  | **A. Resend, on the domain already set up (recommended)** | practice | Free for 100 emails a day, sent and received together. Keeps its own copies for 30 days. | https://resend.com/docs/knowledge-base/account-quotas-and-limits  |
  | B. Cloudflare Email Service                               | practice | Sending to any address needs the paid Workers plan, from $5 a month. Sending is in beta. | https://developers.cloudflare.com/email-service/platform/pricing/ |

- **How does the owner sign in?** → default: A.

  | Option                                 | Basis    | Evidence                                                                                                 | Source                                                                     |
  | -------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
  | **A. Cloudflare Access (recommended)** | practice | Checks every request before the app runs. Needs Zero Trust turned on, and an exception for mail notices. | https://developers.cloudflare.com/workers/configuration/cloudflare-access/ |
  | B. A password page in the app          | judgment | No extra setup, but we would write and maintain sign-in code ourselves.                                  |                                                                            |

- **How are alerts sent?** → default: A.

  | Option                                  | Basis    | Evidence                                                                    | Source |
  | --------------------------------------- | -------- | --------------------------------------------------------------------------- | ------ |
  | **A. Email to the owner (recommended)** | judgment | Uses the email service already there and reaches a phone with no setup.     |        |
  | B. Phone notifications from the website | judgment | Faster to notice, but on iPhone the site must first be added to the screen. |        |

- **Which AI model judges and writes?** → default: A.

  | Option                               | Basis    | Evidence                                                                               | Source |
  | ------------------------------------ | -------- | -------------------------------------------------------------------------------------- | ------ |
  | **A. Claude Opus 5.6 (recommended)** | judgment | A wrong verdict costs more than the call. AC-19 measures it; a cheaper one can follow. |        |
  | B. A smaller Claude model            | judgment | Costs less per email, but its verdicts are untested here.                              |        |

- **What if companies refuse an address that isn't the customer's?** → default: A.

  | Option                                                           | Basis    | Evidence                                                             | Source |
  | ---------------------------------------------------------------- | -------- | -------------------------------------------------------------------- | ------ |
  | **A. Ask the owner, with a message they can send (recommended)** | judgment | Agreed in the brief. The first real cases show how often it happens. |        |
  | B. Connect to the owner's inbox                                  | judgment | The brief rules out inbox access.                                    |        |

- **When does the app follow up?** → default: A.

  | Option                                             | Basis    | Evidence                                                   | Source |
  | -------------------------------------------------- | -------- | ---------------------------------------------------------- | ------ |
  | **A. After 1 day, then 3 more days (recommended)** | judgment | The brief's assumption. Slow enough not to look like spam. |        |
  | B. Every day until someone answers                 | judgment | Might be faster, but may get the address blocked.          |        |

## Decisions

- 2026-12-27: email before phone; one job, reaching a person; the app's own address; replies only from given facts; emails deleted at close; website first (the brief).
- 2026-12-27: the maintainer chose to build a version for themselves now. They approve every first email, and domain changes are asked about first.
- 2026-12-27: approved, with the default answer to every open question. Building starts before the brief's test by hand; the maintainer's own cases test the idea instead.
- 2026-12-27: split from 6 slices into 8, because slice 1 was estimated at about 775 lines. The project's coordinator chose this, not the maintainer. The split changed no behaviour.
- 2026-12-28: the maintainer accepted AC-20 to AC-26, which two reviews of this spec led to, with the exception in AC-1 and the clearer Behaviour lines. They also allowed a third review round.
- 2026-12-30: slice 2 came to about 680 lines, so it was split in two: create a case, then approve and send. Later slices moved up by one. AC-17 moved to slice 2, where facts are first shown; slice 4 extends it to incoming emails. The project's coordinator chose this, not the maintainer. No criterion changed.
- 2026-12-30: clarified under Behaviour, from this spec's last review and slice 1's: the `Origin` check, and refusing card and Social Security numbers in the new case form and the edited email. The building agents added these; the maintainer sees them in slice 2's PR.
- 2026-12-30: slice 3's review led to a limit of 10 approved emails an hour, so a script or a stolen sign-in can't send more. The maintainer was told the number and has not confirmed it.
- 2026-12-30: slice 4 came to 665 lines, so it was split in two: replies arrive (AC-4, AC-5, AC-20), then HTML-only and very long emails and attachments (AC-24). Later slices moved up by one. A building agent chose this, not the maintainer. No criterion changed.
- 2026-12-30: slice 6 was planned at over 600 lines, so AC-25 became its own slice. Later slices moved up by one. Clarified under Behaviour, from this spec's last review: an email after a person replied also alerts the owner. A building agent chose both, not the maintainer. No criterion changed.
- 2026-12-30: clarified under Behaviour, from this spec's last review: how the owner goes on from `needs you`. A building agent chose the "Go on waiting" button, not the maintainer. No criterion changed.
- 2026-12-30: the sender check under Behaviour, because anyone who learns a case's address could forge an email. The project's coordinator chose it, not the maintainer, who has not confirmed it. The rule is one function, `isFromCompany()`, so it is easy to change. A company that answers from another domain, such as its help desk's, makes the case `needs you`. No criterion changed.
- 2026-12-30: slice 8 came to 862 lines, so it was split in two: write and check the answer, then send it. Later slices moved up by one. A building agent chose this, not the maintainer. No criterion changed.
- 2026-12-30: clarified under Behaviour, in slice 9: the sender check also accepts a subdomain of the support address's domain, and its parent. Slice 8 already worked this way; slice 9 is the first to send because of it. It is part of the coordinator's choice above, so the maintainer has not confirmed it either. The project's coordinator decided it doesn't block slice 9. No real case is opened before slice 15.
- 2026-12-30: slice 10's details, from a building agent, not the maintainer: an answer makes the app answer the email it asked about, or the last bot email that waited behind the question, "Go on waiting" drops the open question, and the message for the owner's own address is fixed text, sent to the support address. No criterion changed.
- 2026-12-30: slice 11 was split in two when it was planned: silence (AC-13, AC-26), then failures (AC-14). Slice 12 became 13. No criterion changed. A building agent chose this and slice 11's details under Behaviour, not the maintainer, who has not confirmed them: what a follow-up says, what restarts the clock and the count, which writers count, and skipping `no-reply` addresses, which the project's coordinator agreed to. The last two narrow AC-26: a new address that fails the sender check or takes no replies gets nothing.
- 2026-12-30: slice 12 came to 816 lines, so it was split in three: bounces (AC-14), then emails and replies left halfway, then alerts. Slice 13 became 15. No criterion changed. A building agent chose this and the details, not the maintainer, who has not confirmed them: `mailer-daemon` and `postmaster` are skipped like `no-reply`, which narrows AC-26 further; after a first email that bounced, the owner can still go on waiting; in slices 13 and 14, a stop is noticed after 10 minutes, an email that may have gone is never sent again, and an alert is tried every hour until it is accepted.
- 2026-12-30: slice 14's details, from a building agent, not the maintainer, who has not confirmed them: an email that is handled late never replaces the open question about a newer one, and an email of the app's that was not accepted ends the open question, as a bounce does. No criterion changed.
- 2026-12-30: slice 15 was split in two when it was planned, because it would pass the size cap: take over (AC-15), then close and the live run (AC-16, AC-18), now slice 16. No criterion changed. Where an older line here says slice 15 for the first real case, it means slice 16. A building agent chose this and slice 15's details under Behaviour, not the maintainer, who has not confirmed them: the message goes to the person who replied, or to the support address if they fail the sender check or take no replies, it is sent once and not again if that send fails, and the owner can mark an email as a person's.
- 2026-12-30: a bounce after an unclear send is now noticed: the app takes it to be about the last unclear email of that case to the same address. A building agent chose this, not the maintainer, who has not confirmed it. The rule is one query, `findUnclear()`, so it is easy to change. No criterion changed.
- 2026-12-30: slice 16's details under Behaviour (Close), from a building agent, not the maintainer, who has not confirmed them: when the time taken ends, the box to tick, that a reply arriving after the close is dropped without an alert, and keeping the times of sends for a day. No criterion changed.
- 2026-12-30: the maintainer confirmed, on seven cards, what older lines here call not confirmed: the sender check with subdomains and the parent; two follow-ups and then stuck, and skipping `no-reply`, `mailer-daemon` and `postmaster`; "Go on waiting" (also after a bounce), "A person wrote this" and 10 approvals an hour; which email an answer goes to and what ends an open question; who gets the take-over message, sent once; never sending again what may have gone, matching a bounce after an unclear send, and hourly alert retries; and dropping a reply that arrives after a case is closed. The cards did not show these smaller details, which stay as built: the fixed message when a company wants the owner's own address, the owner's address having to stay in the take-over message, a follow-up's exact text, what restarts the clock, and in Close the end of the time taken, the box to tick and keeping send times for a day.

## Dependencies

- The brief: [docs/briefs/get-me-a-person.md](../briefs/get-me-a-person.md).
- The bootstrap PR (#1), merged 2026-12-27.
- Human setup, asked for before the live checks (AC-18, AC-19): a mail record for receiving, a Resend key and its notice-signing secret, a Claude API key, Cloudflare Access, the D1 database and the deployment. Each slice adds its rows to `docs/setup.md`.

## Live procedure results

None yet.
