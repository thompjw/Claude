// Creates a login for someone who holds a valid school code (to join) or setup code (to open a school).
// Emails are not verified: the code is what proves someone belongs. Membership itself is added by the
// join_school / create_school database functions after the person signs in.
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const reply = (status: number, error?: string) =>
  new Response(JSON.stringify(error ? { error } : { ok: true }), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, "POST only");
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(400, "Bad request"); }
  const { kind, code, email, password } = b ?? {};
  if (![kind, code, email, password].every((v) => typeof v === "string" && v.length < 200)) return reply(400, "Fill in every field");
  if ((password as string).length < 8) return reply(400, "Use at least 8 characters for the password");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: ok, error } = await db.rpc("code_ok", { kind, code });
  if (error) { console.error(error.message); return reply(500, "Could not check the code. Try again."); }
  if (!ok) return reply(403, "That code is not valid. Check it with your school's manager.");
  const { error: e } = await db.auth.admin.createUser({ email: email as string, password: password as string, email_confirm: true });
  if (e) return reply(400, e.code === "email_exists" ? "That email already has a login. Sign in, then use the code." : e.message);
  return reply(200);
});
