import { publishLinkedInPost } from "./api";
import { deleteStorageFile } from "@/modules/media/storage";
import { recordPostHistory } from "@/modules/user/history";
import { logger } from "@/lib/logger";
import type { MediaFileMetadata } from "@/types/media";

const log = logger.child({ module: "LinkedIn:publishService" });

export interface PublishDraftMetadata {
  topic?: string;
  domain?: string;
  critiqueScore?: number | null;
}

export interface PublishDraftInput {
  userId: string;
  draft: string;
  liToken: string;
  liUrn: string;
  files?: MediaFileMetadata[] | null;
  metadata?: PublishDraftMetadata;
}

export type PublishDraftResult =
  | { ok: true; postUrl: string; postUrn?: string }
  | { ok: false; error: string };

export async function publishDraft(input: PublishDraftInput): Promise<PublishDraftResult> {
  const { userId, draft, liToken, liUrn, files, metadata } = input;

  log.info("Executing LinkedIn publish service", {
    userId,
    contentLengthChars: draft.length,
    attachmentsCount: files?.length || 0,
  });

  const response = await publishLinkedInPost(draft, liToken, liUrn, files || undefined);

  if (response.error) {
    log.error("LinkedIn publish service failed", { error: response.error });
    return { ok: false, error: response.error };
  }

  if (!response.postUrl) {
    const msg = "Publish completed without returning a LinkedIn post URL.";
    log.error(msg, { userId });
    return { ok: false, error: msg };
  }

  if (files && files.length > 0) {
    await Promise.all(
      files.map(async (file) => {
        if (!file.storagePath) return;
        log.debug("Cleaning up temp storage file", { storagePath: file.storagePath });
        const { success, error: removeError } = await deleteStorageFile(file.storagePath, userId);
        if (!success && removeError) {
          log.warn("Failed to delete temp storage file", {
            storagePath: file.storagePath,
            error: removeError,
          });
        }
      })
    );
  }

  try {
    const hook = draft.split("\n")[0]?.trim();
    if (hook) {
      await recordPostHistory({
        userId,
        hook,
        topic: metadata?.topic,
        domain: metadata?.domain || "general",
        score: metadata?.critiqueScore ?? null,
        postUrn: response.postUrn || undefined,
      });
    }
  } catch (histErr: unknown) {
    log.warn("Post published successfully but history recording encountered an issue", {
      error: histErr instanceof Error ? histErr.message : String(histErr),
    });
  }

  log.info("LinkedIn publish service succeeded", { postUrl: response.postUrl });
  return {
    ok: true,
    postUrl: response.postUrl,
    postUrn: response.postUrn,
  };
}
