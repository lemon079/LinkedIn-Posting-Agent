import crypto from "crypto";
import path from "path";
import { supabase } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import type { MediaSignResponse } from "./types";

const log = logger.child({ module: "StorageService" });
const BUCKET_NAME = "temp-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
];

export function isValidUserStoragePath(storagePath: string, userId: string): boolean {
  if (!storagePath || !userId) return false;
  if (storagePath.includes("..") || storagePath.includes("\\")) return false;
  const expectedPrefix = `temp/${userId}/`;
  if (!storagePath.startsWith(expectedPrefix)) return false;
  const remainder = storagePath.slice(expectedPrefix.length);
  return remainder.length > 0 && !remainder.includes("/");
}

export async function getSignedUploadUrl(
  filename: string,
  _mimeType: string,
  userId?: string
): Promise<MediaSignResponse> {
  if (!supabase) {
    log.error("Supabase client is not configured for media storage");
    return { error: "Supabase storage is not configured" };
  }

  if (!userId) {
    log.error("Refusing to create signed upload URL without authenticated userId");
    return { error: "Authentication required for media upload" };
  }

  const baseName = path.basename(filename);
  const safeFilename = baseName.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  const storagePath = `temp/${userId}/${crypto.randomUUID()}-${safeFilename || "attachment"}`;

  let signedData: { signedUrl: string } | null = null;
  let signedError: { message: string; status?: number; statusCode?: string } | null = null;

  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .createSignedUploadUrl(storagePath);
    signedData = data;
    signedError = error as unknown as { message: string; status?: number; statusCode?: string };
  } catch (err: unknown) {
    signedError = err as { message: string; status?: number; statusCode?: string };
  }

  if (
    signedError &&
    (signedError.message?.includes("does not exist") ||
      signedError.status === 400 ||
      signedError.statusCode === "404" ||
      signedError.message?.includes("related resource"))
  ) {
    log.info(`Bucket "${BUCKET_NAME}" does not exist. Auto-creating private bucket...`);
    const { error: createError } = await supabase.storage.createBucket(BUCKET_NAME, {
      public: false,
      fileSizeLimit: 20 * 1024 * 1024,
      allowedMimeTypes: ALLOWED_MIME_TYPES,
    });

    if (createError) {
      log.error(`Failed to auto-create bucket: ${createError.message}`);
    } else {
      log.info(`Private bucket "${BUCKET_NAME}" created. Retrying signed URL generation.`);
      const { data, error } = await supabase.storage
        .from(BUCKET_NAME)
        .createSignedUploadUrl(storagePath);
      signedData = data;
      signedError = error as unknown as { message: string; status?: number; statusCode?: string };
    }
  }

  if (signedError || !signedData) {
    const errorMsg = signedError?.message || "Failed to create signed upload URL from Supabase";
    log.error("Failed to generate signed upload URL", { storagePath, error: errorMsg });
    return { error: errorMsg };
  }

  const { data: readData, error: readError } = await supabase.storage
    .from(BUCKET_NAME)
    .createSignedUrl(storagePath, SIGNED_READ_TTL_SECONDS);

  if (readError || !readData?.signedUrl) {
    const errorMsg = readError?.message || "Failed to generate signed read URL from Supabase";
    log.error("Failed to generate signed read URL", { storagePath, error: errorMsg });
    return { error: errorMsg };
  }

  log.info("Signed upload and read URLs created", { storagePath, userId });

  return {
    uploadUrl: signedData.signedUrl,
    storagePath,
    readUrl: readData.signedUrl,
  };
}

export async function deleteStorageFile(
  storagePath: string,
  expectedUserId?: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabase) return { success: false, error: "Supabase client not initialized" };
  if (expectedUserId && !isValidUserStoragePath(storagePath, expectedUserId)) {
    log.error("Blocked cross-tenant or invalid storage deletion attempt", {
      storagePath,
      expectedUserId,
    });
    return { success: false, error: "Forbidden storage path" };
  }

  try {
    const { error } = await supabase.storage.from(BUCKET_NAME).remove([storagePath]);
    if (error) {
      log.error("Failed to delete temp storage file", { storagePath, error: error.message });
      return { success: false, error: error.message };
    }
    log.debug("Temp storage file deleted", { storagePath });
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown delete error";
    log.error("Error deleting temp storage file", { storagePath, error: msg });
    return { success: false, error: msg };
  }
}
