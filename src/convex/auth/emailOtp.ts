import { Email } from "@convex-dev/auth/providers/Email";
import axios from "axios";
import { RandomReader, generateRandomString } from "@oslojs/crypto/random";

export const emailOtp = Email({
  id: "email-otp",
  maxAge: 60 * 15, // 15 minutes
  // This function can be asynchronous
  async generateVerificationToken() {
    const random: RandomReader = {
      read(bytes: Uint8Array) {
        crypto.getRandomValues(bytes);
      },
    };
    const alphabet = "0123456789";
    return generateRandomString(random, alphabet, 6);
  },
  async sendVerificationRequest({ identifier: email, token }) {
    // The Freebuff integrations gateway sends the codes when its key is set.
    // Otherwise fall back to Brevo, whose BREVO_API_KEY and BREVO_EMAIL_FROM
    // are already set on the deployment for reminders and reports.
    if (process.env.VLY_INTEGRATION_KEY) {
      try {
        await axios.post(
          freebuffEmailOtpUrl(),
          { to: email, otp: token },
          { headers: freebuffEmailOtpHeaders() },
        );
      } catch (error) {
        throw freebuffEmailOtpError(error);
      }
      return;
    }
    if (process.env.BREVO_API_KEY && process.env.BREVO_EMAIL_FROM) {
      await sendBrevoOtp(email, token);
      return;
    }
    throw new Error(
      "Email sign-in is not configured on this Convex deployment: set VLY_INTEGRATION_KEY, or BREVO_API_KEY and BREVO_EMAIL_FROM.",
    );
  },
});

// Sign-in codes are sent by the Freebuff integrations gateway, which knows
// this project by its own key: VLY_INTEGRATION_KEY, a Convex environment
// variable set when the project was created. The email's wording is fixed by
// the gateway.
function freebuffEmailOtpUrl(): string {
  const base =
    process.env.VLY_INTEGRATION_BASE_URL || "https://integrations.vly.ai";
  return `${base.replace(/\/+$/, "")}/v1/email/otp`;
}

function freebuffEmailOtpHeaders(): Record<string, string> {
  const key = process.env.VLY_INTEGRATION_KEY;
  if (!key) {
    throw new Error(
      "VLY_INTEGRATION_KEY is not set on this Convex deployment, so email sign-in cannot send codes.",
    );
  }
  return { Authorization: `Bearer ${key}` };
}

// Never stringify the whole request error: it carries the request headers.
function freebuffEmailOtpError(error: unknown): Error {
  const response = (
    error as { response?: { status?: number; data?: { error?: unknown } } }
  )?.response;
  if (response) {
    const detail =
      typeof response.data?.error === "string" ? `: ${response.data.error}` : "";
    return new Error(
      `Could not send the sign-in code (HTTP ${response.status})${detail}`,
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`Could not send the sign-in code: ${message}`);
}

const BREVO_EMAIL_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/** Brevo's display name on the From line (matches the other ministry mail). */
function brevoSenderName(): string {
  return (process.env.BREVO_SENDER_NAME ?? "").trim() || "Steward";
}

/** Send the one-time code through Brevo's transactional email API. */
async function sendBrevoOtp(email: string, token: string): Promise<void> {
  const key = process.env.BREVO_API_KEY;
  const from = process.env.BREVO_EMAIL_FROM;
  if (!key || !from) {
    throw new Error(
      "BREVO_API_KEY and BREVO_EMAIL_FROM must both be set to send sign-in codes.",
    );
  }

  let response: Response;
  try {
    response = await fetch(BREVO_EMAIL_ENDPOINT, {
      method: "POST",
      headers: {
        "api-key": key,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: from, name: brevoSenderName() },
        to: [{ email }],
        subject: `${token} is your Steward sign-in code`,
        textContent:
          `Your Steward sign-in code is ${token}.\n\n` +
          "It expires in 15 minutes. If you did not ask for this code, ignore this email.",
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not send the sign-in code: ${message}`);
  }

  if (response.ok) return;

  let detail = "";
  try {
    const body = (await response.json()) as { message?: string; code?: string };
    detail = body.message || body.code || "";
  } catch {
    /* the body was not JSON; the status alone is enough */
  }
  throw new Error(
    `Could not send the sign-in code (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
  );
}
