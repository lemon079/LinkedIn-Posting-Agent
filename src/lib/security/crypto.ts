import crypto from "crypto";
import { config } from "@/config/env";
import { logger } from "@/lib/logger";

const log = logger.child({ module: "CryptoService" });
const ALGORITHM = "aes-256-gcm";
const KDF_SALT = "praxis-aes256gcm-v1";
const VERSION_PREFIX_RE = /^(v\d+):([0-9a-fA-F]+)$/;

const scryptKeyCache = new Map<string, Buffer>();
const legacyShaKeyCache = new Map<string, Buffer>();

interface KeyEntry {
  id: string;
  secret: string;
}

function getKeyRing(): KeyEntry[] {
  const rawRing = (process.env.ENCRYPTION_KEYS || config.ENCRYPTION_KEYS || "").trim();
  const entries: KeyEntry[] = [];

  if (rawRing) {
    for (const item of rawRing.split(",")) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      const sepIdx = trimmed.indexOf(":");
      if (sepIdx > 0) {
        const id = trimmed.slice(0, sepIdx).trim();
        const secret = trimmed.slice(sepIdx + 1).trim();
        if (id && secret) {
          entries.push({ id, secret });
        }
      } else {
        entries.push({ id: `v${entries.length + 1}`, secret: trimmed });
      }
    }
  }

  const singleKey = (process.env.ENCRYPTION_KEY || config.ENCRYPTION_KEY || "").trim();
  if (singleKey && !entries.some((e) => e.secret === singleKey)) {
    entries.push({ id: entries.length === 0 ? "v1" : "legacy", secret: singleKey });
  }

  if (entries.length === 0) {
    const errorMsg =
      "ENCRYPTION_KEY or ENCRYPTION_KEYS environment variable is not configured. Sensitive database credentials cannot be encrypted or decrypted.";
    log.error(errorMsg);
    throw new Error(errorMsg);
  }

  return entries;
}

function deriveScryptKey(secret: string): Buffer {
  const cached = scryptKeyCache.get(secret);
  if (cached) return cached;
  const derived = crypto.scryptSync(secret, KDF_SALT, 32);
  scryptKeyCache.set(secret, derived);
  return derived;
}

function deriveLegacyShaKey(secret: string): Buffer {
  const cached = legacyShaKeyCache.get(secret);
  if (cached) return cached;
  const derived = crypto.createHash("sha256").update(secret).digest();
  legacyShaKeyCache.set(secret, derived);
  return derived;
}

export function encrypt(text: string): string {
  if (!text) return "";
  const [activeKey] = getKeyRing();
  const key = deriveScryptKey(activeKey.secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  const tag = cipher.getAuthTag().toString("hex");
  return `${activeKey.id}:${iv.toString("hex")}.${encrypted}.${tag}`;
}

function decryptWithKey(ivHex: string, encryptedHex: string, tagHex: string, key: Buffer): string {
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Invalid AES-256-GCM IV or auth tag length");
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  let decrypted = decipher.update(encryptedHex, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

export function decrypt(cipherText: string): string {
  if (!cipherText) return "";
  const parts = cipherText.split(".");
  if (parts.length !== 3) {
    log.warn("Rejecting malformed ciphertext without 3 dot-separated GCM segments");
    return "";
  }

  const [rawFirst, encryptedHex, tagHex] = parts;
  if (!/^[0-9a-fA-F]*$/.test(encryptedHex) || !/^[0-9a-fA-F]+$/.test(tagHex)) {
    log.warn("Rejecting ciphertext with non-hex payload or auth tag");
    return "";
  }

  try {
    const ring = getKeyRing();
    const versionMatch = rawFirst.match(VERSION_PREFIX_RE);

    if (versionMatch) {
      const [, keyId, ivHex] = versionMatch;
      const ordered = [
        ...ring.filter((entry) => entry.id === keyId),
        ...ring.filter((entry) => entry.id !== keyId),
      ];
      for (const entry of ordered) {
        try {
          return decryptWithKey(ivHex, encryptedHex, tagHex, deriveScryptKey(entry.secret));
        } catch {
          // Try next key in keyring
        }
      }
      throw new Error(`No matching encryption key decrypted version "${keyId}"`);
    }

    if (!/^[0-9a-fA-F]+$/.test(rawFirst)) {
      log.warn("Rejecting ciphertext with invalid IV encoding");
      return "";
    }

    // Legacy unprefixed format (${iv}.${cipher}.${tag} with SHA-256 key derivation)
    for (const entry of ring) {
      try {
        return decryptWithKey(rawFirst, encryptedHex, tagHex, deriveLegacyShaKey(entry.secret));
      } catch {
        try {
          return decryptWithKey(rawFirst, encryptedHex, tagHex, deriveScryptKey(entry.secret));
        } catch {
          // Try next key in keyring
        }
      }
    }

    throw new Error("Failed to authenticate ciphertext against active keyring");
  } catch (err: unknown) {
    log.error("Failed to decrypt ciphertext with active encryption keyring", { error: err });
    return "";
  }
}

export function safeDecrypt(cipherText: string): string {
  try {
    return decrypt(cipherText);
  } catch {
    return "";
  }
}
