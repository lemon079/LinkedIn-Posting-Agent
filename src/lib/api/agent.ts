import type { PublishResponse, CustomKeys } from "@/types";
import { buildApiHeaders } from "./headers";
import { apiRequest } from "./client";

export async function publishPost(
  threadId: string,
  draft: string,
  keys?: CustomKeys,
  files?: Array<{ name: string; type: string; storagePath?: string; readUrl?: string; base64?: string }>,
  metadata?: { topic?: string; domain?: string; critiqueScore?: number | null }
): Promise<PublishResponse> {
  return apiRequest<PublishResponse>(
    {
      url: "/api/publish",
      method: "POST",
      headers: buildApiHeaders(keys),
      data: { threadId, draft, files, ...metadata },
    },
    "Failed to publish"
  );
}
