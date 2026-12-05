// Reddit Monitor: the AnyAPI wallet balance for the bell (admins and managers only). The key stays on the server (secret ANYAPI_KEY).
// Deployed with "Verify JWT" off: it checks the signed-in user itself. AnyAPI: GET https://api.getanyapi.com/v1/balance -> { usd }
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' }
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  try {
    const auth = req.headers.get('Authorization') || ''
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
    const u = await sb.auth.getUser()
    if (u.error || !u.data.user) return out({ ok: false, code: 'not_signed_in', message: 'Sign in again.' }, 401)
    const st = await sb.rpc('is_staff')
    if (st.error || st.data !== true) return out({ ok: false, code: 'not_allowed', message: 'Only admins and managers can see the balance.' }, 403)
    const key = Deno.env.get('ANYAPI_KEY') || ''
    if (!key) return out({ ok: false, code: 'no_key', message: 'The AnyAPI key is not saved in Supabase (secret ANYAPI_KEY).' })
    const r = await fetch('https://api.getanyapi.com/v1/balance', { headers: { Authorization: 'Bearer ' + key } })
    const j: any = await r.json().catch(() => null)
    if (r.status === 401 || r.status === 403) return out({ ok: false, code: 'bad_key', message: 'AnyAPI did not accept the saved key.' })
    const usd = j && (typeof j.usd === 'number' ? j.usd : Number(j.usd ?? j.balance ?? (j.data && j.data.usd)))
    if (!r.ok || !isFinite(usd)) return out({ ok: false, code: 'api_error', message: 'AnyAPI answered ' + r.status + '.' })
    return out({ ok: true, usd, at: new Date().toISOString() })
  } catch (e) {
    return out({ ok: false, code: 'error', message: String((e as Error).message || e).slice(0, 200) }, 500)
  }
})
