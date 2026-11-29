// Reddit Monitor: "team-admin" (Supabase Edge Function).
// Lets an admin add a team member (with a first password) and delete a person, from the Team page.
// Deploy: Supabase > Edge Functions > Deploy a new function > Via Editor > name it exactly  team-admin
// Nothing to add in Secrets: it uses the keys Supabase gives every function.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (o: unknown) => new Response(JSON.stringify(o), { headers: { ...cors, "Content-Type": "application/json" } });
const LEVELS = ["member", "manager", "supermanager", "admin"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const sb = createClient(url, service, { auth: { persistSession: false } });
  try {
    // who is asking? Only an active admin may use this.
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(token);
    if (!u?.user) return out({ ok: false, error: "Please sign in again." });
    const { data: me } = await sb.from("profiles").select("id, role, status").eq("id", u.user.id).single();
    if (!me || me.role !== "admin" || me.status !== "active") return out({ ok: false, error: "Only an admin can do this." });

    const b: any = await req.json().catch(() => ({}));
    const op = String(b.op || "");

    if (op === "create") {
      const email = String(b.email || "").trim().toLowerCase(), name = String(b.name || "").trim();
      const password = String(b.password || ""), role = LEVELS.includes(b.role) ? b.role : "member";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return out({ ok: false, error: "Type a valid email address." });
      if (name.length < 2) return out({ ok: false, error: "Type the person's name." });
      if (password.length < 8) return out({ ok: false, error: "The first password needs at least 8 characters." });
      const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
      if (error) return out({ ok: false, error: /already/i.test(error.message) ? "Someone with this email already has an account." : error.message });
      const id = data.user!.id;
      // the sign-up trigger makes the profile; set the level and switch it on
      for (let i = 0; i < 5; i++) {
        const { data: p } = await sb.from("profiles").select("id").eq("id", id).maybeSingle();
        if (p) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      const { error: e2 } = await sb.from("profiles").upsert({ id, email, name, role, status: "active" }, { onConflict: "id" });
      if (e2) return out({ ok: false, error: "The account was made, but its level could not be set: " + e2.message });
      return out({ ok: true, id });
    }

    if (op === "delete") {
      const uid = String(b.uid || "");
      if (!uid || uid === me.id) return out({ ok: false, error: "You cannot delete yourself." });
      const { data: p } = await sb.from("profiles").select("status").eq("id", uid).maybeSingle();
      if (p && !["blocked", "pending"].includes(p.status)) return out({ ok: false, error: "Expel this person first, then delete them." });
      const { error } = await sb.auth.admin.deleteUser(uid);
      if (error && !/not found/i.test(error.message)) return out({ ok: false, error: error.message });
      await sb.from("profiles").delete().eq("id", uid);
      return out({ ok: true });
    }

    if (op === "password") {
      const uid = String(b.uid || ""), password = String(b.password || "");
      if (password.length < 8) return out({ ok: false, error: "The new password needs at least 8 characters." });
      const { error } = await sb.auth.admin.updateUserById(uid, { password });
      return out(error ? { ok: false, error: error.message } : { ok: true });
    }

    return out({ ok: false, error: "Unknown action." });
  } catch (e) {
    return out({ ok: false, error: String((e as Error)?.message || e).slice(0, 200) });
  }
});
