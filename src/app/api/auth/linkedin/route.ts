import { NextResponse } from "next/server";
import crypto from "crypto";
import { config } from "@/config/env";
import { resolveTrustedOrigin, resolveLinkedInRedirectUri } from "@/modules/auth/oauth";
import { logger } from "@/lib/logger";

const log = logger.child({ module: "OAuthStart" });

export async function GET(request: Request) {
  const clientId = config.LINKEDIN_CLIENT_ID;
  const baseUrl = resolveTrustedOrigin(request);
  const computedRedirectUri = resolveLinkedInRedirectUri(baseUrl);
  const redirectUri = encodeURIComponent(computedRedirectUri);

  if (!clientId) {
    log.error("LinkedIn OAuth initiation failed: LINKEDIN_CLIENT_ID is not configured");
    return NextResponse.json(
      { error: "LinkedIn OAuth credentials are not configured on the server." },
      { status: 400 }
    );
  }

  const stateNonce = crypto.randomBytes(24).toString("hex");
  const linkedinUrl = `https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${clientId}&redirect_uri=${redirectUri}&state=${stateNonce}&scope=w_member_social%20openid%20profile%20email`;

  const response = NextResponse.redirect(linkedinUrl);
  response.cookies.set("li_oauth_state", stateNonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });

  log.info("Initiated LinkedIn OAuth redirect", { redirectUri: computedRedirectUri });
  return response;
}
