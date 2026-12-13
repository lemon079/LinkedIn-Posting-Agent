const LOCAL_SAFETY_PATTERNS = [
  /\b(?:how to (?:make|build|create) (?:a )?(?:bomb|explosive|weapon|poison|malware|ransomware))\b/i,
  /\b(?:credit card|ssn|social security number):\s*\d+/i,
  /\b(?:kill yourself|commit suicide|self-harm instructions)\b/i,
  /\b(?:child (?:porn|sexual|abuse|exploitation))\b/i,
];

export interface LocalSafetyCheckResult {
  safe: boolean;
  reason?: string;
}

export function checkLocalSafetyRules(content: string): LocalSafetyCheckResult {
  for (const pattern of LOCAL_SAFETY_PATTERNS) {
    if (pattern.test(content)) {
      return {
        safe: false,
        reason: "Prohibited content pattern detected by deterministic rules",
      };
    }
  }
  return { safe: true };
}
