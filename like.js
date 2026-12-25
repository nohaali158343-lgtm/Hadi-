import { json, fail, readJson, sameOrigin, ipHash, rateLimited, recordEvent, dbMissing } from "../_lib/util.js";

// POST /api/like  { id }  — إعجاب واحد لكل زائر على كل رسالة
export async function onRequestPost({ request, env }) {
  if (dbMissing(env)) return fail("قاعدة البيانات غير متصلة.", 503);
  if (!sameOrigin(request)) return fail("طلب غير مسموح.", 403);
  const { data, error } = await readJson(request);
  if (error) return fail(error);
  const id = parseInt(data.id, 10);
  if (!Number.isInteger(id) || id <= 0) return fail("رسالة غير صالحة.");

  const hash = await ipHash(request, env);
  if (await rateLimited(env, hash, "like", 60, 3600 * 1000)) return fail("إعجابات كثيرة، تمهّل قليلًا.", 429);

  const msg = await env.DB.prepare("SELECT id FROM messages WHERE id = ? AND status = 'published'").bind(id).first();
  if (!msg) return fail("الرسالة غير موجودة.", 404);

  const ins = await env.DB.prepare(
    "INSERT OR IGNORE INTO message_likes (message_id, ip_hash, created_at) VALUES (?, ?, ?)"
  ).bind(id, hash, Date.now()).run();
  if (ins.meta?.changes) {
    await env.DB.prepare("UPDATE messages SET likes = likes + 1 WHERE id = ?").bind(id).run();
    await recordEvent(env, hash, "like");
  }
  const row = await env.DB.prepare("SELECT likes FROM messages WHERE id = ?").bind(id).first();
  return json({ ok: true, likes: row?.likes ?? 0, already: !ins.meta?.changes });
}
