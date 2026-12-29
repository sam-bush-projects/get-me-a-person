import { jwtVerify, type JWTVerifyGetKey } from "jose";

export interface OwnerSettings {
  TEAM_DOMAIN: string; // the issuer URL, https://<team>.cloudflareaccess.com
  POLICY_AUD: string;
  OWNER_EMAIL: string;
}

/** Whether Cloudflare Access signed this request in as the owner. Any doubt means no. */
export async function isOwner(request: Request, env: OwnerSettings, keys: JWTVerifyGetKey) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  // jose skips an empty issuer or audience, so an unset setting is refused here.
  if (!token || !env.TEAM_DOMAIN || !env.POLICY_AUD || !env.OWNER_EMAIL) return false;
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: env.TEAM_DOMAIN,
      audience: env.POLICY_AUD,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    const { email } = payload;
    return typeof email === "string" && email.toLowerCase() === env.OWNER_EMAIL.toLowerCase();
  } catch {
    return false;
  }
}

/** Anything but a read must come from our own pages. */
export function isSameOrigin(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return true;
  return request.headers.get("Origin") === new URL(request.url).origin;
}
