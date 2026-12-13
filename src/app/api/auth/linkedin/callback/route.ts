import { NextResponse } from "next/server";
import crypto from "crypto";
import { handleLinkedInCallback, resolveTrustedOrigin } from "@/modules/auth";
import { supabase } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { redactSecrets } from "@/lib/utils";

const log = logger.child({ module: "OAuthCallback" });

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function clearTransientOAuthCookies(response: NextResponse) {
  response.cookies.set("li_oauth_state", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  response.cookies.set("praxis_oauth_handoff", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  const errorDescription = searchParams.get("error_description");

  const baseUrl = resolveTrustedOrigin(request);

  if (error) {
    const errorMsg = String(errorDescription || error);
    log.error("OAuth provider error received", { error: errorMsg });
    return NextResponse.redirect(`${baseUrl}/?error=${encodeURIComponent(errorMsg)}`);
  }

  if (!code) {
    log.error("OAuth callback missing authorization code");
    return NextResponse.redirect(`${baseUrl}/?error=missing_code`);
  }

  const cookiesHeader = request.headers.get("cookie") || "";
  const cookieMatch = cookiesHeader.match(/(?:^|;\s*)li_oauth_state=([^;]+)/);
  const storedState = cookieMatch ? decodeURIComponent(cookieMatch[1]) : null;

  if (!state || !storedState || !timingSafeEquals(state, storedState)) {
    log.error("CSRF State mismatch in OAuth callback", {
      receivedState: state ? "PRESENT" : "MISSING",
      storedState: storedState ? "PRESENT" : "MISSING",
    });
    const mismatchResponse = NextResponse.redirect(`${baseUrl}/?error=invalid_oauth_state`);
    clearTransientOAuthCookies(mismatchResponse);
    return mismatchResponse;
  }

  try {
    log.info("Exchanging authorization code for credentials");
    const result = await handleLinkedInCallback(code, baseUrl);

    let sessionToken: string | undefined;
    if (supabase && result.hashedToken) {
      try {
        const { data: authData, error: verifyError } = await supabase.auth.verifyOtp({
          token_hash: result.hashedToken,
          type: "magiclink",
        });
        if (!verifyError && authData?.session?.access_token) {
          sessionToken = authData.session.access_token;
        } else if (verifyError) {
          log.error("Server session exchange via verifyOtp returned an error", {
            error: verifyError.message,
          });
        }
      } catch (verifyErr) {
        log.error("Server session exchange via verifyOtp threw an error", {
          error: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
        });
      }
    }

    if (!sessionToken) {
      log.error("OAuth session exchange failed; refusing URL-fragment actionLink fallback");
      const failResponse = NextResponse.redirect(`${baseUrl}/?error=session_exchange_failed`);
      clearTransientOAuthCookies(failResponse);
      return failResponse;
    }

    const response = NextResponse.redirect(`${baseUrl}/`);
    clearTransientOAuthCookies(response);

    response.cookies.set("praxis_session", sessionToken, {
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
    });

    log.info("OAuth flow completed successfully");
    return response;
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Unknown authorization error";
    log.error("OAuth Callback failed", { error: msg });
    const errResponse = NextResponse.redirect(`${baseUrl}/?error=${encodeURIComponent(msg)}`);
    clearTransientOAuthCookies(errResponse);
    return errResponse;
  }
}

export const dynamic = "force-dynamic";
