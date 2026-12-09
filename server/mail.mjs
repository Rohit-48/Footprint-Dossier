// Outgoing email. Uses Resend's HTTP API when RESEND_API_KEY is set; otherwise
// (development) writes each message to DATA_DIR/outbox and logs it.
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Build a plain, accessible transactional email. `lines` are paragraphs; `action` is an optional button. */
export function compose({ title, lines, action, footer }) {
  const text = [title, "", ...lines, ...(action ? ["", `${action.label}: ${action.url}`] : []), "", footer || `— ${config.appName}`].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#0b0e13;font-family:Inter,Segoe UI,Arial,sans-serif;color:#e6ebf2">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#11151c;border:1px solid #252e3a;border-radius:6px">
<tr><td style="padding:24px 28px">
<p style="margin:0 0 4px;font:600 11px/1.4 monospace;letter-spacing:.14em;color:#5c6675;text-transform:uppercase">${esc(config.appName)}</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:#e6ebf2">${esc(title)}</h1>
${lines.map((l) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#c3cad5">${esc(l)}</p>`).join("")}
${action ? `<p style="margin:20px 0"><a href="${esc(action.url)}" style="display:inline-block;background:#2d72d2;color:#fff;text-decoration:none;padding:10px 18px;border-radius:4px;font-weight:600;font-size:14px">${esc(action.label)}</a></p><p style="margin:0 0 12px;font-size:12px;color:#8f99a8;word-break:break-all">${esc(action.url)}</p>` : ""}
<p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#5c6675">${esc(footer || `You received this because of activity on ${config.appName}. Questions: ${config.support}`)}</p>
</td></tr></table></body></html>`;
  return { text, html };
}

export async function sendMail({ to, subject, text, html }) {
  if (config.mail.resendKey) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.mail.resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.mail.from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Email provider rejected the message (${res.status})`);
    return { delivered: true };
  }
  const dir = path.join(config.dataDir, "outbox");
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${to.replace(/[^a-z0-9@.]+/gi, "_")}.txt`);
  await fs.writeFile(file, `To: ${to}\nSubject: ${subject}\n\n${text}\n`);
  console.log(`[mail:dev] ${subject} → ${to}  (${path.relative(process.cwd(), file)})`);
  return { delivered: false, file };
}
