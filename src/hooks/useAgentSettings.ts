import { useState, useEffect, useRef, useCallback } from "react";
import {
  fetchUserSettings,
  saveUserSettings,
  disconnectLinkedIn,
  fetchAuthSession,
  clearAuthSession,
} from "@/lib/api";
import { supabase } from "@/lib/supabase/client";
import { DEFAULT_OLLAMA_URL } from "@/lib/constants";
import type { User } from "@supabase/supabase-js";
import { toast } from "sonner";

export function useAgentSettings() {
  const [provider, setProviderState] = useState("gemini");
  const setProvider = useCallback((val: string) => {
    setProviderState(val);
  }, []);
  const [apiKey, setApiKey] = useState("");
  const [modelName, setModelName] = useState("");
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(DEFAULT_OLLAMA_URL);

  const [liToken, setLiToken] = useState("");
  const [liUrn, setLiUrn] = useState("");
  const [liTokenExpiresAt, setLiTokenExpiresAt] = useState<number | undefined>(undefined);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isHydrating, setIsHydrating] = useState(true);
  const isHydrated = useRef(false);
  const hydratedFromServerSession = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    let isMounted = true;

    async function initSession() {
      try {
        const sessionData = await fetchAuthSession();
        if (!isMounted) return;

        if (sessionData.authenticated && sessionData.user) {
          hydratedFromServerSession.current = true;
          setUser(sessionData.user as User);

          if (sessionData.settings) {
            if (sessionData.settings.provider) setProviderState(sessionData.settings.provider);
            if (sessionData.settings.modelName) setModelName(sessionData.settings.modelName);
            if (sessionData.settings.ollamaBaseUrl) setOllamaBaseUrl(sessionData.settings.ollamaBaseUrl);
            if (sessionData.settings.apiKey) setApiKey(sessionData.settings.apiKey);
            if (sessionData.settings.liUrn) setLiUrn(sessionData.settings.liUrn);
            if (sessionData.settings.liTokenExpiresAt) {
              setLiTokenExpiresAt(sessionData.settings.liTokenExpiresAt);
            }
            if (sessionData.settings.liToken || sessionData.linkedInConnected) {
              setLiToken(sessionData.settings.liToken || "••••••••••••");
            }
          } else if (sessionData.linkedInConnected) {
            setLiToken("••••••••••••");
          }

          localStorage.removeItem("li_token");
          localStorage.removeItem("li_urn");
          localStorage.removeItem("li_token_expires_at");
          localStorage.removeItem("llm_api_key");

          isHydrated.current = true;
          setIsHydrating(false);
          return;
        }
      } catch (sessionErr) {
        if (process.env.NODE_ENV !== "test") {
          console.warn("Could not retrieve server auth session:", sessionErr);
        }
      }

      if (!isMounted) return;

      // Scrub any legacy query handoff parameters from URL without persisting plaintext credentials
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.has("auth_handoff") || searchParams.has("li_token") || searchParams.has("li_urn")) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("auth_handoff");
        cleanUrl.searchParams.delete("li_token");
        cleanUrl.searchParams.delete("li_urn");
        window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      }

      if (supabase) {
        try {
          const { data } = await supabase.auth.getSession();
          if (data.session) {
            setUser(data.session.user);
            setToken(data.session.access_token);
          }
        } catch (err) {
          if (process.env.NODE_ENV !== "test") {
            console.warn("Supabase client session lookup failed:", err);
          }
        }
      }

      const savedProvider = localStorage.getItem("llm_provider");
      if (savedProvider) setProviderState(savedProvider);

      const savedModel = localStorage.getItem("llm_model");
      if (savedModel) setModelName(savedModel);

      const savedOllama = localStorage.getItem("ollama_base_url");
      if (savedOllama) setOllamaBaseUrl(savedOllama);

      // Ensure legacy plaintext API keys are scrubbed from localStorage
      localStorage.removeItem("llm_api_key");

      isHydrated.current = true;
      setIsHydrating(false);
    }

    initSession();

    return () => {
      isMounted = false;
    };
  }, []);

  // Fetch user settings only when a client-side Supabase token arrives without server session hydration
  useEffect(() => {
    if (!token || hydratedFromServerSession.current) return;

    let cancelled = false;
    const fetchSettings = async (t: string) => {
      try {
        const settings = await fetchUserSettings(t);
        if (cancelled) return;

        if (settings.provider) setProvider(settings.provider);
        if (settings.apiKey) setApiKey(settings.apiKey);
        if (settings.modelName) setModelName(settings.modelName);
        if (settings.ollamaBaseUrl) setOllamaBaseUrl(settings.ollamaBaseUrl);
        if (settings.liToken) setLiToken(settings.liToken);
        if (settings.liUrn) setLiUrn(settings.liUrn);
        if (settings.liTokenExpiresAt) {
          setLiTokenExpiresAt(settings.liTokenExpiresAt);
        }

        if (typeof window !== "undefined") {
          localStorage.removeItem("li_token");
          localStorage.removeItem("li_urn");
          localStorage.removeItem("li_token_expires_at");
          localStorage.removeItem("llm_api_key");
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const apiErr = err as { status?: number; response?: { status?: number } };
        const status = apiErr.status ?? apiErr.response?.status;
        if (status === 401) {
          setToken(null);
          setUser(null);
        }
      }
    };

    fetchSettings(token);
    return () => {
      cancelled = true;
    };
  }, [token, setProvider]);

  useEffect(() => {
    if (!supabase) return;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        setUser(session.user);
        setToken(session.access_token);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleSaveSettings = useCallback(async () => {
    const minDelay = new Promise((resolve) => setTimeout(resolve, 300));

    if (token || user) {
      await Promise.all([
        saveUserSettings(
          { provider, apiKey, modelName, ollamaBaseUrl, liToken, liUrn, liTokenExpiresAt },
          token || undefined
        ),
        minDelay,
      ]);
    } else {
      if (typeof window !== "undefined") {
        localStorage.setItem("llm_provider", provider);
        localStorage.setItem("llm_model", modelName);
        localStorage.setItem("ollama_base_url", ollamaBaseUrl);
        localStorage.removeItem("llm_api_key");
      }
      await minDelay;
    }
  }, [token, user, provider, apiKey, modelName, ollamaBaseUrl, liToken, liUrn, liTokenExpiresAt]);

  const handleSignOut = useCallback(async () => {
    setUser(null);
    setToken(null);
    setLiToken("");
    setLiUrn("");
    setLiTokenExpiresAt(undefined);
    setApiKey("");
    hydratedFromServerSession.current = false;

    if (typeof window !== "undefined") {
      localStorage.removeItem("li_token");
      localStorage.removeItem("li_urn");
      localStorage.removeItem("li_token_expires_at");
      localStorage.removeItem("llm_api_key");
      document.cookie =
        "praxis_oauth_handoff=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    }

    try {
      await clearAuthSession();
    } catch (err) {
      console.error("Failed to clear server auth session:", err);
      toast.error("Signed out locally, but server session clear failed. Refresh to verify.");
    }

    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.warn("Supabase client sign-out failed:", err);
      }
    }
  }, []);

  const handleDisconnectLinkedIn = useCallback(async () => {
    try {
      await disconnectLinkedIn(token || undefined);
    } catch (e) {
      console.error("Failed to disconnect LinkedIn from cloud account:", e);
      toast.error("Could not disconnect LinkedIn on the server. Please try again.");
      return;
    }

    setLiToken("");
    setLiUrn("");
    setLiTokenExpiresAt(undefined);

    if (typeof window !== "undefined") {
      localStorage.removeItem("li_token");
      localStorage.removeItem("li_urn");
      localStorage.removeItem("li_token_expires_at");
    }
  }, [token]);

  return {
    provider,
    setProvider,
    apiKey,
    setApiKey,
    modelName,
    setModelName,
    ollamaBaseUrl,
    setOllamaBaseUrl,
    liToken,
    setLiToken,
    liUrn,
    setLiUrn,
    liTokenExpiresAt,
    isSettingsOpen,
    setIsSettingsOpen,
    user,
    setUser,
    token,
    setToken,
    isHydrated,
    isHydrating,
    isAuthenticated: Boolean(user || liToken || token),
    handleSaveSettings,
    handleSignOut,
    handleDisconnectLinkedIn,
  };
}
