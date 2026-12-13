import * as dotenv from "dotenv";
import type { AppConfig } from "@/types";

dotenv.config();

export function loadConfig(): AppConfig {
  const {
    GOOGLE_API_KEY,
    OPENAI_API_KEY,
    ANTHROPIC_API_KEY,
    TAVILY_API_KEY,
    LINKEDIN_ACCESS_TOKEN,
    LINKEDIN_PERSON_URN,
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    ENCRYPTION_KEY,
    ENCRYPTION_KEYS,
    LINKEDIN_CLIENT_ID,
    LINKEDIN_CLIENT_SECRET,
    LINKEDIN_REDIRECT_URI,
    NEXT_PUBLIC_SITE_URL,
    UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN,
    LOG_LEVEL,
    LOG_FORMAT,
    LANGSMITH_TRACING,
    LANGSMITH_ENDPOINT,
    LANGSMITH_API_KEY,
    LANGSMITH_PROJECT,
    LANGCHAIN_TRACING_V2,
    LANGCHAIN_ENDPOINT,
    LANGCHAIN_API_KEY,
    LANGCHAIN_PROJECT,
  } = process.env;

  const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !isBuildPhase && !ENCRYPTION_KEY && !ENCRYPTION_KEYS) {
    throw new Error(
      "CRITICAL SECURITY CONFIGURATION ERROR: ENCRYPTION_KEY or ENCRYPTION_KEYS environment variable is required in production."
    );
  }

  const resolvedEncryptionKey =
    ENCRYPTION_KEY ||
    (process.env.NODE_ENV === "test" ? "praxis_test_encryption_key_32bytes_hex_123456" : "");

  const tracingEnabled = LANGSMITH_TRACING === "true" || LANGCHAIN_TRACING_V2 === "true";
  const apiKey = LANGSMITH_API_KEY || LANGCHAIN_API_KEY || "";
  const endpoint = LANGSMITH_ENDPOINT || LANGCHAIN_ENDPOINT || "";
  const rawProject = LANGSMITH_PROJECT || LANGCHAIN_PROJECT || "Praxis";
  const project = rawProject.replace(/^["']|["']$/g, "");

  if (tracingEnabled && apiKey && process.env.NODE_ENV !== "test") {
    process.env.LANGSMITH_TRACING = "true";
    process.env.LANGCHAIN_TRACING_V2 = "true";
    process.env.LANGSMITH_API_KEY = apiKey;
    process.env.LANGCHAIN_API_KEY = apiKey;
    process.env.LANGSMITH_PROJECT = project;
    process.env.LANGCHAIN_PROJECT = project;

    if (endpoint) {
      process.env.LANGSMITH_ENDPOINT = endpoint;
      process.env.LANGCHAIN_ENDPOINT = endpoint;
    }
  }

  return {
    GOOGLE_API_KEY: GOOGLE_API_KEY || "",
    OPENAI_API_KEY: OPENAI_API_KEY || "",
    ANTHROPIC_API_KEY: ANTHROPIC_API_KEY || "",
    TAVILY_API_KEY: TAVILY_API_KEY || "",
    LINKEDIN_ACCESS_TOKEN: LINKEDIN_ACCESS_TOKEN || "",
    LINKEDIN_PERSON_URN: LINKEDIN_PERSON_URN || "",
    SUPABASE_URL: SUPABASE_URL || "",
    SUPABASE_SERVICE_ROLE_KEY: SUPABASE_SERVICE_ROLE_KEY || "",
    ENCRYPTION_KEY: resolvedEncryptionKey,
    ENCRYPTION_KEYS: ENCRYPTION_KEYS || "",
    LINKEDIN_CLIENT_ID: LINKEDIN_CLIENT_ID || "",
    LINKEDIN_CLIENT_SECRET: LINKEDIN_CLIENT_SECRET || "",
    LINKEDIN_REDIRECT_URI: LINKEDIN_REDIRECT_URI || "http://localhost:3000/api/auth/linkedin/callback",
    NEXT_PUBLIC_SITE_URL: NEXT_PUBLIC_SITE_URL || "",
    UPSTASH_REDIS_REST_URL: UPSTASH_REDIS_REST_URL || "",
    UPSTASH_REDIS_REST_TOKEN: UPSTASH_REDIS_REST_TOKEN || "",
    LOG_LEVEL: LOG_LEVEL || (process.env.NODE_ENV === "production" ? "info" : "debug"),
    LOG_FORMAT: LOG_FORMAT || (process.env.NODE_ENV === "production" ? "json" : "pretty"),
    LANGSMITH_TRACING: tracingEnabled ? "true" : "false",
    LANGSMITH_ENDPOINT: endpoint,
    LANGSMITH_API_KEY: apiKey,
    LANGSMITH_PROJECT: project,
    LANGCHAIN_TRACING_V2: tracingEnabled ? "true" : "false",
    LANGCHAIN_ENDPOINT: endpoint,
    LANGCHAIN_API_KEY: apiKey,
    LANGCHAIN_PROJECT: project,
    defaultProvider: "gemini",
    defaultModel: "gemini-3.7-flash",
  };
}

export const config = loadConfig();
