// أدوات مشتركة لواجهة API — أثَر
export const CATEGORIES = ["love", "proud", "quote", "wish", "advice", "thought"];
export const COLORS = ["ivory", "gold", "emerald", "navy", "ruby", "lapis"];
export const SUGGESTION_TYPES = ["word", "question", "idea"];

export const LIMITS = {
  name: [2, 40],
  title: [2, 80],
  body: [10, 600],
  suggestion: [5, 500],
  maxBodyBytes: 6000,
};

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

export const fail = (message, status = 400) => json({ ok: false, error: message }, status);

/** يقرأ جسم JSON بحدّ أقصى للحجم */
export async function readJson(request) {
  const ct = request.headers.get("content-type") || "";
  if (!ct.includes("application/json")) return { error: "نوع الطلب غير مدعوم." };
  const text = await request.text();
  if (text.length > LIMITS.maxBodyBytes) return { error: "حجم الطلب أكبر من المسموح." };
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) return { error: "بيانات غير صالحة." };
    return { data };
  } catch {
    return { error: "بيانات غير صالحة." };
  }
}

/** يمنع الطلبات القادمة من مواقع أخرى (حماية CSRF أساسية) */
export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true; // طلبات بلا Origin (أدوات سطر الأوامر) تمر لكنها تخضع لحدود المعدّل
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ipHash(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  return (await sha256(`${ip}|${env.HASH_SALT || "athar-salt"}`)).slice(0, 32);
}

/** تنظيف النص: إزالة محارف التحكم وتوحيد المسافات */
export function clean(value, { multiline = false } = {}) {
  let s = String(value ?? "");
  s = s.normalize("NFC");
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "");
  s = s.replace(/<[^>]*>/g, ""); // إزالة أي وسوم HTML
  if (multiline) {
    s = s.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  } else {
    s = s.replace(/\s+/g, " ");
  }
  return s.trim();
}

const URL_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|ru|cn|xyz|info|co|me|ly|sa|ae|eg)\b|t\.me\/|@[a-z0-9_]{3,})/i;
const FLOOD_RE = /(.)\1{9,}/u; // حرف يتكرر ١٠ مرات أو أكثر
const WORD_FLOOD_RE = /(\S+)(\s+\1){5,}/u; // كلمة تتكرر ٦ مرات متتالية

/** يعيد رسالة خطأ إن بدا النص مزعجًا */
export function spamCheck(...fields) {
  for (const f of fields) {
    if (URL_RE.test(f)) return "لا يُسمح بالروابط أو عناوين المواقع في الرسائل.";
    if (FLOOD_RE.test(f) || WORD_FLOOD_RE.test(f)) return "يبدو أن النص يحتوي على تكرار مفرط.";
  }
  const letters = fields.join(" ").match(/[\u0600-\u06FFa-zA-Z]/g) || [];
  if (letters.length < 3) return "اكتب كلمات حقيقية من فضلك.";
  return null;
}

/** حدّ المعدّل: عدد الأحداث من نفس العنوان خلال فترة معينة */
export async function rateLimited(env, hash, kind, max, windowMs) {
  const since = Date.now() - windowMs;
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM rate_events WHERE ip_hash = ? AND kind = ? AND created_at > ?"
  ).bind(hash, kind, since).first();
  return (row?.n || 0) >= max;
}

export async function recordEvent(env, hash, kind) {
  await env.DB.prepare("INSERT INTO rate_events (ip_hash, kind, created_at) VALUES (?, ?, ?)")
    .bind(hash, kind, Date.now()).run();
  // تنظيف عرضي للأحداث القديمة (أكثر من يومين)
  if (Math.random() < 0.05) {
    await env.DB.prepare("DELETE FROM rate_events WHERE created_at < ?")
      .bind(Date.now() - 2 * 86400000).run();
  }
}

/** مقارنة ثابتة الزمن للرمز السري */
export function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export function isAdmin(request, env) {
  const token = env.ADMIN_TOKEN;
  if (!token || token.length < 12) return false;
  const auth = request.headers.get("authorization") || "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  return given.length > 0 && safeEqual(given, token);
}

export function dbMissing(env) {
  return !env.DB;
}
