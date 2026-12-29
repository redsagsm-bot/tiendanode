'use strict';
// Cliente mínimo de Resend (HTTPS, sin dependencias). POST /emails con fetch.
const DEFAULT_API = 'https://api.resend.com';

function apiBase() {
  // Solo en pruebas: apunta al mock HTTP. En producción siempre api.resend.com.
  if (process.env.NODE_ENV === 'test') {
    const u = String(process.env.RESEND_API_URL || '').trim().replace(/\/+$/, '');
    if (u) return u;
  }
  return DEFAULT_API;
}

function addr(s) { const m = /<([^>]+)>/.exec(s || ''); return (m ? m[1] : String(s || '')).trim(); }

function toBase64(content) {
  if (Buffer.isBuffer(content)) return content.toString('base64');
  if (content instanceof Uint8Array) return Buffer.from(content).toString('base64');
  return String(content || '');
}

function attachmentPayload(a) {
  const out = { filename: String(a.filename || 'adjunto') };
  if (a.path) out.path = String(a.path);
  else out.content = toBase64(a.content);
  const cid = a.contentId || a.content_id;
  if (cid) out.content_id = String(cid);
  const ct = a.contentType || a.content_type;
  if (ct) out.content_type = String(ct);
  return out;
}

async function sendMail(cfg, msg) {
  if (!cfg || !cfg.apiKey) throw new Error('Resend: falta RESEND_API_KEY');
  const from = String(cfg.from || '').trim();
  if (!from) throw new Error('Resend: define RESEND_FROM o SMTP_FROM');
  const to = String(msg.to || '').trim();
  if (!to) throw new Error('Resend: falta destinatario');
  const payload = {
    from,
    to: [to.includes('<') ? addr(to) : to],
    subject: String(msg.subject || ''),
    text: String(msg.text || ''),
  };
  if (msg.html) payload.html = String(msg.html);
  if (Array.isArray(msg.attachments) && msg.attachments.length) {
    payload.attachments = msg.attachments.map(attachmentPayload);
  }
  const r = await fetch(apiBase() + '/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + cfg.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = (j && (j.message || j.error || j.name)) || ('error ' + r.status);
    throw new Error('Resend: ' + String(detail).slice(0, 300));
  }
  return true;
}

module.exports = { sendMail };
