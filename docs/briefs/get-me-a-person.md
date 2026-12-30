---
status: agreed # draft | agreed
agreed-date: 2026-12-27
---

# get-me-a-person: an app that gets you past an email support bot to a real person

## Goal

When a company's support email is answered by a bot, the app does the back-and-forth for you and alerts you when a real person replies. Phone calls come later.

## Who it is for

The public, eventually. The first version is for the maintainer and about 10 testers in the US.

## Success looks like

Over 10 real cases, a person replies in at least 7, and you spend under 2 minutes on each before that happens.

## In

- A website that works on phones
- Email support cases, tested with 5 companies
- An alert with the person's reply and a short summary

## Out

- Phone calls, for now
- Access to your inbox
- Negotiating or solving the problem for you
- Payments
- Passwords, card numbers and Social Security numbers

## How it works

1. You forward the support thread, or describe the problem, and add the facts the app may use.
2. The app drafts the first email and you approve it.
3. It writes from its own address, answers the bot using only your facts, and keeps asking for a person.
4. If the bot asks for anything new, the app checks with you.
5. When a person replies, the app alerts you and stops. You take over.
6. When the case closes, the app deletes the emails. It keeps only the company, time taken, result and what worked.

**When things go wrong:** if a company will only deal with your own address, the app tells you and gives you a message to send yourself. If nobody replies, it follows up and then tells you it's stuck.

## Decisions

- **Email before phone.** [HumanLine](https://humanline.app/) and [GetHuman](https://gethuman.com/) already advertise menus and hold handling for calls.
- **One job: get me a person.** [Pine](https://apps.apple.com/us/app/pine-ai-assistant-agent/id6746403769) says it follows a problem through to an outcome. This app is simpler and stops once a person replies.
- **Its own email address.** Connecting to Gmail would need a [yearly security assessment](https://support.google.com/cloud/answer/13463817?hl=en) for a public app, which one provider puts at [$15,000 to $75,000](https://www.nylas.com/blog/google-oauth-app-verification/).
- **Replies only from facts you gave.** The app can't agree to anything for you.
- **Emails deleted when the case closes.** This keeps the least private data.
- **Website first.** One build covers iPhone and Android.
- **Free test, price later.** Whether it works is the bigger unknown.

## Assumptions

Not confirmed by the person.

- Enough companies will accept email from an address that isn't the customer's. This is the biggest risk.
- The success target, first set for calls, also fits email.
- The app says it is an automated assistant writing for you, as already decided for calls.
- It follows up after 1 day and again after 3 days, then reports that it's stuck.
- When you take over, the app gives the company your own address so you can continue directly.
- The app can tell a person from a bot well enough. Some bots sign as an AI agent, but others may not.
- There is no fixed deadline or budget yet.

## Specs to write

[email-case-loop](../specs/email-case-loop.md), approved 2026-12-27. The maintainer chose to build step 2 before step 1.

1. **Test the idea by hand, with no app.** Use a separate email address on 5 real support problems. Note whether each company accepts it, and how long a person takes to reply. Keep the emails out of this public repo.
2. If at least 3 of the 5 accept it, write the spec for the smallest version, for the maintainer alone.
3. Add about 10 testers and run 10 real cases.
4. Decide on price and public launch from the results.
5. Return to phone calls. Already decided for them: the app places the call, says only enough to reach a person, uses only details entered for that call, asks the person to wait a minute if you miss the ring, and keeps only the outcome and menu path.
