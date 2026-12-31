import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { auth } from "./auth";
import { normalizeMessageId } from "./emailDeliveryCore";

const http = httpRouter();

// --- Convex Auth routes ---
auth.addHttpRoutes(http);

/**
 * Brevo transactional delivery webhook.
 *
 * Brevo reports delivered, deferred, bounced and blocked messages here. The
 * route is authenticated with BREVO_WEBHOOK_SECRET (set in the Convex
 * dashboard): pass it as `?token=…`, an `x-brevo-webhook-token` header, or a
 * Brevo bearer token (`Authorization: Bearer …`). Each event is matched to the
 * message id returned when the email was sent, then the delivery log entry is
 * updated to the true outcome.
 */
http.route({
  path: "/brevo-webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.BREVO_WEBHOOK_SECRET;
    if (!secret) {
      return new Response("Brevo webhook secret is not configured.", {
        status: 503,
      });
    }

    const url = new URL(request.url);
    const bearer = request.headers
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim();
    const token =
      url.searchParams.get("token") ??
      request.headers.get("x-brevo-webhook-token") ??
      bearer ??
      "";
    if (token !== secret) {
      return new Response("Unauthorized", { status: 401 });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    const events = Array.isArray(payload) ? payload : [payload];
    let matched = 0;
    let ignored = 0;
    for (const raw of events) {
      if (!raw || typeof raw !== "object") {
        ignored++;
        continue;
      }
      const event = raw as Record<string, unknown>;
      const name = typeof event.event === "string" ? event.event : "";
      const messageId = normalizeMessageId(
        event["message-id"] ?? event.messageId ?? event["message_id"],
      );
      if (!name || !messageId) {
        ignored++;
        continue;
      }
      const result = await ctx.runMutation(
        internal.push.applyEmailDeliveryEvent,
        {
          messageId,
          event: name,
          ...(typeof event.email === "string" ? { email: event.email } : {}),
          ...(typeof event.reason === "string"
            ? { reason: event.reason.slice(0, 200) }
            : {}),
          ...(typeof event.ts_event === "number"
            ? { at: event.ts_event * 1000 }
            : {}),
        },
      );
      if (result?.matched) matched++;
      else ignored++;
    }

    return new Response(JSON.stringify({ ok: true, matched, ignored }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }),
});

export default http;
