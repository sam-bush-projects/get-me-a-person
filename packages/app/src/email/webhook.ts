// Resend signs notices the Svix way: HMAC-SHA256 over `<id>.<timestamp>.<raw body>`.
function fromBase64(text: string) {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}

export async function verifyNotice(headers: Headers, rawBody: string, secret: string, now: number) {
  const id = headers.get("svix-id");
  const stamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  const bytes = fromBase64(secret.startsWith("whsec_") ? secret.slice(6) : "");
  if (!id || !stamp || !signatures || !bytes.length) return false;
  if (!(Math.abs(now / 1000 - Number(stamp)) <= 300)) return false;
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", bytes, hmac, false, ["verify"]);
  const signed = new TextEncoder().encode(`${id}.${stamp}.${rawBody}`);
  for (const entry of signatures.split(" ")) {
    const [version, mac = ""] = entry.split(",");
    if (version === "v1" && (await crypto.subtle.verify("HMAC", key, fromBase64(mac), signed))) {
      return true;
    }
  }
  return false;
}
