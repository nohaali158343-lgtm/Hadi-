import {
  CATEGORIES, COLORS, LIMITS, json, fail, readJson, sameOrigin, clean, spamCheck,
  ipHash, rateLimited, recordEvent, dbMissing,
} from "../_lib/util.js";

const PAGE = 24;

// GET /api/messages?category=&q=&offset=&limit=
export async function onRequestGet({ request, env }) {
  if (dbMissing(env)) return fail("قاعدة البيانات غير متصلة.", 503);
  const url = new URL(request.url);
  const category = url.searchParams.get("category") || "";
  const q = clean(url.searchParams.get("q") || "").slice(0, 60);
  const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
  const limit = Math.min(60, Math.max(1, parseInt(url.searchParams.get("limit") || String(PAGE), 10) || PAGE));

  const where = ["status = 'published'"];
  const args = [];
  if (CATEGORIES.includes(category)) { where.push("category = ?"); args.push(category); }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    where.push("(name LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  const w = where.join(" AND ");

  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM messages WHERE ${w}`).bind(...args).first();
  const { results } = await env.DB.prepare(
    `SELECT id, name, title, body, category, color, likes, is_sample, created_at
       FROM messages WHERE ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
  ).bind(...args, limit, offset).all();

  // عدّاد عام للرسائل الحقيقية (غير التجريبية) والكلّية
  const stats = await env.DB.prepare(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN is_sample = 0 THEN 1 ELSE 0 END) AS real FROM messages WHERE status = 'published'"
  ).first();

  return json({
    ok: true,
    items: results,
    total: totalRow?.n || 0,
    hasMore: offset + results.length < (totalRow?.n || 0),
    stats: { total: stats?.total || 0, real: stats?.real || 0 },
  });
}

// POST /api/messages
export async function onRequestPost({ request, env }) {
  if (dbMissing(env)) return fail("قاعدة البيانات غير متصلة.", 503);
  if (!sameOrigin(request)) return fail("طلب غير مسموح.", 403);

  const { data, error } = await readJson(request);
  if (error) return fail(error);

  // فخ للروبوتات: حقل مخفي يجب أن يبقى فارغًا + زمن كتابة معقول
  if (data.website) return json({ ok: true, id: 0 }); // نتظاهر بالنجاح
  const spent = Number(data.t) || 0;
  if (spent && spent < 3000) return fail("تمهّل قليلًا ثم أعد المحاولة.", 429);

  const name = clean(data.name);
  const title = clean(data.title);
  const body = clean(data.body, { multiline: true });
  const category = String(data.category || "");
  const color = String(data.color || "ivory");

  const bad = (v, [min, max]) => v.length < min || v.length > max;
  if (bad(name, LIMITS.name)) return fail(`الاسم يجب أن يكون بين ${LIMITS.name[0]} و${LIMITS.name[1]} حرفًا.`);
  if (bad(title, LIMITS.title)) return fail(`العنوان يجب أن يكون بين ${LIMITS.title[0]} و${LIMITS.title[1]} حرفًا.`);
  if (bad(body, LIMITS.body)) return fail(`نص الرسالة يجب أن يكون بين ${LIMITS.body[0]} و${LIMITS.body[1]} حرف.`);
  if (!CATEGORIES.includes(category)) return fail("اختر تصنيفًا صحيحًا للرسالة.");
  if (!COLORS.includes(color)) return fail("لون البطاقة غير صالح.");

  const spam = spamCheck(name, title, body);
  if (spam) return fail(spam);

  const hash = await ipHash(request, env);
  if (await rateLimited(env, hash, "msg", 3, 10 * 60 * 1000) || await rateLimited(env, hash, "msg", 12, 24 * 3600 * 1000)) {
    return fail("وصلتَ للحد المسموح من الرسائل مؤقتًا. جرّب بعد قليل.", 429);
  }
  // منع تكرار نفس النص
  const dup = await env.DB.prepare("SELECT id FROM messages WHERE body = ? LIMIT 1").bind(body).first();
  if (dup) return fail("هذه الرسالة منشورة من قبل.");

  const status = String(env.MODERATE_MESSAGES || "").toLowerCase() === "true" ? "pending" : "published";
  const now = Date.now();
  const res = await env.DB.prepare(
    `INSERT INTO messages (name, title, body, category, color, status, is_sample, likes, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
  ).bind(name, title, body, category, color, status, hash, now).run();
  await recordEvent(env, hash, "msg");

  return json({
    ok: true,
    status,
    message: {
      id: res.meta?.last_row_id, name, title, body, category, color,
      likes: 0, is_sample: 0, created_at: now,
    },
  }, 201);
}
