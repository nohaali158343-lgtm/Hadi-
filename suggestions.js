import {
  SUGGESTION_TYPES, LIMITS, json, fail, readJson, sameOrigin, clean, spamCheck,
  ipHash, rateLimited, recordEvent, dbMissing,
} from "../_lib/util.js";

// GET /api/suggestions — الاقتراحات التي تمت الموافقة عليها فقط
export async function onRequestGet({ env }) {
  if (dbMissing(env)) return fail("قاعدة البيانات غير متصلة.", 503);
  const { results } = await env.DB.prepare(
    "SELECT id, type, name, content, created_at FROM suggestions WHERE status = 'approved' ORDER BY created_at DESC LIMIT 30"
  ).all();
  return json({ ok: true, items: results });
}

// POST /api/suggestions — تُحفظ بحالة «قيد المراجعة»
export async function onRequestPost({ request, env }) {
  if (dbMissing(env)) return fail("قاعدة البيانات غير متصلة.", 503);
  if (!sameOrigin(request)) return fail("طلب غير مسموح.", 403);
  const { data, error } = await readJson(request);
  if (error) return fail(error);
  if (data.website) return json({ ok: true });
  const spent = Number(data.t) || 0;
  if (spent && spent < 2500) return fail("تمهّل قليلًا ثم أعد المحاولة.", 429);

  const type = String(data.type || "");
  const name = clean(data.name).slice(0, LIMITS.name[1]);
  const content = clean(data.content, { multiline: true });
  if (!SUGGESTION_TYPES.includes(type)) return fail("اختر نوع الاقتراح.");
  if (content.length < LIMITS.suggestion[0] || content.length > LIMITS.suggestion[1]) {
    return fail(`نص الاقتراح يجب أن يكون بين ${LIMITS.suggestion[0]} و${LIMITS.suggestion[1]} حرف.`);
  }
  const spam = spamCheck(name, content);
  if (spam) return fail(spam);

  const hash = await ipHash(request, env);
  if (await rateLimited(env, hash, "sug", 3, 3600 * 1000) || await rateLimited(env, hash, "sug", 10, 24 * 3600 * 1000)) {
    return fail("وصلتَ للحد المسموح من الاقتراحات مؤقتًا. جرّب لاحقًا.", 429);
  }

  await env.DB.prepare(
    "INSERT INTO suggestions (type, name, content, status, ip_hash, created_at) VALUES (?, ?, ?, 'pending', ?, ?)"
  ).bind(type, name || null, content, hash, Date.now()).run();
  await recordEvent(env, hash, "sug");
  return json({ ok: true }, 201);
}
