import { describe, expect, it } from "vitest";
import { FORM, newCase, testApp } from "./helpers.js";

describe("email-case-loop", () => {
  it("AC-2: creating and viewing a case saves a draft and offers no way to send it", async () => {
    const c = await newCase();

    const home = await (await c.get("/")).text();
    expect(home).toContain('href="/cases/new"');
    expect(home).toContain(`href="${c.path}"`);
    expect(await (await c.get("/cases/new")).text()).toMatch(/password/i);
    expect(c.draft.match(/automated assistant/gi)).toHaveLength(1);
    expect(c.draft).toContain(FORM.problem);
    expect(c.draft).toContain(FORM.facts);
    expect(c.draft).toMatch(/customer/i);
    expect(c.draft).toMatch(/person/i);
    expect(c.draft).not.toContain(c.env.OWNER_EMAIL);
    expect(await c.view()).not.toContain("<form");
    expect(c.rows("cases")[0]).toMatchObject({ ...FORM, state: "draft" });
    const email = { case_id: c.id, to_address: FORM.support_address, state: "draft" };
    expect(c.rows("emails")).toMatchObject([email]);
    expect((await c.get("/cases/nope")).status).toBe(404);
  });

  it("AC-2: each case gets its own address with a random part", async () => {
    const first = await newCase();
    expect(first.address).toMatch(/^case-[0-9a-f]{32}@mail\.example\.com$/);
    expect((await newCase(first)).address).not.toBe(first.address);
  });

  it.each([
    ["no company", { company: "" }],
    ["a blank problem", { problem: "  \r\n " }],
    ["a word as the address", { support_address: "help" }],
    ["two addresses", { support_address: "a@example.com, b@example.com" }],
    ["a named address", { support_address: "Help <help@example.com>" }],
    ["an added line", { support_address: "a@example.com\nBcc: b@example.com" }],
    ["a card number in the problem", { problem: "My card is 4111 1111 1111 1111." }],
    ["an unspaced card number", { problem: "Card 4111111111111111" }],
    ["a dotted card number", { problem: "Card 4111.1111.1111.1111" }],
    ["a card number and its expiry", { problem: "4111 1111 1111 1111 12/27" }],
    ["an unspaced card number and its expiry", { problem: "4111111111111111 12/27" }],
    ["a card number and its code", { facts: "3782 822463 10005 1234" }],
    ["a digit before a card number", { facts: "2 4111 1111 1111 1111" }],
    ["a Social Security number in the problem", { problem: "It is 078-05-1120." }],
    ["a card number in the facts", { facts: "Card: 4111-1111-1111-1111" }],
  ])("AC-2: a form with %s is refused and nothing is saved", async (_, change) => {
    const app = testApp();

    const response = await app.post("/cases", { ...FORM, ...change });

    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/<p[ >]/);
    expect([...app.rows("cases"), ...app.rows("emails")]).toEqual([]);
  });

  it("AC-2: order and phone numbers are accepted", async () => {
    const facts = "Order 4111 1111 1111 1112\r\nOrder 123456789\r\nPhone 555-010-1234";
    const c = await newCase(testApp(), { ...FORM, facts });
    expect(c.draft).toContain(facts.replaceAll("\r\n", "\n"));
  });

  it("AC-2: an empty MAIL_DOMAIN gets 500 naming it, with nothing saved", async () => {
    const app = testApp();
    app.env.MAIL_DOMAIN = "";

    const response = await app.post("/cases", FORM);

    expect(response.status).toBe(500);
    expect(await response.text()).toContain("MAIL_DOMAIN");
    expect(app.rows("cases")).toEqual([]);
  });
});
