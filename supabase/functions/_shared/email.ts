const RESEND_API_URL = "https://api.resend.com/emails";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function escapeHtml(value: unknown): string {
  const str = typeof value === "string" ? value : String(value ?? "");
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

export function sanitiseHeaderText(value: unknown, maxLength = 160): string {
  const str = typeof value === "string" ? value : String(value ?? "");
  return str
    .replace(/[\r\n\0\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function validateEmailAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254) return null;
  if (/[\r\n\0\s<>,;]/.test(trimmed)) return null;
  if (!EMAIL_REGEX.test(trimmed)) return null;
  return trimmed;
}

export interface BrandedEmailOptions {
  preheader: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}

export function renderBrandedEmail(options: BrandedEmailOptions): {
  html: string;
  text: string;
} {
  const safePreheader = escapeHtml(sanitiseHeaderText(options.preheader, 160));
  const safeHeading = escapeHtml(sanitiseHeaderText(options.heading, 140));
  const safeFooterNote = options.footerNote
    ? escapeHtml(options.footerNote)
    : "MacroStack · UK Nutrition & Coaching Platform";

  let ctaBlock = "";
  if (options.ctaLabel && options.ctaUrl && options.ctaUrl.startsWith("https://")) {
    const safeLabel = escapeHtml(sanitiseHeaderText(options.ctaLabel, 60));
    const safeUrl = escapeHtml(options.ctaUrl.trim());
    ctaBlock = `
      <tr>
        <td style="padding: 8px 0 24px 0;">
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#059669;color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:10px;">
            ${safeLabel}
          </a>
        </td>
      </tr>
    `;
  }

  const html = `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:20px 28px;border-bottom:1px solid #262626;background-color:#09090B;">
              <a href="https://macrostack.co.uk" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-block;">
                <img
                  src="https://macrostack.co.uk/brand/macrostack-email-logo.png?v=2"
                  alt="MacroStack"
                  width="160"
                  height="36"
                  style="display:block;border:0;outline:none;text-decoration:none;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;line-height:36px;"
                />
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 12px 28px;">
              <h1 style="margin:0 0 16px 0;font-size:20px;line-height:28px;font-weight:700;color:#0f172a;">
                ${safeHeading}
              </h1>
              <div style="font-size:14px;line-height:22px;color:#334155;">
                ${options.bodyHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                ${ctaBlock}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 24px 28px;border-top:1px solid #e2e8f0;background-color:#f8fafc;">
              <p style="margin:0;font-size:12px;line-height:18px;color:#64748b;">
                ${safeFooterNote}
              </p>
              <p style="margin:6px 0 0 0;font-size:12px;line-height:18px;color:#64748b;">
                Need help? Contact <a href="mailto:support@macrostack.co.uk" style="color:#059669;text-decoration:none;">support@macrostack.co.uk</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  const plainBody = options.bodyHtml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h1|h2|h3)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#96;/g, "`")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const textParts = [
    "MacroStack",
    "",
    sanitiseHeaderText(options.heading, 140),
    "",
    plainBody,
  ];
  if (options.ctaLabel && options.ctaUrl) {
    textParts.push("", `${sanitiseHeaderText(options.ctaLabel, 60)}: ${options.ctaUrl}`);
  }
  textParts.push("", "---", options.footerNote || "MacroStack · UK Nutrition & Coaching Platform");

  return { html, text: textParts.join("\n") };
}

export interface SendTransactionalEmailInput {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
}

export interface SendTransactionalEmailResult {
  ok: boolean;
  skipped?: boolean;
  id?: string;
  error?: string;
}

export async function sendTransactionalEmail(
  input: SendTransactionalEmailInput
): Promise<SendTransactionalEmailResult> {
  const apiKey = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!apiKey) {
    console.warn("[email] RESEND_API_KEY not configured; skipping email dispatch.");
    return { ok: false, skipped: true };
  }

  const toEmail = validateEmailAddress(input.to);
  if (!toEmail) {
    return { ok: false, error: "Invalid recipient email address." };
  }

  const cleanSubject = sanitiseHeaderText(input.subject, 160);
  if (!cleanSubject) {
    return { ok: false, error: "Email subject is required." };
  }

  const cleanFrom = sanitiseHeaderText(
    input.from || "MacroStack <noreply@macrostack.co.uk>",
    160
  );

  let cleanReplyTo: string | undefined;
  if (input.replyTo) {
    const validatedReplyTo = validateEmailAddress(input.replyTo);
    if (validatedReplyTo) {
      cleanReplyTo = validatedReplyTo;
    }
  }

  try {
    const res = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cleanFrom,
        to: [toEmail],
        subject: cleanSubject,
        html: input.html,
        ...(input.text ? { text: input.text } : {}),
        ...(cleanReplyTo ? { reply_to: cleanReplyTo } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      console.error("[email] Resend API returned non-OK status:", res.status);
      return { ok: false, error: "Unable to send email right now." };
    }

    const data = (await res.json().catch(() => null)) as { id?: string } | null;
    return { ok: true, id: data?.id };
  } catch (err) {
    console.error("[email] Email dispatch failed:", err instanceof Error ? err.message : "unknown");
    return { ok: false, error: "Unable to send email right now." };
  }
}

export async function sendAdminSecurityAlertEmail(params: {
  actionLabel: string;
  actorAdminId: string;
  summaryLines: string[];
}): Promise<void> {
  const alertTo = validateEmailAddress(Deno.env.get("ADMIN_SECURITY_ALERT_EMAIL"));
  if (!alertTo) {
    console.info(
      `[security-alert] ADMIN_SECURITY_ALERT_EMAIL not configured; skipping alert for ${params.actionLabel}.`
    );
    return;
  }

  const ukTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date());

  const safeAction = escapeHtml(sanitiseHeaderText(params.actionLabel, 120));
  const safeActor = escapeHtml(sanitiseHeaderText(params.actorAdminId, 64));
  const safeLines = params.summaryLines
    .map((line) => `<li style="margin:0 0 6px 0;">${escapeHtml(line)}</li>`)
    .join("");

  const { html, text } = renderBrandedEmail({
    preheader: `Security alert: ${params.actionLabel}`,
    heading: `Admin Security Alert: ${params.actionLabel}`,
    bodyHtml: `
      <p style="margin:0 0 12px 0;">A high-impact administrative action was executed on MacroStack.</p>
      <ul style="margin:0 0 14px 18px;padding:0;">
        <li style="margin:0 0 6px 0;"><strong>Action:</strong> ${safeAction}</li>
        <li style="margin:0 0 6px 0;"><strong>Timestamp (UK):</strong> ${escapeHtml(ukTime)}</li>
        <li style="margin:0 0 6px 0;"><strong>Admin Actor ID:</strong> ${safeActor}</li>
        ${safeLines}
      </ul>
      <p style="margin:0;color:#64748b;font-size:12px;">
        If you did not authorise this action, review the Super-Admin Audit Log immediately.
      </p>
    `,
    ctaLabel: "Open Admin Portal",
    ctaUrl: "https://macrostack.co.uk/admin",
    footerNote: "MacroStack Security · Automated out-of-band governance alert.",
  });

  const res = await sendTransactionalEmail({
    to: alertTo,
    from: "MacroStack Security <noreply@macrostack.co.uk>",
    subject: `[MacroStack Security] ${sanitiseHeaderText(params.actionLabel, 100)}`,
    html,
    text,
  });

  if (!res.ok && !res.skipped) {
    console.warn("[security-alert] Failed to send admin security alert:", res.error);
  }
}
