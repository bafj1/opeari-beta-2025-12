import { useEffect, useState, type CSSProperties } from 'react';
import { Helmet } from 'react-helmet-async';
import { useViewer } from '../hooks/useViewer';
import { useFeatureFlag } from '../lib/featureFlags';
import Loading from '../components/common/Loading';
import { AGE_GROUPS } from '../lib/constants/careConstants';
import { arrangementLabel } from '../lib/caregiverPreferences';
import { lookupZip } from '../lib/zipLookup';
import {
    fetchMyIntroductions,
    fetchMyLocationState,
    saveMyPreciseLocation,
    geocodeCrossStreets,
    distanceBandLabel,
    type IntroductionCard,
    type MyLocationState,
} from '../lib/matches';

// ── Matches (Layer 1, 2026-12-08 — built DARK) ──────────────
// The member Matches tab: the introductions Opeari makes
// personally, for caregivers and families alike. There is no
// browsing here and no self-matching in Layer 1 — a card exists
// only because the operator introduced the pair from the match
// console. Data comes from get_my_introductions() (migration
// 20261208050000): names are first name + last initial until a
// pair is connected, and distance is a band, never a number.
// Behind the member_matches feature flag; with the flag off the
// tab is a parked card and no data is read.

const CARD: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
    padding: 24,
};

const CHIP: CSSProperties = {
    display: 'inline-block',
    padding: '4px 12px',
    borderRadius: 999,
    background: 'rgba(139, 215, 199, 0.25)',
    color: '#1E6B4E',
    fontSize: 13,
    fontWeight: 600,
};

function ageGroupLabel(value: string): string {
    return AGE_GROUPS.find(g => g.value === value)?.label || value.replace(/_/g, ' ');
}

function IntroCard({ intro }: { intro: IntroductionCard }) {
    const other = intro.other;
    const zipInfo = other.zip_code ? lookupZip(other.zip_code) : null;
    const place = other.neighborhood || zipInfo?.city || null;
    const band = distanceBandLabel(other.distance_band);
    const connected = intro.status === 'connected';

    return (
        <div style={CARD}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                {other.avatar_url ? (
                    <img
                        src={other.avatar_url}
                        alt=""
                        style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                    />
                ) : (
                    <div
                        aria-hidden
                        style={{
                            width: 56, height: 56, borderRadius: '50%', flexShrink: 0,
                            background: 'rgba(248, 195, 179, 0.5)', color: '#1E6B4E',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 22,
                        }}
                    >
                        {(other.display_name || '?').charAt(0)}
                    </div>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <h3 style={{ margin: 0, fontSize: 19, color: '#1E6B4E' }}>{other.display_name}</h3>
                        <span style={{
                            ...CHIP,
                            background: connected ? '#1E6B4E' : 'rgba(248, 195, 179, 0.45)',
                            color: connected ? '#FFFAF5' : '#234536',
                        }}>
                            {connected ? 'Connected' : 'Introduction pending'}
                        </span>
                    </div>
                    {(place || band) && (
                        <p style={{ margin: '6px 0 0', fontSize: 14, color: '#5A7267' }}>
                            {[place, band].filter(Boolean).join(' · ')}
                        </p>
                    )}
                    {other.age_groups.length > 0 && (
                        <p style={{ margin: '6px 0 0', fontSize: 14, color: '#234536' }}>
                            {intro.my_role === 'caregiver'
                                ? <>Children: {other.age_groups.map(ageGroupLabel).join(', ')}</>
                                : <>Care for: {other.age_groups.map(ageGroupLabel).join(', ')}</>}
                        </p>
                    )}
                    {other.arrangement_types.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                            {other.arrangement_types.map(t => (
                                <span key={t} style={CHIP}>{arrangementLabel(t)}</span>
                            ))}
                        </div>
                    )}
                    {intro.why_note && (
                        <div style={{
                            marginTop: 14, padding: '12px 16px', borderRadius: 16,
                            background: '#FFFAF5', border: '1px solid rgba(139, 215, 199, 0.6)',
                        }}>
                            <p style={{ margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: 0.4, color: '#1E6B4E', textTransform: 'uppercase' }}>
                                Why Opeari introduced you
                            </p>
                            <p style={{ margin: '6px 0 0', fontSize: 14, lineHeight: 1.55, color: '#234536' }}>
                                {intro.why_note}
                            </p>
                        </div>
                    )}
                    {!connected && (
                        <p style={{ margin: '12px 0 0', fontSize: 13, color: '#5A7267' }}>
                            Opeari is arranging this introduction personally. We will be in touch with the next step.
                        </p>
                    )}
                </div>
            </div>
        </div>
    );
}

function PreciseLocationCard({ zip }: { zip: string | null }) {
    const [state, setState] = useState<MyLocationState | null>(null);
    const [crossStreets, setCrossStreets] = useState('');
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        fetchMyLocationState().then(s => { if (active) setState(s); });
        return () => { active = false; };
    }, []);

    if (!state) return null;

    const savePin = () => {
        if (!('geolocation' in navigator)) {
            setNote('Your browser cannot share a location. Cross streets work just as well.');
            return;
        }
        setBusy(true);
        setNote(null);
        navigator.geolocation.getCurrentPosition(
            async pos => {
                const ok = await saveMyPreciseLocation({
                    lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'pin',
                });
                setBusy(false);
                if (ok) {
                    setState({ hasPrecise: true, source: 'pin' });
                    setNote('Saved. Only Opeari can see it — people you are introduced to see a distance range, never your location.');
                } else {
                    setNote('That did not save. Please try again in a moment.');
                }
            },
            () => {
                setBusy(false);
                setNote('We could not read your location. Cross streets work just as well.');
            },
            { timeout: 10000 },
        );
    };

    const saveCrossStreets = async () => {
        const text = crossStreets.trim();
        if (!text) return;
        setBusy(true);
        setNote(null);
        const geo = await geocodeCrossStreets(text, zip);
        const ok = await saveMyPreciseLocation({
            lat: geo?.lat ?? null, lng: geo?.lng ?? null,
            source: 'cross_streets', crossStreets: text,
        });
        setBusy(false);
        if (ok) {
            setState({ hasPrecise: true, source: 'cross_streets' });
            setNote(geo
                ? 'Saved. Only Opeari can see it — people you are introduced to see a distance range, never your location.'
                : 'Saved. We could not place those cross streets precisely, so your ZIP code will be used until we can.');
        } else {
            setNote('That did not save. Please try again in a moment.');
        }
    };

    const clearPrecise = async () => {
        setBusy(true);
        const ok = await saveMyPreciseLocation({ lat: null, lng: null, source: 'zip' });
        setBusy(false);
        if (ok) setState({ hasPrecise: false, source: null });
    };

    return (
        <div style={{ ...CARD, marginTop: 20 }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 17, color: '#1E6B4E' }}>Closer matches, privately</h3>
            {state.hasPrecise ? (
                <>
                    <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: '#234536' }}>
                        Your precise location is on file with Opeari, so introductions can be matched by real
                        distance. It is never shown to anyone — people you are introduced to see only a
                        distance range.
                    </p>
                    <button
                        type="button" onClick={clearPrecise} disabled={busy}
                        style={{ marginTop: 12, background: 'none', border: 'none', padding: 0, color: '#1E6B4E', fontWeight: 600, fontSize: 14, cursor: 'pointer', textDecoration: 'underline' }}
                    >
                        Use my ZIP code instead
                    </button>
                </>
            ) : (
                <>
                    <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: '#234536' }}>
                        Right now, introductions are matched by ZIP code, which can be off by a mile or two.
                        If you share a precise location, Opeari can match by real distance. Only Opeari can
                        see it — people you are introduced to see only a distance range, never your location
                        or address.
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
                        <button
                            type="button" onClick={savePin} disabled={busy}
                            style={{ padding: '10px 18px', borderRadius: 999, border: 'none', background: '#1E6B4E', color: '#FFFAF5', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
                        >
                            Use my current location
                        </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
                        <input
                            type="text"
                            value={crossStreets}
                            onChange={e => setCrossStreets(e.target.value)}
                            placeholder="Or your cross streets, e.g. Valley Dr &amp; 11th St"
                            aria-label="Your cross streets"
                            style={{ flex: '1 1 240px', padding: '10px 14px', borderRadius: 12, border: '1px solid #8BD7C7', fontSize: 14, color: '#234536', background: '#fff' }}
                        />
                        <button
                            type="button" onClick={saveCrossStreets} disabled={busy || !crossStreets.trim()}
                            style={{ padding: '10px 18px', borderRadius: 999, border: '1px solid #1E6B4E', background: '#fff', color: '#1E6B4E', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
                        >
                            Save cross streets
                        </button>
                    </div>
                </>
            )}
            {note && <p style={{ margin: '12px 0 0', fontSize: 13, color: '#5A7267' }}>{note}</p>}
        </div>
    );
}

export default function Matches() {
    const flag = useFeatureFlag('member_matches');
    const { viewer, loading: viewerLoading } = useViewer();
    const [intros, setIntros] = useState<IntroductionCard[] | null>(null);

    useEffect(() => {
        if (flag !== true) return;
        let active = true;
        fetchMyIntroductions().then(rows => { if (active) setIntros(rows); });
        return () => { active = false; };
    }, [flag]);

    if (flag === null || viewerLoading) return <Loading />;

    if (flag !== true) {
        return (
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '32px 16px 64px' }}>
                <Helmet><title>Matches | Opeari</title></Helmet>
                <div style={CARD}>
                    <h2 style={{ margin: '0 0 8px', fontSize: 22, color: '#1E6B4E' }}>Matches is on its way</h2>
                    <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: '#234536' }}>
                        Opeari introduces caregivers and families personally — thoughtfully, one pair at a
                        time. When your first introduction is ready, it will appear here.
                    </p>
                </div>
            </div>
        );
    }

    const pending = (intros || []).filter(i => i.status === 'pending');
    const connected = (intros || []).filter(i => i.status === 'connected');
    const isCaregiverSide = viewer?.member?.role === 'caregiver';

    return (
        <div style={{ maxWidth: 720, margin: '0 auto', padding: '32px 16px 64px' }}>
            <Helmet><title>Matches | Opeari</title></Helmet>
            <h2 style={{ margin: '0 0 6px', fontSize: 26, color: '#1E6B4E' }}>Your matches</h2>
            <p style={{ margin: '0 0 20px', fontSize: 15, lineHeight: 1.6, color: '#234536' }}>
                {isCaregiverSide
                    ? 'Families Opeari has introduced to you, chosen personally for fit — distance, ages, and the kind of care you offer.'
                    : 'Caregivers Opeari has introduced to your family, chosen personally for fit — distance, ages, and the kind of care you need.'}
            </p>

            {intros === null ? (
                <Loading />
            ) : intros.length === 0 ? (
                <div style={CARD}>
                    <h3 style={{ margin: '0 0 8px', fontSize: 18, color: '#1E6B4E' }}>No introductions yet</h3>
                    <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: '#234536' }}>
                        Opeari is a small, personal network, and every introduction is made by a person who
                        has looked at both sides. When a great fit comes along, your introduction will appear
                        here — there is nothing you need to do in the meantime.
                    </p>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {pending.map(i => <IntroCard key={i.id} intro={i} />)}
                    {connected.map(i => <IntroCard key={i.id} intro={i} />)}
                </div>
            )}

            <PreciseLocationCard zip={viewer?.member?.zip_code ?? null} />
        </div>
    );
}
