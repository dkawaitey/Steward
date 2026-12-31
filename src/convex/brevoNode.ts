"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { normalizeMessageId } from "./emailDeliveryCore";

/** One recipient as handed to Brevo, before true delivery is reported. */
interface SentEmailEntry {
  recipient: string;
  email: string;
  status: "accepted" | "failed";
  error?: string;
  messageId?: string;
}

/**
 * Email and SMS delivery through Brevo.
 *
 * Called via ctx.scheduler.runAfter from guarded mutations — like the push
 * action, it must NEVER throw, because errors in scheduled actions are
 * invisible to the caller. Instead it returns a result object describing what
 * was sent and why anything failed.
 *
 * SECURITY: `internalAction`, never a client-callable action. A public action
 * would let any caller send arbitrary email/SMS under the ministry's Brevo
 * account (and burn the sending quota).
 *
 * Keys come from the environment (platform Keys tab):
 *   BREVO_API_KEY       — account API key used for email
 *   BREVO_EMAIL_FROM    — verified sender address
 *   BREVO_SENDER_NAME   — optional display name for the From line
 *   BREVO_SMS_API_KEY   — key used for transactional SMS (falls back to the
 *                         email key, since one account-wide key works for both)
 *   BREVO_SMS_SENDER    — alphanumeric sender name, max 11 characters
 */

const BREVO_EMAIL_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const BREVO_SMS_ENDPOINT = "https://api.brevo.com/v3/transactionalSMS/sms";

/**
 * Display name on the From line.
 *
 * Brevo's own sending domain is a long subdomain
 * (`<account-id>.brevosend.com`), so without a name the recipient sees a bare
 * machine address instead of the app. Steward is the default, and
 * BREVO_SENDER_NAME overrides it (e.g. for the ministry's own verified domain).
 */
export const DEFAULT_SENDER_NAME = "Steward";

/** The name every ministry email is sent under. */
export function senderName(raw: string | null | undefined): string {
  return (raw ?? "").trim() || DEFAULT_SENDER_NAME;
}

/** Brevo caps alphanumeric sender IDs at 11 characters. */
const MAX_SENDER_LENGTH = 11;
/** Local-format numbers are assumed to belong to this country (Ghana). */
const DEFAULT_COUNTRY_CODE = "233";
/** Brevo splits longer SMS into multiple billed segments; keep reminders short. */
export const MAX_SMS_LENGTH = 300;
/** How many distinct error messages to surface back to the caller. */
const MAX_REPORTED_ERRORS = 3;

/**
 * Normalise a member's phone number into the E.164 form Brevo requires.
 * Returns null when the number can't be resolved confidently — the caller
 * counts it as skipped rather than sending to a wrong destination.
 *
 * Accepts: 0244123456, 244123456, +233244123456, 00233244123456.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const compact = raw.trim().replace(/[^\d+]/g, "");
  if (!compact) return null;
  if (compact.startsWith("+")) {
    const digits = compact.slice(1).replace(/\D/g, "");
    return digits.length >= 8 ? `+${digits}` : null;
  }
  const digits = compact.replace(/\D/g, "");
  if (digits.startsWith("00")) {
    const rest = digits.slice(2);
    return rest.length >= 8 ? `+${rest}` : null;
  }
  // Local Ghanaian formats: 0XXXXXXXXX (10) or XXXXXXXXX (9).
  if (digits.length === 10 && digits.startsWith("0")) {
    return `+${DEFAULT_COUNTRY_CODE}${digits.slice(1)}`;
  }
  if (digits.length === 9) return `+${DEFAULT_COUNTRY_CODE}${digits}`;
  // Already carries a country code but wasn't marked with "+".
  if (digits.length >= 11) return `+${digits}`;
  return null;
}

/** Brevo only accepts alphanumeric sender names of up to 11 characters. */
export function sanitizeSmsSender(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").replace(/[^A-Za-z0-9]/g, "");
  if (!cleaned) return "Steward";
  return cleaned.slice(0, MAX_SENDER_LENGTH);
}

/** Trim an SMS body to `limit` characters on a word boundary where possible. */
export function clampSms(text: string, limit = MAX_SMS_LENGTH): string {
  const normalised = text.replace(/\s+/g, " ").trim();
  if (normalised.length <= limit) return normalised;
  const cut = normalised.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

interface BrevoErrorBody {
  code?: string;
  message?: string;
}

async function readBrevoError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as BrevoErrorBody;
    return body.message || body.code || `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export const deliverMessages = internalAction({
  args: {
    emails: v.array(
      v.object({
        to: v.string(),
        toName: v.optional(v.string()),
        subject: v.string(),
        text: v.string(),
        /** Branded HTML body; the text body is always sent alongside it. */
        html: v.optional(v.string()),
        /**
         * Files to attach, as UTF-8 text (Brevo wants base64, which is encoded
         * below so callers never have to build it — a mutation runs outside
         * Node and has no Buffer).
         */
        attachments: v.optional(
          v.array(v.object({ name: v.string(), text: v.string() })),
        ),
      }),
    ),
    sms: v.array(v.object({ to: v.string(), text: v.string() })),
    /** What triggered this batch, shown in the audit delivery log. */
    source: v.optional(v.string()),
    /** Who to attribute the audit entry to. */
    actorName: v.optional(v.string()),
  },
  handler: async (ctx, { emails, sms, source, actorName }) => {
    const emailKey = process.env.BREVO_API_KEY;
    const fromEmail = process.env.BREVO_EMAIL_FROM;
    // A single account-wide Brevo key works for both products; the SMS-specific
    // key wins when one is configured.
    const smsKey = process.env.BREVO_SMS_API_KEY || emailKey;
    const smsSender = sanitizeSmsSender(process.env.BREVO_SMS_SENDER);

    const errors: string[] = [];
    const report = (message: string) => {
      console.error("[steward] deliverMessages:", message);
      if (errors.length < MAX_REPORTED_ERRORS) errors.push(message);
    };

    let emailsSent = 0;
    let emailFailed = 0;
    let smsSent = 0;
    let smsFailed = 0;
    let skipped = 0;
    const emailEntries: SentEmailEntry[] = [];

    if (emails.length > 0) {
      if (!emailKey || !fromEmail) {
        emailFailed = emails.length;
        const notConfigured =
          "Email is not configured — an Administrator needs to add BREVO_API_KEY and BREVO_EMAIL_FROM in the app Keys tab.";
        report(notConfigured);
        for (const email of emails) {
          emailEntries.push({
            recipient: email.toName?.trim() || email.to,
            email: email.to,
            status: "failed",
            error: notConfigured,
          });
        }
      } else {
        for (const email of emails) {
          try {
            const response = await fetch(BREVO_EMAIL_ENDPOINT, {
              method: "POST",
              headers: {
                "api-key": emailKey,
                "content-type": "application/json",
                accept: "application/json",
              },
              body: JSON.stringify({
                // Always named: Brevo's sending domain would otherwise show as
                // the raw `<account-id>.brevosend.com` address in the inbox.
                sender: { email: fromEmail, name: senderName(process.env.BREVO_SENDER_NAME) },
                to: [email.toName ? { email: email.to, name: email.toName } : { email: email.to }],
                subject: email.subject,
                textContent: email.text,
                htmlContent: email.html || undefined,
                attachment: email.attachments?.length
                  ? email.attachments.map((file) => ({
                      name: file.name,
                      content: Buffer.from(file.text, "utf8").toString("base64"),
                    }))
                  : undefined,
              }),
            });
            if (response.ok) {
              emailsSent++;
              const body = (await response.json().catch(() => null)) as
                | { messageId?: unknown }
                | null;
              const messageId = normalizeMessageId(body?.messageId);
              emailEntries.push({
                recipient: email.toName?.trim() || email.to,
                email: email.to,
                // Brevo accepted the message. Its delivery webhook reports
                // whether it actually reached the inbox or bounced.
                status: "accepted",
                ...(messageId ? { messageId } : {}),
              });
            } else {
              emailFailed++;
              const reason = await readBrevoError(response);
              report(`Email to ${email.to} failed: ${reason}`);
              emailEntries.push({
                recipient: email.toName?.trim() || email.to,
                email: email.to,
                status: "failed",
                error: reason.slice(0, 200),
              });
            }
          } catch (error) {
            emailFailed++;
            const reason =
              error instanceof Error ? error.message : String(error);
            report(`Email to ${email.to} failed: ${reason}`);
            emailEntries.push({
              recipient: email.toName?.trim() || email.to,
              email: email.to,
              status: "failed",
              error: reason.slice(0, 200),
            });
          }
        }
      }
    }

    // Write the per-recipient outcome to the audit delivery log. Best effort:
    // a logging problem must never turn into a failed send.
    if (emailEntries.length > 0) {
      try {
        await ctx.runMutation(internal.push.logEmailDelivery, {
          source: source?.trim() || "Email",
          actorName: actorName?.trim() || "Steward",
          entries: emailEntries,
        });
      } catch (logErr) {
        console.error("[steward] logEmailDelivery failed:", logErr);
      }
    }

    if (sms.length > 0) {
      if (!smsKey) {
        smsFailed = sms.length;
        report(
          "SMS is not configured — an Administrator needs to add BREVO_SMS_API_KEY in the app Keys tab.",
        );
      } else {
        // Brevo's SMS endpoint uses the same account API keys as the rest of
        // the v3 API, so a dedicated key that is missing the API scope (an
        // SMTP key, for example) is retried once with the account key rather
        // than failing the whole batch on a 401.
        const smsKeys = [smsKey];
        if (emailKey && emailKey !== smsKey) smsKeys.push(emailKey);

        for (const message of sms) {
          const recipient = normalizePhone(message.to);
          if (!recipient) {
            skipped++;
            continue;
          }
          const payload = JSON.stringify({
            sender: smsSender,
            recipient,
            content: clampSms(message.text),
            type: "transactional",
          });
          let delivered = false;
          let failure = "unknown error";
          for (const key of smsKeys) {
            try {
              const response = await fetch(BREVO_SMS_ENDPOINT, {
                method: "POST",
                headers: {
                  "api-key": key,
                  "content-type": "application/json",
                  accept: "application/json",
                },
                body: payload,
              });
              if (response.ok) {
                delivered = true;
                break;
              }
              failure = await readBrevoError(response);
              // Only an unauthorized key is worth retrying — credit or sender
              // problems will fail identically with the next key.
              if (response.status !== 401) break;
            } catch (error) {
              failure =
                error instanceof Error ? error.message : String(error);
              break;
            }
          }
          if (delivered) {
            smsSent++;
          } else {
            smsFailed++;
            report(`SMS to ${recipient} failed: ${failure}`);
          }
        }
      }
    }

    return { emailsSent, emailFailed, smsSent, smsFailed, skipped, errors };
  },
});
