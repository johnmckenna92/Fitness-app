export interface ParsedEdgeFunctionError {
  status: number | null;
  code?: string;
  message: string;
  isExpectedGuard: boolean;
}

export class EdgeFunctionError extends Error {
  status: number | null;
  code?: string;
  isExpectedGuard: boolean;

  constructor(parsed: ParsedEdgeFunctionError) {
    super(parsed.message);
    this.name = "EdgeFunctionError";
    this.status = parsed.status;
    this.code = parsed.code;
    this.isExpectedGuard = parsed.isExpectedGuard;
  }
}

const FALLBACK_MESSAGE = "Something went wrong. Please try again.";
const MAINTENANCE_MESSAGE =
  "This smart feature is temporarily unavailable for maintenance. Please try again shortly.";
const RATE_LIMIT_FALLBACK_MESSAGE =
  "You have reached your daily usage limit. Please try again tomorrow.";
const FORBIDDEN_MESSAGE =
  "Your account does not currently have access to this feature.";

const FORBIDDEN_TERMS_REGEX = /\b(ai|gemini|supabase|edge\s*function)\b/gi;

function sanitiseServerMessage(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Reject raw HTML or overly technical payloads
  if (trimmed.startsWith("<") || trimmed.length > 300) {
    return null;
  }

  const cleaned = trimmed
    .replace(FORBIDDEN_TERMS_REGEX, "smart feature")
    .replace(/\s{2,}/g, " ")
    .trim();

  return cleaned.length > 0 ? cleaned : null;
}

export async function parseEdgeFunctionError(
  error: any
): Promise<ParsedEdgeFunctionError> {
  const rawStatus = error?.context?.status;
  const status = typeof rawStatus === "number" ? rawStatus : null;

  let parsedBody: any = null;
  let rawText = "";
  const ctx = error?.context;

  if (ctx) {
    const readable = typeof ctx.clone === "function" ? ctx.clone() : ctx;
    if (typeof readable.json === "function") {
      try {
        parsedBody = await readable.json();
      } catch {
        if (typeof ctx.text === "function") {
          try {
            rawText = await ctx.text();
          } catch {
            // Ignore body read errors
          }
        }
      }
    } else if (typeof ctx.text === "function") {
      try {
        rawText = await ctx.text();
        if (rawText) {
          try {
            parsedBody = JSON.parse(rawText);
          } catch {
            // Plain text response
          }
        }
      } catch {
        // Ignore body read errors
      }
    }
  }

  const serverMessageRaw =
    typeof parsedBody?.error === "string"
      ? parsedBody.error
      : typeof parsedBody?.message === "string"
        ? parsedBody.message
        : rawText;

  const serverCode =
    typeof parsedBody?.code === "string" && parsedBody.code.trim().length > 0
      ? parsedBody.code.trim()
      : undefined;

  if (status === 503) {
    return {
      status,
      code: serverCode,
      message: MAINTENANCE_MESSAGE,
      isExpectedGuard: true,
    };
  }

  if (status === 429) {
    const sanitised =
      typeof serverMessageRaw === "string"
        ? sanitiseServerMessage(serverMessageRaw)
        : null;
    return {
      status,
      message: sanitised ?? RATE_LIMIT_FALLBACK_MESSAGE,
      isExpectedGuard: true,
    };
  }

  if (status === 403) {
    return {
      status,
      message: FORBIDDEN_MESSAGE,
      isExpectedGuard: true,
    };
  }

  return {
    status,
    message: FALLBACK_MESSAGE,
    isExpectedGuard: false,
  };
}
