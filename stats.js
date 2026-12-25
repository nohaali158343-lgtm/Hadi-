import { json, fail, dbMissing } from "../_lib/util.js";

// GET /api/stats — يُستعمل لعدّاد الصفحة الرئيسية (يدلّ أيضًا على اتصال قاعدة البيانات)
export async function onRequestGet({ env }) {
  if (dbMissing(env)) return fail("قاعدة البيانات غير متصلة.", 503);
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN is_sample = 0 THEN 1 ELSE 0 END) AS real FROM messages WHERE status = 'published'"
  ).first();
  return json({ ok: true, total: row?.total || 0, real: row?.real || 0 }, 200, { "cache-control": "public, max-age=30" });
}
