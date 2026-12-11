import { useCallback, useEffect, useState } from 'react';

// Operator introductions (2026-12-11): pilot cohort, create one
// correct-pair introduction with the qualification-confirmed snapshot,
// and true status. Separate page on purpose: AdminMatches is touched
// by PR #151 and get-match-console by PR #148.
const G = '#1E6B4E';
const input: React.CSSProperties = { width: '100%', padding: '10px 12px', borderRadius: 12, border: '1px solid #8BD7C7', boxSizing: 'border-box' };
const btn: React.CSSProperties = { background: G, color: '#FFFAF5', border: 0, borderRadius: 999, padding: '11px 18px', fontWeight: 700, cursor: 'pointer' };

export default function AdminIntroductions() {
    const [secret, setSecret] = useState(sessionStorage.getItem('admin_secret') || '');
    const [data, setData] = useState<any>(null); const [note, setNote] = useState('');
    const [f, setF] = useState<any>({ rate_hourly: '', minimum_hours: '' });
    const load = useCallback(async (s = secret) => {
        const r = await fetch('/.netlify/functions/introductions-admin', { headers: { 'x-admin-secret': s } });
        if (!r.ok) { setNote(r.status === 401 ? 'That secret was not accepted.' : `Load failed (${r.status})`); return; }
        sessionStorage.setItem('admin_secret', s); setData(await r.json()); setNote('');
    }, [secret]);
    useEffect(() => { if (secret) load(secret); }, []); // eslint-disable-line
    const post = async (url: string, body: any) => {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        setNote(r.ok ? 'Saved.' : (d.error || `Failed (${r.status})`) + (d.hardFails ? ': ' + d.hardFails.join('; ') : ''));
        if (r.ok) load();
    };
    if (!data) return <main style={{ maxWidth: 480, margin: '60px auto', padding: 20, fontFamily: 'Inter, sans-serif' }}>
        <h1 style={{ fontFamily: 'Comfortaa, sans-serif', color: G }}>Introductions operator</h1>
        <form onSubmit={e => { e.preventDefault(); load(); }} style={{ display: 'grid', gap: 12 }}>
            <input style={input} type="password" value={secret} onChange={e => setSecret(e.target.value)} placeholder="Admin secret" />
            <button style={btn}>Open</button>{note && <p>{note}</p>}
        </form></main>;
    const pilotIds = new Set(data.pilot.map((p: any) => p.member_id));
    const pilot = data.members.filter((m: any) => pilotIds.has(m.id));
    const name = (m: any) => `${m.first_name} ${m.last_name || ''} (${m.role}${m.is_test ? ', test' : ''})`;
    const sel = (k: string, list: any[]) => <select style={input} value={f[k] || ''} onChange={e => setF({ ...f, [k]: e.target.value })}>
        <option value="">Choose…</option>{list.map(m => <option key={m.id} value={m.id}>{name(m)}</option>)}</select>;
    return <main style={{ maxWidth: 820, margin: '0 auto', padding: '28px 16px 60px', fontFamily: 'Inter, sans-serif', color: '#2E4B3C', background: '#FFFAF5' }}>
        <h1 style={{ fontFamily: 'Comfortaa, sans-serif', color: G }}>Introductions operator</h1>
        <p>Session gate: <strong>{data.sessionReady ? 'READY' : 'off (default)'}</strong> — care requests stay closed until the arrival fix, incident procedure, and safety readiness are done. Pilot cohort only; no global flag.</p>
        {note && <p role="status" style={{ background: '#E4F5EF', padding: 12, borderRadius: 12 }}>{note}</p>}
        <h2 style={{ color: G }}>Pilot cohort ({pilot.length})</h2>
        {pilot.map((m: any) => <p key={m.id}>{name(m)} <button onClick={() => post('/.netlify/functions/introductions-admin', { action: 'remove_pilot', member_id: m.id })}>remove</button></p>)}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10 }}>{sel('add', data.members.filter((m: any) => !pilotIds.has(m.id)))}
            <button style={btn} disabled={!f.add} onClick={() => post('/.netlify/functions/introductions-admin', { action: 'add_pilot', member_id: f.add })}>Add to pilot</button></div>
        <h2 style={{ color: G }}>Create introduction</h2>
        <div style={{ display: 'grid', gap: 10 }}>
            <label>Caregiver{sel('caregiver_member_id', pilot.filter((m: any) => m.role !== 'family'))}</label>
            <label>Family{sel('family_member_id', pilot.filter((m: any) => m.role !== 'caregiver'))}</label>
            {[['why_note', 'Why this introduction (shown to both sides)'], ['care_need_summary', 'Care need summary (no child names)'], ['availability_summary', 'Availability summary']].map(([k, l]) =>
                <label key={k}>{l}<textarea style={input} value={f[k] || ''} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>)}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label>Confirmed rate $/hr<input style={input} inputMode="decimal" value={f.rate_hourly} onChange={e => setF({ ...f, rate_hourly: e.target.value })} /></label>
                <label>Minimum hours<input style={input} inputMode="decimal" value={f.minimum_hours} onChange={e => setF({ ...f, minimum_hours: e.target.value })} /></label>
            </div>
            <button style={btn} disabled={!f.caregiver_member_id || !f.family_member_id}
                onClick={() => post('/.netlify/functions/create-introduction', { action: 'create', ...f, add: undefined })}>Create + notify both sides</button>
        </div>
        <h2 style={{ color: G }}>Status</h2>
        {data.introductions.length === 0 && <p>None yet.</p>}
        {data.introductions.map((r: any) => <section key={r.id} style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 16, padding: 16, marginBottom: 10 }}>
            <strong>{r.caregiverName} ↔ {r.familyName}</strong> — {r.operatorStatus}<br />
            <span>Caregiver: {r.caregiver_response} · Family: {r.family_response}{r.rate_hourly ? ` · $${r.rate_hourly}/hr` : ''}{r.minimum_hours ? ` · ${r.minimum_hours}-hour minimum` : ''}</span>
            {r.status === 'pending' && <p><button onClick={() => post('/.netlify/functions/create-introduction', { action: 'set_status', id: r.id, status: 'withdrawn' })}>Withdraw</button></p>}
        </section>)}
    </main>;
}
