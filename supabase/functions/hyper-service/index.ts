// Reddit Monitor: scheduled checker (Supabase Edge Function named "checker").
// Runs every 2 minutes (a database timer called link-checker). It finds links that are due for a check,
// looks them up on Reddit, saves live or deleted, and schedules the next check:
// 1 minute, 30 minutes, 1 hour, 8 hours after publishing, then daily, every 2 days after a week,
// every 4 days after a month and weekly after 3 months (to save API credit).
// Paused brands and work in the Trash are not checked.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
// the notification bell on the website (quietly does nothing if the bell is not installed)
const bellOkSent = new Set<string>();
async function bell(key: string, title: string, detail: string, level = "problem") { try { await sb.rpc("rm_alert", { p_key: key, p_level: level, p_title: title, p_detail: detail.slice(0, 1400) }); } catch (_e) { /* no bell */ } }
function bellOk(key: string) { if (bellOkSent.has(key)) return; bellOkSent.add(key); sb.rpc("rm_alert_ok", { p_key: key }).then(() => {}, () => {}); }
const OFFSETS_MIN = [2, 60, 360]; // 11 Dec 2026: one check fewer per new link (2 min catches the spam filter, 1 h and 6 h catch moderators)


// Reddit API first (the "reddit-api" function in this same project). If it is not sure, the old way below is used.
let apiOffUntil = 0;
let apiWhy = ""; // why the API was not sure about the last link
async function apiLook(url: string, kind: string, p: any = {}) {
  apiWhy = "";
  if (Date.now() < apiOffUntil) return null;
  try {
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const r = await fetch(Deno.env.get("SUPABASE_URL")! + "/functions/v1/reddit-api", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key, apikey: key },
      body: JSON.stringify({ op: "check", items: [{ url, kind, author: p.author || "", brand: p.brand_id || "", pub: p.published_at || "", body: p.body || "" }] }),
    });
    const j: any = await r.json().catch(() => null);
    if (!j || j.ok !== true) {
      const fatal = j && ["no_credit", "bad_key", "no_key"].includes(j.code);
      apiOffUntil = Date.now() + (fatal ? 30 : 5) * 60000;
      if (fatal) await bell("anyapi", j.code === "no_credit" ? "The AnyAPI wallet is empty" : "AnyAPI did not accept the key", String(j.message || j.code) + " Live checks, searches, typed-up copies and the AI stop until this is fixed.");
      return null;
    }
    bellOk("anyapi");
    const a = j.results && j.results[0];
    if (a && a.s === "unknown") apiWhy = String(a.why || "");
    if (a && a.s && a.s !== "unknown") return { snip: a.snip ?? undefined, s: a.s, score: a.score ?? undefined, replies: a.replies ?? undefined, title: a.title ?? undefined, url: a.resolved ?? undefined, author: a.author || undefined, via: a.via || undefined, why: a.why || undefined };
  } catch (_e) { apiOffUntil = Date.now() + 5 * 60000; }
  return null;
}

async function look(url: string, kind: string, p: any = {}) {
  const viaApi = await apiLook(url, kind, p);
  if (viaApi && viaApi.s === "live" && kind === "post" && String(p.body || "").trim().length >= 15 && !String(viaApi.snip || "").trim()) {
    // The post had body text when we published it, but the API shows none. Reddit often blanks a removed post's text and keeps the title.
    // Ask Reddit's logged-out page data; only a text field that is really there and empty counts as proof. Title-only posts (no saved body) never come here.
    try {
      const po = await lookPost(url);
      if (po && typeof po.selftext === "string" && !po.selftext.trim() && !po.is_video && !po.is_gallery && !/^https?:/i.test(String(po.url_overridden_by_dest || "")))
        return { ...viaApi, s: "removed", why: "logged-out view: shown as [removed] (the post body is gone, it had text when published; the title still shows)" };
    } catch (_e) { /* no proof: stays live */ }
  }
  if (viaApi) return viaApi;
  const notListed = /not in the API answer/.test(apiWhy);
  if (notListed) return { s: "removed", why: apiWhy }; // the API gave the whole thread and it is not there: proof
  try { return await lookOld(url, kind); }
  catch (e) {
    const err: any = new Error(apiWhy ? "api: " + apiWhy : String((e as Error).message ?? e)); err.unsure = !!apiWhy; throw err;
  }
}
async function lookPost(url: string) {
  if (!/reddit\.com\/r\/\w+\/comments\/\w+/i.test(url)) return null;
  const clean = url.split(/[?#]/)[0].replace(/\/?$/, "/");
  const r = await fetch(clean + ".json?raw_json=1&limit=1", { headers: { "User-Agent": "web:reddit-monitor:1.0 (status checker)" } });
  if (!r.ok) return null;
  const j = await r.json();
  return j[0]?.data?.children?.[0]?.data ?? null;
}
async function lookOld(url: string, kind: string) {
  // a share link or a broken link is never called "deleted": it is an error to fix with "Change link"
  if (!/reddit\.com\/r\/\w+\/comments\/\w+/i.test(url)) throw new Error("not a full Reddit link (use Change link)");
  // the link without "?utm_source=..." or "#..." on the end, or Reddit would not give JSON
  const clean = url.split(/[?#]/)[0].replace(/\/?$/, "/");
  const r = await fetch(clean + ".json?raw_json=1&limit=1", {
    headers: { "User-Agent": "web:reddit-monitor:1.0 (status checker)" },
  });
  if (r.status === 404) throw new Error("Reddit answered 404 to this server (it often does that to servers; not proof of anything)");
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  const po = j[0].data.children[0].data;
  if (kind === "comment") {
    const cid = ((clean.match(/\/comments\/\w+\/(?:[^/]*\/)?(?:comment\/)?(\w+)\/$/) || [])[1] || "").toLowerCase();
    const find = (arr: any[]): any => { for (const x of arr || []) { if (x && x.kind === "t1") { if (String(x.data.id).toLowerCase() === cid) return x; const r = find(x.data.replies?.data?.children); if (r) return r; } } return null; };
    const c = cid ? find(j[1]?.data?.children) : null;
    if (!c) throw new Error("the comment was not in Reddit's answer"); // not proof of anything
    const d = c.data;
    const gone = commentSeen(d.body) === "removed"; // only its own text decides, never a deleted profile
    if (gone) return { s: "removed", why: "logged-out view: shown as " + String(d.body).trim(), score: d.score, title: po.title };
    if (postSeen(po) === "removed") return { s: "removed", why: "logged-out view: comment irrelevant as post was removed", score: d.score, title: po.title };
    const replies = d.replies?.data?.children?.filter((x: any) => x.kind === "t1").length ?? 0;
    return { s: gone ? "removed" : "live", score: d.score, replies, title: po.title };
  }
  const seen = postSeen(po), gone = seen === "removed";
  if (seen === "unknown") { const err: any = new Error("the profile is deleted and there is no text to judge by: the page is opened"); err.unsure = true; throw err; }
  return { s: gone ? "removed" : "live", score: po.score, replies: po.num_comments, title: po.title, ...(gone ? { why: "logged-out view: shown as [removed] (the post)" } : {}) };
}

// No proof this time: the last proven answer is kept; never proven either way -> 'checking' ("Being confirmed"),
// never Deleted. (The same rule as reddit-api and the reports.)
// <truth>  (same as reports/rules.js; a test keeps them equal)
// THE answer, used by the app, the checker, the teammates' "Check" and the reports alike:
// 1) What a logged-out visitor sees when the link itself is opened (a "page check"), or a person's mark "by hand", decides.
//    That is what clients see. A different answer from Reddit's data feed only reopens it after a day (the page is then
//    opened again), so the answer cannot flip back and forth between checks.
// 2) Without a page check: Reddit's data feed. Proof of deletion: shown as [removed]/[deleted], the whole thread read
//    without it (every comment Reddit counts). Missing from a profile is NOT proof (profiles get deleted, suspended or hidden). A note from the old report check "(checked on the page)" and an
//    old entry with no reason are not proof. A check with no proof never counts either way.
// Not sure = 'checking' ("Being confirmed", never deleted); those links get a page check within a few minutes.
const PROOF_GONE = /by hand|gave all (\d+) of the post's \1 comments|shown as \[(?!removed\] or \[deleted\] \(the post\))|uploaded file says deleted|logged-out view|page check|post was removed/
const STRONG = /^page check:|^report check: seen live|logged-out view:|by hand|^comment irrelevant as post was removed/
const OLD_PAGE_CHECK = /checked on the page/
// the link was changed, undone or put back: everything before that is about another link or an earlier try
const RESET = /^(link changed|undone by hand|post undone|post is live again|checked again with the new rule)/
function isProofGone(e: any) { const m = String((e && e.m) || ''); return m !== '' && !OLD_PAGE_CHECK.test(m) && PROOF_GONE.test(m) }
function decisive(e: any) { return !!e && (e.s === 'live' || e.s === 'removed') && !/^no proof/.test(String(e.m || '')) }
function isStrong(e: any) { const m = String((e && e.m) || ''); return decisive(e) && !OLD_PAGE_CHECK.test(m) && STRONG.test(m) }
// -> { s: 'live' | 'removed' | 'checking', proven: true/false }
function truthOf(hist: any, publishedAt: any, now: any) {
  let h: any[] = Array.isArray(hist) ? hist : []
  for (let i = h.length - 1; i >= 0; i--) if (RESET.test(String((h[i] && h[i].m) || ''))) { h = h.slice(i + 1); break }
  now = now || Date.now()
  let newer: any = null
  for (let i = h.length - 1; i >= 0; i--) { // 1) the newest page check (or mark by hand)
    const e = h[i]
    if (!decisive(e)) continue
    if (isStrong(e)) {
      if (newer && newer.s !== e.s && now - (Number(e.t) || 0) > 864e5) return { s: 'checking', proven: false }
      return { s: e.s, proven: true }
    }
    if (!newer) newer = e
  }
  let doubt = false // 2) a newer 'deleted' without proof makes an older 'live' uncertain: then it is 'checking'
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i]
    if (!decisive(e)) continue
    if (e.s === 'live') return doubt ? { s: 'checking', proven: false } : { s: 'live', proven: true }
    if (isProofGone(e)) return { s: 'removed', proven: true }
    doubt = true
  }
  if (!doubt && h.some((e: any) => e && e.s === 'live')) return { s: 'live', proven: false }
  const pub = publishedAt ? new Date(publishedAt).getTime() : 0
  if (!doubt && pub && now - pub < 864e5) return { s: 'live', proven: false }
  return { s: 'checking', proven: false }
}
// What counts as deleted: only the text itself. A deleted, suspended or hidden PROFILE proves nothing: when the words of the
// post or comment can still be read, it is live. Shown as [removed], [deleted] or [ Removed by Reddit ... ] = deleted.
const GONE_TEXT = /^\[\s*(?:removed|deleted)\b[^\]]*\]$/i
function textGone(t: any) { return GONE_TEXT.test(String(t == null ? '' : t).trim()) }
function commentSeen(body: any) { const t = String(body == null ? '' : body).trim(); return !t ? 'unknown' : textGone(t) ? 'removed' : 'live' }
function postSeen(p: any) {
  if (!p) return 'unknown'
  const text = String(p.selftext || '').trim(), title = String(p.title || '').trim()
  if (p.removed_by_category || p.removed || textGone(text) || textGone(title)) return 'removed'
  if (/^\[deleted\]$/i.test(String(p.author || '').trim()) && !text) return 'unknown' // no words to judge by: the page is opened
  return title || text ? 'live' : 'unknown'
}
// </truth>
function lastProven(h: any[], publishedAt?: string | null): string { return truthOf(h, publishedAt, Date.now()).s; }
// The data feed was not sure (or saw it only on the profile, where a removed comment can still show): the page itself is
// opened within minutes to be certain, unless that was done in the last 3 days. confirm_at in the past = please open it.
function askPage(hist: any[], now: number) { const e = [...hist].reverse().find((x) => isStrong(x)); return !(e && now - (Number(e.t) || 0) < 3 * 864e5) }
const errWait = (p: any) => { let n = 0; const h = p.hist ?? []; for (let i = h.length - 1; i >= 0 && (h[i].s === "error" || h[i].s === "checking" || /^no proof/.test(String(h[i].m || ""))); i--) n++; return [10, 60, 360][n] !== undefined ? [10, 60, 360][n] * 60000 : EVERY(p); };
// how often a link is checked again (to save API credit): first week daily, then every 2 days, after a month every 4 days, after 3 months weekly
const EVERY = (p: any) => { const age = p.published_at ? Date.now() - new Date(p.published_at).getTime() : 0; return age > 90 * 864e5 ? 14 * 864e5 : age > 30 * 864e5 ? 7 * 864e5 : age > 7 * 864e5 ? 3 * 864e5 : 864e5; }; // 11 Dec 2026: old work is checked less often (removals happen early)
const DAILY_CAP_DEFAULT = 300; // at most this many scheduled checks a day (change it in the table checker_budget)
const gonePast = (p: any) => { let n = 0; const h = p.hist ?? []; for (let i = h.length - 1; i >= 0 && h[i].s === "removed"; i--) n++; return n; };

/**
 * Save a check. If the database refuses it (Dec 1 2026: a share link the Reddit API resolved to a link the
 * database classes as the other kind, post vs comment, was refused every time, so the link stayed due and was
 * re-checked every 2 minutes, eating the daily cap), save the result again without replacing the link, and if
 * even that is refused, save an error note and move the next check back so it never loops.
 * Saves that work the first time are exactly as before.
 */
export async function savePiece(db: any, p: any, upd: Record<string, unknown>, now: number) {
  let w = await db.from("pieces").update(upd).eq("id", p.id);
  if (w.error && "author" in upd) { delete upd.author; w = await db.from("pieces").update(upd).eq("id", p.id); }
  if (w.error && "url" in upd) {
    const refused = String(w.error.message ?? w.error).slice(0, 200);
    delete upd.url; // the check result (status, history, next check) is kept; only the link replacement is dropped
    w = await db.from("pieces").update(upd).eq("id", p.id);
    if (!w.error) return { ok: true, note: "kept the original link (the resolved one was refused: " + refused + ")" };
  }
  if (w.error) {
    const msg = String(w.error.message ?? w.error).slice(0, 260);
    w = await db.from("pieces").update({
      hist: [...(p.hist ?? []), { t: now, s: "error", m: "could not save the check: " + msg }].slice(-400),
      last_check: new Date(now).toISOString(),
      next_check: new Date(now + errWait(p)).toISOString(),
    }).eq("id", p.id);
    return { ok: false, note: msg };
  }
  return { ok: true, note: "" };
}


// Who may run this: the database timer (secret x-rm-key header, kept in the app_secret table), the server itself (service key), or a signed-in admin/manager.
// Anyone else gets "not allowed", so strangers cannot run it or spend API credit.
async function allowed(req: Request): Promise<boolean> {
  const hk = req.headers.get("x-rm-key") || ""
  let ck = ""
  if (hk) { try { const s0 = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!); const r = await s0.from("app_secret").select("v").eq("k", "rm_cron").maybeSingle(); ck = String((r.data && r.data.v) || "") } catch { ck = "" } }
  if (ck && hk && hk.length === ck.length && hk === ck) return true
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "")
  if (!tok) return false
  const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || ""
  if (srv && tok === srv) return true
  try {
    const u = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: "Bearer " + tok } } })
    const me = await u.auth.getUser(); if (me.error || !me.data.user) return false
    const st = await u.rpc("is_staff"); return !st.error && st.data === true
  } catch { return false }
}
const denied = () => new Response(JSON.stringify({ ok: false, code: "not_allowed", message: "Not allowed." }), { status: 403, headers: { "Content-Type": "application/json" } })

Deno.serve(async (req) => {
  if (!(await allowed(req))) return denied();
  const now = Date.now();
  // daily spending cap: count today's scheduled checks (Nairobi day); when the cap is reached, stop until tomorrow
  const day = new Date(now + 3 * 3600e3).toISOString().slice(0, 10);
  const bq = await sb.from("checker_budget").select("n,cap").eq("day", day).maybeSingle();
  const used = Number(bq.data?.n || 0), cap = Number(bq.data?.cap || DAILY_CAP_DEFAULT);
  if (!bq.error && used >= cap) { await bell("checker_cap", "Today's limit of live checks is used up", "The checker did " + used + " checks today (the limit is " + cap + "). It starts again tomorrow. Raise the limit in the checker_budget table if you need more.", "warning"); return new Response(JSON.stringify({ checked: 0, capped: true, used, cap }), { headers: { "Content-Type": "application/json" } }); }
  if (!bq.error) bellOk("checker_cap");
  const room = bq.error ? 50 : Math.min(50, cap - used);
  // paused brands (and brands of paused clients) are not checked while paused: saves API credit
  const pz = await sb.from("brands").select("id").not("paused_at", "is", null);
  const pausedIds = pz.error ? [] : (pz.data ?? []).map((x: any) => String(x.id));
  let q = sb.from("pieces").select("*")
    .not("url", "is", null).neq("status", "todo")
    .lte("next_check", new Date(now).toISOString());
  if (pausedIds.length) q = q.not("brand_id", "in", "(" + pausedIds.join(",") + ")");
  // work in the Trash is not checked either (it comes back to normal checks if it is restored)
  const tz = await sb.from("tasks").select("id").not("trashed_at", "is", null).limit(400);
  const trashedIds = tz.error ? [] : (tz.data ?? []).map((x: any) => String(x.id));
  if (trashedIds.length) q = q.not("task_id", "in", "(" + trashedIds.join(",") + ")");
  const { data } = await q.order("next_check", { ascending: true }).limit(room);

  let checked = 0;
  for (const p of data ?? []) {
    let upd: Record<string, unknown>;
    try {
      const res: any = await look(p.url, p.kind, p);
      const stage = (p.stage ?? 0) + 1;
      // a link with no (or a broken) publish date used to crash here and was checked again and again
      const pub0 = p.published_at ? new Date(p.published_at).getTime() : NaN;
      const pub = Number.isFinite(pub0) ? pub0 : now;
      upd = {
        status: res.s, stage,
        hist: [...(p.hist ?? []), { t: now, s: res.s, ...(res.s === "removed" && res.why ? { m: (/^logged-out view/.test(String(res.why)) ? "" : "api: ") + String(res.why).slice(0, 300) } : res.via && res.via !== "api" ? { m: res.via } : {}) }].slice(-400),
        ...(res.author && !p.author ? { author: res.author } : {}),
        score: res.score ?? p.score, replies: res.replies ?? p.replies, title: res.title ?? p.title,
        ...(res.url ? { url: res.url } : {}),
        last_check: new Date(now).toISOString(),
        // "deleted" is looked at again once a day for 3 days, so a wrong "deleted" corrects itself
        next_check: res.s === "removed" ? (gonePast(p) >= 3 ? null : new Date(now + EVERY(p)).toISOString())
          : new Date(stage < OFFSETS_MIN.length ? pub + OFFSETS_MIN[stage] * 60000 : now + EVERY(p)).toISOString(),
      };
      upd.status = truthOf(upd.hist as any[], p.published_at, now).s; // always THE answer of the shared rule
      if (/profile/.test(String(res.via || "")) && askPage(p.hist ?? [], now)) upd.confirm_at = new Date(now).toISOString();
    } catch (_e) {
      // Not sure (the API could not see it, or Reddit did not answer). Never left as "Deleted" without proof:
      // it shows as "Being confirmed" and is tried again later (1 hour, 6 hours, then daily).
      const unsure = !!(_e as any).unsure || p.status === "checking";
      const fb = unsure ? lastProven(p.hist ?? [], p.published_at) : "";
      upd = {
        ...(fb ? { status: fb } : {}),
        hist: [...(p.hist ?? []), fb ? { t: now, s: fb, m: "no proof this time, so the last proven answer is kept (" + String((_e as Error).message ?? _e).slice(0, 260) + ")" } : { t: now, s: "error", m: String((_e as Error).message ?? _e).slice(0, 300) }].slice(-400),
        last_check: new Date(now).toISOString(),
        next_check: new Date(now + errWait(p)).toISOString(),
        ...(askPage(p.hist ?? [], now) ? { confirm_at: new Date(now).toISOString() } : {}),
      };
    }
    await savePiece(sb, p, upd, now);
    checked++;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (checked && !bq.error) await sb.from("checker_budget").upsert({ day, n: used + checked, cap });
  return new Response(JSON.stringify({ checked, used: used + checked, cap }), { headers: { "Content-Type": "application/json" } });
});

