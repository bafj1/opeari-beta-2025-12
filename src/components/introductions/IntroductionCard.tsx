import { Link } from 'react-router-dom';
import { introStrings, type IntroCard } from '../../lib/introductions';
import { distanceBandLabel } from '../../lib/matches';

// One private introduction card. Data arrives already staged by
// get_my_introductions_v2(): no contact, address, exact ZIP, or
// child names exist in the payload to accidentally render.
const GREEN = '#1E6B4E', MINT = '#8BD7C7', CORAL = '#F8C3B3', WARM = '#FFFAF5';
const INK = '#2E4B3C', MUTED = '#55705F';
const AGES: Record<string, string> = { infant: 'Infants', toddler: 'Toddlers', preschool: 'Preschoolers', school_age: 'School-age children', teen: 'Teens' };
const label = (s: string) => AGES[s] || s.replace(/_/g, ' ');

export default function IntroductionCard({ card, sessionReady, lang = 'en', onRespond, busy }: {
    card: IntroCard; sessionReady: boolean; lang?: string;
    onRespond?: (id: string, r: 'interested' | 'declined') => void; busy?: boolean;
}) {
    const S = introStrings(lang);
    const shell: React.CSSProperties = { background: '#fff', border: `1px solid ${MINT}`, borderRadius: 24, padding: 22, boxShadow: '0 10px 28px rgba(30,107,78,.08)', color: INK };
    if (card.state === 'closed' || !card.other) {
        return <section style={shell} aria-label={S.title}>
            <img src="/opeari-waving.webp" alt="" style={{ width: 72, height: 72, objectFit: 'contain' }} />
            <p style={{ lineHeight: 1.55, margin: '10px 0 0' }}>{S.closed}</p>
        </section>;
    }
    const o = card.other;
    const familySeat = card.my_role === 'family';
    const ages = (familySeat ? o.age_groups : o.child_age_groups).map(label).join(', ');
    const band = distanceBandLabel(o.distance_band);
    const facts: [string, string][] = [];
    if (o.years_experience) facts.push([S.experience, o.years_experience]);
    if (ages) facts.push([familySeat ? S.caresFor : `${o.child_count || ''} ${S.atHome}`.trim(), ages]);
    if (card.availability_summary) facts.push([S.availability, card.availability_summary]);
    if (!familySeat && card.care_need_summary) facts.push([S.careNeed, card.care_need_summary]);
    if (o.languages?.length) facts.push([S.languages, o.languages.join(', ')]);
    return <section style={shell}>
        <div style={{ background: WARM, borderRadius: 18, padding: '14px 16px', display: 'flex', gap: 14, alignItems: 'center' }}>
            <img src="/opeari-match.webp" alt="" style={{ width: 76, height: 76, objectFit: 'contain', flexShrink: 0 }} />
            <div>
                <h2 style={{ fontFamily: 'Comfortaa, sans-serif', color: GREEN, fontSize: 20, lineHeight: 1.2, margin: 0 }}>{S.headline}</h2>
                <p style={{ margin: '6px 0 0', lineHeight: 1.4 }}>{S.sub}</p>
            </div>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 18 }}>
            {o.avatar_url
                ? <img src={o.avatar_url} alt="" style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover', border: `3px solid ${CORAL}` }} />
                : <div aria-hidden style={{ width: 64, height: 64, borderRadius: '50%', background: CORAL, color: GREEN, display: 'grid', placeItems: 'center', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 24, flexShrink: 0 }}>{o.display_name.charAt(0)}</div>}
            <div>
                <h3 style={{ fontFamily: 'Comfortaa, sans-serif', color: GREEN, fontSize: 24, margin: 0 }}>{o.display_name}</h3>
                <p style={{ color: MUTED, margin: '3px 0 0', fontSize: 14 }}>{[o.neighborhood, band].filter(Boolean).join(' · ')}</p>
                {(card.rate_hourly || card.minimum_hours) && <p style={{ margin: '5px 0 0', fontWeight: 700, color: GREEN }}>
                    {[card.rate_hourly ? `$${Number(card.rate_hourly)}${S.perHour}` : null,
                      card.minimum_hours ? `${Number(card.minimum_hours)}-${S.minimum}` : null].filter(Boolean).join(' · ')}
                </p>}
            </div>
        </div>
        {o.bio && <p style={{ lineHeight: 1.55 }}>{o.bio}</p>}
        {o.recommendations?.map((r, i) => <blockquote key={i} style={{ margin: '14px 0', padding: '12px 16px', background: '#E4F5EF', borderRadius: 16, lineHeight: 1.5 }}>
            {r.note && <span>“{r.note}”<br /></span>}
            <strong style={{ color: GREEN }}>{S.recommendedBy} {r.name || S.aVillageFamily}</strong>
            {r.relationship && <span style={{ color: MUTED }}> · {r.relationship}</span>}
        </blockquote>)}
        <dl style={{ margin: '14px 0', display: 'grid', gap: 9 }}>
            {facts.map(([k, v]) => <div key={k} style={{ display: 'grid', gridTemplateColumns: '118px 1fr', gap: 10 }}>
                <dt style={{ color: MUTED, fontSize: 13, fontWeight: 700 }}>{k}</dt><dd style={{ margin: 0, lineHeight: 1.4 }}>{v}</dd>
            </div>)}
        </dl>
        {card.why_note && <div style={{ borderTop: `1px solid ${MINT}`, paddingTop: 14 }}>
            <h4 style={{ fontFamily: 'Comfortaa, sans-serif', color: GREEN, margin: '0 0 6px' }}>{S.why}</h4>
            <p style={{ lineHeight: 1.55, margin: 0 }}>{card.why_note}</p>
        </div>}
        {card.state === 'pending' && <>
            <p style={{ color: MUTED, fontSize: 13.5, lineHeight: 1.5 }}>{S.notBooking}</p>
            <div style={{ display: 'grid', gap: 10 }}>
                <button disabled={busy} onClick={() => onRespond?.(card.id, 'interested')}
                    style={{ background: GREEN, color: WARM, border: 0, borderRadius: 999, padding: '14px 18px', fontWeight: 700, fontSize: 16, cursor: 'pointer' }}>{S.yes}</button>
                <button disabled={busy} onClick={() => onRespond?.(card.id, 'declined')}
                    style={{ background: WARM, color: GREEN, border: `1px solid ${MINT}`, borderRadius: 999, padding: '13px 18px', fontWeight: 600, fontSize: 15, cursor: 'pointer' }}>{S.no}</button>
            </div>
        </>}
        {card.state === 'waiting' && <p style={{ background: WARM, borderRadius: 16, padding: 16, lineHeight: 1.55 }}>{S.waiting}</p>}
        {card.state === 'mutual' && <div style={{ background: '#E4F5EF', borderRadius: 16, padding: 16 }}>
            <h4 style={{ fontFamily: 'Comfortaa, sans-serif', color: GREEN, margin: '0 0 6px', fontSize: 18 }}>{S.mutual}</h4>
            <p style={{ lineHeight: 1.55, margin: 0 }}>{S.mutualNext}</p>
            {sessionReady && familySeat && <Link to={`/plan?sitter=${o.member_id}`}
                style={{ display: 'block', textAlign: 'center', marginTop: 14, background: GREEN, color: WARM, borderRadius: 999, padding: '14px 18px', fontWeight: 700, textDecoration: 'none' }}>{S.planCare}</Link>}
        </div>}
    </section>;
}
