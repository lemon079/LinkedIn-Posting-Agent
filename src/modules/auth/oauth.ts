import { config } from "@/config/env";
import { supabase } from "@/lib/supabase/server";
import { fetchUserSettingsRow, saveLinkedInCredentials } from "@/modules/user";
import { logger } from "@/lib/logger";
import type { LinkedInCallbackResult } from "./types";
import axios from "axios";

const log = logger.child({ module: "AuthService" });
const OAUTH_HTTP_TIMEOUT_MS = 15_000;

function parseValidOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Ignore invalid configured URL
  }
  return null;
}

export function resolveTrustedOrigin(request: Request): string {
  const siteOrigin = parseValidOrigin(config.NEXT_PUBLIC_SITE_URL);
  if (siteOrigin) return siteOrigin;

  const redirectOrigin = parseValidOrigin(config.LINKEDIN_REDIRECT_URI);
  if (redirectOrigin && !redirectOrigin.includes("localhost") && !redirectOrigin.includes("127.0.0.1")) {
    return redirectOrigin;
  }

  return new URL(request.url).origin;
}

export function resolveLinkedInRedirectUri(baseUrl: string): string {
  if (config.LINKEDIN_REDIRECT_URI) {
    try {
      const parsed = new URL(config.LINKEDIN_REDIRECT_URI);
      const isConfiguredLocal =
        parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      const isBaseLocal = baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1");
      if (!isConfiguredLocal || isBaseLocal) {
        return config.LINKEDIN_REDIRECT_URI;
      }
    } catch {
      // Fall back to origin-derived callback URL
    }
  }
  return `${baseUrl}/api/auth/linkedin/callback`;
}

export async function handleLinkedInCallback(
  code: string,
  baseUrl: string
): Promise<LinkedInCallbackResult> {
  const computedRedirectUri = resolveLinkedInRedirectUri(baseUrl);

  let tokenData: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  } | null = null;
  try {
    const tokenRes = await axios.post(
      "https://www.linkedin.com/oauth/v2/accessToken",
      new URLSearchParams({
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: computedRedirectUri,
        client_id: config.LINKEDIN_CLIENT_ID || "",
        client_secret: config.LINKEDIN_CLIENT_SECRET || "",
      }),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: OAUTH_HTTP_TIMEOUT_MS,
        maxRedirects: 0,
      }
    );
    tokenData = tokenRes.data;
  } catch (err: unknown) {
    const axiosError = err as { response?: { data?: { error?: string; error_description?: string } }; message?: string };
    const detail = axiosError.response?.data;
    const errorMsg = detail?.error_description || detail?.error || axiosError.message || "Failed to exchange authorization token";
    log.error("Failed to exchange authorization token with LinkedIn", { error: errorMsg });
    throw new Error(errorMsg);
  }

  if (!tokenData || !tokenData.access_token) {
    throw new Error("Failed to exchange authorization token (no access token returned)");
  }

  const accessToken = tokenData.access_token;
  const expiresInSeconds = tokenData.expires_in || 5184000;
  const expiresAt = Date.now() + expiresInSeconds * 1000;

  let profileData: {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
    given_name?: string;
    family_name?: string;
  } | null = null;
  try {
    const profileRes = await axios.get("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: OAUTH_HTTP_TIMEOUT_MS,
      maxRedirects: 0,
    });
    profileData = profileRes.data;
  } catch (err: unknown) {
    const axiosError = err as { response?: { data?: { error?: string } }; message?: string };
    const detail = axiosError.response?.data;
    const errorMsg = detail?.error || axiosError.message || "Failed to fetch user profile info";
    log.error("Failed to fetch user profile info from LinkedIn OIDC", { error: errorMsg });
    throw new Error(errorMsg);
  }

  if (!profileData || !profileData.sub) {
    throw new Error("Failed to fetch user profile info (no profile identifier returned)");
  }

  const personUrn = `urn:li:person:${profileData.sub}`;
  const email = profileData.email;

  if (!email) {
    throw new Error("Email not returned by LinkedIn OIDC");
  }

  if (profileData.email_verified === false) {
    log.warn("Rejecting LinkedIn login with unverified email", { personUrn });
    throw new Error("LinkedIn email address must be verified before signing in.");
  }

  if (!supabase) {
    log.error("Supabase client is not configured for authentication");
    throw new Error("Supabase is not configured for authentication");
  }

  const userMetadata = {
    full_name: profileData.name || "",
    name: profileData.name || "",
    avatar_url: profileData.picture || "",
    picture: profileData.picture || "",
    linkedin_urn: personUrn,
  };

  const { data: createdUserData, error: createError } = await supabase.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: userMetadata,
  });

  if (createError) {
    if (!createError.message.toLowerCase().includes("already") && createError.status !== 422) {
      log.error("Failed to create user in Supabase", { error: createError.message });
      throw createError;
    }
  }

  const { data: linkData, error: linkError } = await supabase.auth.admin.generateLink({
    type: "magiclink",
    email,
    options: {
      redirectTo: `${baseUrl}/`,
    },
  });

  if (linkError || !linkData?.properties?.hashed_token) {
    log.error("Failed to generate magic login link", { error: linkError?.message });
    throw linkError || new Error("Failed to generate login link");
  }

  const userId = linkData.user?.id || createdUserData?.user?.id;
  const refreshToken = tokenData.refresh_token || null;
  if (userId) {
    const existingSettings = await fetchUserSettingsRow(supabase, userId);
    if (existingSettings?.linkedin_urn && existingSettings.linkedin_urn !== personUrn) {
      log.error("Blocked LinkedIn OAuth account takeover attempt due to URN mismatch", {
        userId,
        expectedUrn: existingSettings.linkedin_urn,
        receivedUrn: personUrn,
      });
      throw new Error("This email is already linked to a different LinkedIn profile.");
    }

    try {
      await supabase.auth.admin.updateUserById(userId, {
        user_metadata: userMetadata,
      });
    } catch (updateErr) {
      log.warn("Failed to update user profile metadata", { userId, error: updateErr });
    }
    await saveLinkedInCredentials(supabase, userId, accessToken, personUrn, refreshToken, expiresAt);
  }

  return {
    accessToken,
    personUrn,
    expiresAt,
    emailOtp: linkData.properties.email_otp,
    hashedToken: linkData.properties.hashed_token,
    email,
  };
}
