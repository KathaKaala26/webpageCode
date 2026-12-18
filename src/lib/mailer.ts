import { Resend } from "resend";

let warned = false;

// Switched from nodemailer+Gmail SMTP to Resend's HTTP API after SMTP proved unreliable in
// production: Cloudflare Workers' TCP-socket-backed node:net/node:tls occasionally failed to
// reach smtp.gmail.com with "proxy request failed, cannot connect to the specified address" —
// intermittent, not fixable in app code. Resend's SDK sends over plain fetch, which Workers
// supports natively, so there's no raw-socket step to fail.
function client(): Resend | null {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (!warned) {
      console.warn("[mailer] RESEND_API_KEY not set — enquiry notification emails are disabled.");
      warned = true;
    }
    return null;
  }
  return new Resend(key);
}

/** Emails the configured business inbox about a new enquiry. No-ops (logs once) if mail isn't configured. */
export async function sendEnquiryNotification({
  name,
  email,
  message,
  page,
}: {
  name: string;
  email: string;
  message: string;
  page: string | null;
}): Promise<void> {
  const resend = client();
  if (!resend) return;

  const to = process.env.CONTACT_NOTIFY_EMAIL;
  if (!to) {
    if (!warned) {
      console.warn("[mailer] CONTACT_NOTIFY_EMAIL not set — enquiry notification emails are disabled.");
      warned = true;
    }
    return;
  }

  // onboarding@resend.dev is Resend's shared test sender — usable with no domain verification,
  // but it can only deliver to the email address the Resend account itself was signed up with.
  // Verify a real domain (see https://resend.com/docs/add-a-domain) to send from
  // e.g. no-reply@kathakaala.com and/or to other recipients.
  const { error } = await resend.emails.send({
    from: "Katha & Kaala website <onboarding@resend.dev>",
    to,
    replyTo: email,
    subject: `New enquiry from ${name}${page ? ` (${page})` : ""}`,
    text: `Name: ${name}\nEmail: ${email}\nPage: ${page ?? "—"}\n\n${message}`,
  });
  if (error) throw new Error(`Resend send failed: ${error.message}`);
}
