import dns from "dns/promises";
import net from "net";

const BLOCKED_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "metadata",
]);

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

export interface UrlValidationOptions {
  allowLocal?: boolean;
}

export interface UrlValidationResult {
  isValid: boolean;
  error?: string;
  sanitizedUrl?: string;
}

function validateIpv4Octets(
  a: number,
  b: number,
  c: number,
  d: number,
  allowLocal: boolean
): string | null {
  if (a > 255 || b > 255 || c > 255 || d > 255 || a < 0 || b < 0 || c < 0 || d < 0) {
    return "Invalid IP address.";
  }

  if (a === 0) {
    return "Access to 0.0.0.0/8 network is forbidden.";
  }

  if (a === 127) {
    return allowLocal
      ? null
      : "Access to loopback IP addresses (127.0.0.0/8) is forbidden in non-local environments.";
  }

  if (a === 10) {
    return "Access to private IP range (10.0.0.0/8) is forbidden.";
  }

  if (a === 100 && b >= 64 && b <= 127) {
    return "Access to carrier-grade NAT IP range (100.64.0.0/10) is forbidden.";
  }

  if (a === 169 && b === 254) {
    return "Access to link-local IP addresses (169.254.0.0/16) is forbidden.";
  }

  if (a === 172 && b >= 16 && b <= 31) {
    return "Access to private IP range (172.16.0.0/12) is forbidden.";
  }

  if (a === 192 && b === 168) {
    return "Access to private IP range (192.168.0.0/16) is forbidden.";
  }

  if (a === 192 && b === 0 && (c === 0 || c === 2)) {
    return "Access to reserved IP range (192.0.0.0/24 or TEST-NET) is forbidden.";
  }

  if (a === 198 && (b === 18 || b === 19)) {
    return "Access to benchmark IP range (198.18.0.0/15) is forbidden.";
  }

  if (a >= 224) {
    return "Access to multicast or reserved IPv4 range (224.0.0.0/4+) is forbidden.";
  }

  return null;
}

function expandIpv6Groups(raw: string): number[] | null {
  const withoutZone = raw.split("%")[0].toLowerCase();

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:169.254.169.254) into two 16-bit groups
  let normalized = withoutZone;
  const v4TailMatch = normalized.match(/^(.*):(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4TailMatch) {
    const [, prefix, o1, o2, o3, o4] = v4TailMatch;
    const octets = [o1, o2, o3, o4].map((x) => parseInt(x, 10));
    if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${prefix}:${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split("::");
  if (doubleColonParts.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const nums: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      nums.push(parseInt(token, 16));
    }
    return nums;
  };

  if (doubleColonParts.length === 1) {
    const groups = parsePart(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parsePart(doubleColonParts[0]);
  const right = parsePart(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function validateIpAddress(ip: string, allowLocal: boolean): string | null {
  const clean = ip.trim().replace(/^\[|\]$/g, "").toLowerCase();

  const ipv4Match = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    return validateIpv4Octets(
      parseInt(ipv4Match[1], 10),
      parseInt(ipv4Match[2], 10),
      parseInt(ipv4Match[3], 10),
      parseInt(ipv4Match[4], 10),
      allowLocal
    );
  }

  if (clean.includes(":")) {
    const groups = expandIpv6Groups(clean);
    if (!groups) {
      return "Malformed IPv6 address.";
    }

    const allZero = groups.every((g) => g === 0);
    if (allZero) {
      return "Access to unspecified IPv6 address (::) is forbidden.";
    }

    const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isLoopback) {
      return allowLocal
        ? null
        : "Access to loopback IPv6 address is blocked in non-local environments.";
    }

    // IPv4-mapped IPv6 (::ffff:0:0/96) and IPv4-compatible IPv6 (::0:0/96)
    const firstFiveZero = groups.slice(0, 5).every((g) => g === 0);
    if (firstFiveZero && (groups[5] === 0xffff || groups[5] === 0)) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      const d = groups[7] & 0xff;
      const v4Err = validateIpv4Octets(a, b, c, d, allowLocal);
      return v4Err ? `IPv4-mapped IPv6 blocked: ${v4Err}` : null;
    }

    // NAT64 well-known prefix (64:ff9b::/96)
    if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      const d = groups[7] & 0xff;
      const v4Err = validateIpv4Octets(a, b, c, d, allowLocal);
      return v4Err ? `NAT64 IPv6 blocked: ${v4Err}` : null;
    }

    // Unique Local Addresses (fc00::/7 -> 0xfc00..0xfdff)
    if ((groups[0] & 0xfe00) === 0xfc00) {
      return "Access to unique-local IPv6 addresses (fc00::/7) is forbidden.";
    }

    // Link-local (fe80::/10 -> 0xfe80..0xfebf) and deprecated site-local (fec0::/10)
    if ((groups[0] & 0xffc0) === 0xfe80 || (groups[0] & 0xffc0) === 0xfec0) {
      return "Access to link-local IPv6 addresses (fe80::/10) is forbidden.";
    }

    // Multicast (ff00::/8)
    if ((groups[0] & 0xff00) === 0xff00) {
      return "Access to multicast IPv6 addresses is forbidden.";
    }
  }

  return null;
}

export function validateSafeUrl(
  rawUrl: string,
  options?: UrlValidationOptions
): UrlValidationResult {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { isValid: false, error: "Missing or invalid URL string." };
  }

  const trimmed = rawUrl.trim();

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { isValid: false, error: "Malformed URL." };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      isValid: false,
      error: `Disallowed protocol "${parsed.protocol}". Only HTTP and HTTPS are permitted.`,
    };
  }

  if (parsed.username || parsed.password) {
    return { isValid: false, error: "Embedded credentials in URL are not allowed." };
  }

  const allowLocal =
    options?.allowLocal !== undefined
      ? options.allowLocal
      : process.env.NODE_ENV !== "production";

  const rawHostname = parsed.hostname.toLowerCase();
  const hostname = rawHostname.replace(/^\[|\]$/g, "");

  if (
    BLOCKED_HOSTS.has(hostname) ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".local")
  ) {
    return { isValid: false, error: `Access to host "${rawHostname}" is blocked for security.` };
  }

  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    if (!allowLocal) {
      return {
        isValid: false,
        error: "Access to localhost is blocked in non-local environments.",
      };
    }
    return buildSanitizedResult(parsed);
  }

  const ipErr = validateIpAddress(hostname, allowLocal);
  if (ipErr) {
    return { isValid: false, error: ipErr };
  }

  if (parsed.port) {
    const portNum = parseInt(parsed.port, 10);
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      return { isValid: false, error: "Invalid port number." };
    }
  }

  return buildSanitizedResult(parsed);
}

/**
 * Validates URL syntax/IP rules AND resolves DNS records to block DNS rebinding
 * to private, loopback, link-local, or CGNAT addresses.
 */
export async function validateSafeUrlWithDns(
  rawUrl: string,
  options?: UrlValidationOptions
): Promise<UrlValidationResult> {
  const staticResult = validateSafeUrl(rawUrl, options);
  if (!staticResult.isValid || !staticResult.sanitizedUrl) {
    return staticResult;
  }

  const allowLocal =
    options?.allowLocal !== undefined
      ? options.allowLocal
      : process.env.NODE_ENV !== "production";

  const parsed = new URL(staticResult.sanitizedUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();

  // If already a literal IP or explicitly allowed localhost, static validation suffices
  if (net.isIP(hostname) !== 0 || (allowLocal && (hostname === "localhost" || hostname.endsWith(".localhost")))) {
    return staticResult;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) {
      return { isValid: false, error: `Unable to resolve host "${hostname}".` };
    }
    for (const record of records) {
      const resolvedErr = validateIpAddress(record.address, allowLocal);
      if (resolvedErr) {
        return {
          isValid: false,
          error: `Resolved address for "${hostname}" is forbidden: ${resolvedErr}`,
        };
      }
    }
    return staticResult;
  } catch {
    return { isValid: false, error: `DNS lookup failed for host "${hostname}".` };
  }
}

function buildSanitizedResult(parsed: URL): UrlValidationResult {
  const sanitized = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
  return { isValid: true, sanitizedUrl: sanitized };
}
