export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      user_settings: {
        Row: {
          user_id: string;
          llm_provider: string | null;
          encrypted_api_key: string | null;
          llm_model: string | null;
          ollama_base_url: string | null;
          encrypted_tavily_key: string | null;
          encrypted_linkedin_token: string | null;
          encrypted_linkedin_refresh_token: string | null;
          linkedin_token_expires_at: number | null;
          linkedin_urn: string | null;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          llm_provider?: string | null;
          encrypted_api_key?: string | null;
          llm_model?: string | null;
          ollama_base_url?: string | null;
          encrypted_tavily_key?: string | null;
          encrypted_linkedin_token?: string | null;
          encrypted_linkedin_refresh_token?: string | null;
          linkedin_token_expires_at?: number | null;
          linkedin_urn?: string | null;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          llm_provider?: string | null;
          encrypted_api_key?: string | null;
          llm_model?: string | null;
          ollama_base_url?: string | null;
          encrypted_tavily_key?: string | null;
          encrypted_linkedin_token?: string | null;
          encrypted_linkedin_refresh_token?: string | null;
          linkedin_token_expires_at?: number | null;
          linkedin_urn?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_post_history: {
        Row: {
          id: string;
          user_id: string;
          hook: string;
          topic: string | null;
          domain: string | null;
          critique_score: number | null;
          published_at: string | null;
          linkedin_post_urn: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          hook: string;
          topic?: string | null;
          domain?: string | null;
          critique_score?: number | null;
          published_at?: string | null;
          linkedin_post_urn?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          hook?: string;
          topic?: string | null;
          domain?: string | null;
          critique_score?: number | null;
          published_at?: string | null;
          linkedin_post_urn?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      publish_requests: {
        Row: {
          id: string;
          user_id: string;
          thread_id: string;
          idempotency_key: string;
          status: "in_progress" | "published" | "failed";
          post_url: string | null;
          error_message: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          thread_id: string;
          idempotency_key: string;
          status: "in_progress" | "published" | "failed";
          post_url?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          thread_id?: string;
          idempotency_key?: string;
          status?: "in_progress" | "published" | "failed";
          post_url?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      rate_limits: {
        Row: {
          key: string;
          count: number;
          reset_at: string;
        };
        Insert: {
          key: string;
          count?: number;
          reset_at: string;
        };
        Update: {
          key?: string;
          count?: number;
          reset_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      check_rate_limit: {
        Args: {
          p_key: string;
          p_limit: number;
          p_window_ms: number;
        };
        Returns: Array<{
          allowed: boolean;
          remaining: number;
          reset_ms: number;
        }>;
      };
    };
    Enums: Record<string, never>;
  };
}

export type UserSettingsRow = Database["public"]["Tables"]["user_settings"]["Row"];
export type UserSettingsInsert = Database["public"]["Tables"]["user_settings"]["Insert"];
export type UserSettingsUpdate = Database["public"]["Tables"]["user_settings"]["Update"];

export type UserPostHistoryRow = Database["public"]["Tables"]["user_post_history"]["Row"];
export type UserPostHistoryInsert = Database["public"]["Tables"]["user_post_history"]["Insert"];

export type PublishRequestRow = Database["public"]["Tables"]["publish_requests"]["Row"];
