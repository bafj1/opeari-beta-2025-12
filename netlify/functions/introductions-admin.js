import { createClient } from '@supabase/supabase-js'
// Operator introductions (2026-12-11), x-admin-secret, fail-closed.
// GET: pilot cohort, member pickers, introductions with TRUE state
// (pending / one-sided / mutual-accepted / declined / withdrawn).
// POST {action:'add_pilot'|'remove_pilot', member_id}. Creation stays
// in create-introduction.js (hard filters + pilot check + notices).
export const handler = async (event) => {
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Content-Type': 'application/json' }
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' }
  const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
  if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET)
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  try {
    if (event.httpMethod === 'POST') {
      const { action, member_id } = JSON.parse(event.body || '{}')
      if (!member_id) return { statusCode: 400, headers, body: JSON.stringify({ error: 'member_id required' }) }
      const q = action === 'add_pilot'
        ? supabase.from('introduction_pilot_members').upsert({ member_id })
        : action === 'remove_pilot'
          ? supabase.from('introduction_pilot_members').delete().eq('member_id', member_id) : null
      if (!q) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown action' }) }
      const { error } = await q; if (error) throw error
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) }
    }
    const [{ data: members, error: e1 }, { data: pilot, error: e2 }, { data: intros, error: e3 }, { data: flag }] = await Promise.all([
      supabase.from('members').select('id, first_name, last_name, role, is_test').order('first_name'),
      supabase.from('introduction_pilot_members').select('*'),
      supabase.from('introductions').select('*').order('created_at', { ascending: false }),
      supabase.from('feature_flags').select('enabled').eq('key', 'introductions_session_ready').maybeSingle(),
    ])
    if (e1 || e2 || e3) throw e1 || e2 || e3
    const name = id => { const m = (members||[]).find(x => x.id === id); return m ? `${m.first_name||''} ${m.last_name||''}`.trim() + (m.is_test ? ' (test)' : '') : id }
    return { statusCode: 200, headers, body: JSON.stringify({
      members, pilot, sessionReady: !!flag?.enabled,
      introductions: (intros||[]).map(r => ({ ...r, caregiverName: name(r.caregiver_member_id), familyName: name(r.family_member_id),
        operatorStatus: r.status === 'mutual' || r.status === 'connected' ? 'accepted (mutual)'
          : r.status === 'pending' && (r.caregiver_response === 'interested' || r.family_response === 'interested') ? 'pending (one side yes)' : r.status })),
    }) }
  } catch (err) { console.error('introductions-admin:', err); return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) } }
}
