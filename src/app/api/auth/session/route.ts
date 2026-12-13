import { NextResponse } from "next/server";
import { getRequestAuth } from "@/modules/auth";
import { fetchUserSettingsRow, mapRowToUserSettings } from "@/modules/user";
import { supabase } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { redactSecrets } from "@/lib/utils";

const log = logger.child({ module: "API-AuthSession" });

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { user, client, authError } = await getRequestAuth(request);

    if (authError || !user) {
      return NextResponse.json(
        { authenticated: false, user: null, linkedInConnected: false },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    let settings = null;
    const dbClient = client || supabase;
    if (dbClient) {
      try {
        let row = await fetchUserSettingsRow(dbClient, user.id);
        if (!row && supabase && dbClient !== supabase) {
          row = await fetchUserSettingsRow(supabase, user.id);
        }
        if (row) {
          settings = mapRowToUserSettings(row);
        }
      } catch (dbErr) {
        log.warn("Failed to fetch user settings for active session", {
          userId: user.id,
          error: dbErr instanceof Error ? dbErr.message : String(dbErr),
        });
        if (supabase && dbClient !== supabase) {
          try {
            const row = await fetchUserSettingsRow(supabase, user.id);
            if (row) {
              settings = mapRowToUserSettings(row);
            }
          } catch (fallbackErr) {
            log.warn("Fallback settings fetch also failed", {
              userId: user.id,
              error: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
            });
          }
        }
      }
    }

    return NextResponse.json(
      {
        authenticated: true,
        user: {
          id: user.id,
          email: user.email,
          user_metadata: user.user_metadata || {},
        },
        linkedInConnected: Boolean(settings?.linkedInConnected),
        settings,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Failed to load session";
    log.error("Exception loading auth session", { error: msg });
    return NextResponse.json(
      { authenticated: false, user: null, linkedInConnected: false, error: msg },
      { status: 500, headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set("praxis_session", "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}
