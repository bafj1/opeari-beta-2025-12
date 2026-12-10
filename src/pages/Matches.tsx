import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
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
    cardConnector,
    type IntroductionCard,
    type MyLocationState,
} from '../lib/matches';

// ── Matches (Layer 1, 2026-12-08 — built DARK) ──────────────
// The member Matches tab: the introductions Opeari makes
// personally, for caregivers and families alike. There is no
// browsing here and no self-matching in Layer 1 — a card exists
// only because the operator introduced the pair from the match
// console. Data comes from get_my_introductions() (migrations
// 20261208050000 + 20261208060000): names are first name + last
// initial until a pair is connected, and distance is a band,
// never a number. Behind the member_matches feature flag; with
// the flag off the tab is a parked card and no data is read.
//
// The card is Direction C, "The Village Card" (Breada's pick
// from the 2026-12-08 design exploration): the connection
// between the two people is the hero — a path drawn You → the
// person who connects you → them — the why-note is a note from
// Opeari, and status is a two-step stepper. A member's FIRST
// introduction (while it is their only one) is dressed as
// Direction A's introduction letter instead: a one-time
// welcome for the empty-to-first moment.

const GREEN = '#1E6B4E';
const INK = '#2E4B3C';
const MUTED = '#64806F';
const MINT = '#8BD7C7';
const MINT_SOFT = '#E4F5EF';
const CORAL = '#F8C3B3';
const CORAL_SOFT = '#FDEEE7';
const WARM = '#FFFAF5';
const LINE = '#DCEBE2';

const CARD: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
    padding: 24,
};

const VCARD: CSSProperties = {
    background: '#fff',
    border: `1px solid ${LINE}`,
    borderRadius: 24,
    boxShadow: '0 10px 24px rgba(30, 107, 78, 0.07)',
    padding: 20,
};

// ── Small pieces ─────────────────────────────────────────────

function PearMark({ size = 30 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden style={{ display: 'block', flexShrink: 0 }}>
            <circle cx="20" cy="20" r="20" fill={GREEN} />
            <path d="M20 12c1.8-2.4 4.4-3.2 6.5-3-.4 2.2-1.6 4.4-4 5.4" fill={MINT} />
            <path d="M20 13c-.2-1.5.2-2.8 1.2-4" stroke={MINT} strokeWidth="1.8" fill="none" strokeLinecap="round" />
            <ellipse cx="20" cy="25" rx="7.5" ry="8.5" fill={WARM} />
            <circle cx="17.2" cy="23.5" r="1.1" fill={GREEN} />
            <circle cx="22.8" cy="23.5" r="1.1" fill={GREEN} />
            <path d="M17.8 27.2c1.4 1.1 3 1.1 4.4 0" stroke={GREEN} strokeWidth="1.4" fill="none" strokeLinecap="round" />
        </svg>
    );
}

function PinIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden style={{ marginTop: 2, flexShrink: 0 }}>
            <path d="M12 22s-7-5.6-7-11a7 7 0 1 1 14 0c0 5.4-7 11-7 11z" fill={GREEN} />
            <circle cx="12" cy="11" r="2.6" fill={WARM} />
        </svg>
    );
}

function HeartIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden style={{ flexShrink: 0 }}>
            <path d="M12 20.7C6.4 16.9 3 13.6 3 9.9 3 7.2 5.1 5 7.8 5c1.7 0 3.3.9 4.2 2.3C12.9 5.9 14.5 5 16.2 5 18.9 5 21 7.2 21 9.9c0 3.7-3.4 7-9 10.8z" fill={GREEN} />
        </svg>
    );
}

function CalIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden style={{ flexShrink: 0 }}>
            <rect x="3" y="5" width="18" height="16" rx="4" fill={GREEN} />
            <rect x="3" y="5" width="18" height="5" rx="2.5" fill={MINT} />
            <circle cx="8.5" cy="14.5" r="1.4" fill={WARM} />
            <circle cx="12" cy="14.5" r="1.4" fill={WARM} />
            <circle cx="15.5" cy="14.5" r="1.4" fill={WARM} />
        </svg>
    );
}

function initialsOf(displayName: string): string {
    const tokens = displayName.replace(/[()]/g, '').split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return '?';
    if (tokens.length === 1) return tokens[0].charAt(0).toUpperCase();
    return (tokens[0].charAt(0) + tokens[1].charAt(0)).toUpperCase();
}

function firstNameOf(displayName: string): string {
    return displayName.split(/\s+/)[0] || displayName;
}

const AGE_SHORT: Record<string, string> = {
    infant: 'Infants',
    toddler: 'Toddlers',
    preschool: 'Preschoolers',
    school_age: 'School-age children',
    teen: 'Teens',
};

function shortAgeLabel(value: string): string {
    if (AGE_SHORT[value]) return AGE_SHORT[value];
    const full = AGE_GROUPS.find(g => g.value === value)?.label || value.replace(/_/g, ' ');
    return full.replace(/\s*\(.*\)\s*$/, '');
}

function joinWords(items: string[]): string {
    if (items.length <= 1) return items.join('');
    if (items.length === 2) return items.join(' & ');
    return items.slice(0, -1).join(', ') + ' & ' + items[items.length - 1];
}

function placeAndBand(intro: IntroductionCard): { place: string | null; band: string | null } {
    const other = intro.other;
    const zipInfo = other.zip_code ? lookupZip(other.zip_code) : null;
    return {
        place: other.neighborhood || zipInfo?.city || null,
        band: distanceBandLabel(other.distance_band),
    };
}

function agesFact(intro: IntroductionCard): string | null {
    const groups = intro.other.age_groups;
    if (!groups || groups.length === 0) return null;
    const words = joinWords(groups.map(shortAgeLabel));
    // Caregiver seat: these are the family's children. Family
    // seat: the ages the caregiver cares for.
    return intro.my_role === 'caregiver' ? `${words} at home` : words;
}

function arrangementsFact(intro: IntroductionCard): string | null {
    const types = intro.other.arrangement_types;
    if (!types || types.length === 0) return null;
    return types.map(arrangementLabel).join(' · ');
}

// ── The connection path ──────────────────────────────────────

/** The caption under the path, in words. Seat-aware: the same
 *  connector kind reads differently from each side. */
function pathCaption(intro: IntroductionCard): string {
    const conn = cardConnector(intro);
    const other = intro.other.display_name;
    switch (conn.kind) {
        case 'mutual':
            return `You and ${other} are both connected to ${conn.displayName}.`;
        case 'referrer':
            return intro.my_role === 'caregiver'
                ? `${conn.displayName} referred you to Opeari and knows ${other}.`
                : `${conn.displayName} referred ${other} to Opeari.`;
        case 'referred_other':
            return `You referred ${other} to Opeari.`;
        case 'referred_by_other':
            return `${other} referred you to Opeari.`;
        default:
            return 'Opeari introduced you personally.';
    }
}

/** The letter's shorter trust line (Direction A). */
function letterTrustLine(intro: IntroductionCard): string {
    const conn = cardConnector(intro);
    const other = intro.other.display_name;
    switch (conn.kind) {
        case 'mutual':
            return `You both know ${conn.displayName}.`;
        case 'referrer':
            return intro.my_role === 'caregiver'
                ? `${conn.displayName} referred you to Opeari.`
                : `Referred by ${conn.displayName}.`;
        case 'referred_other':
            return `You referred ${other} to Opeari.`;
        case 'referred_by_other':
            return `${other} referred you to Opeari.`;
        default:
            return 'Introduced by Opeari, personally.';
    }
}

function PathNode({ bg, color, border, label, children }: {
    bg: string; color: string; border?: string; label: string; children: ReactNode;
}) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, width: 64, flexShrink: 0 }}>
            <div style={{
                width: 44, height: 44, borderRadius: '50%', background: bg, color,
                border: border || 'none', boxSizing: 'border-box',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 12.5,
            }}>
                {children}
            </div>
            <span style={{ fontSize: 10.8, fontWeight: 600, color: MUTED, textAlign: 'center', lineHeight: 1.25 }}>
                {label}
            </span>
        </div>
    );
}

function ConnectionPath({ intro }: { intro: IntroductionCard }) {
    const conn = cardConnector(intro);
    const other = intro.other;
    const memberMid = (conn.kind === 'mutual' || conn.kind === 'referrer') && conn.displayName;
    const link: CSSProperties = { flex: 1, borderTop: `2.5px dotted ${MINT}`, marginTop: 21 };
    return (
        <>
            <div style={{ display: 'flex', alignItems: 'flex-start', margin: '18px 4px 6px' }}>
                <PathNode bg={CORAL} color="#7C3B21" label="You">You</PathNode>
                <div style={link} />
                {memberMid ? (
                    <PathNode bg={MINT_SOFT} color={GREEN} border={`2px solid ${MINT}`} label={conn.displayName as string}>
                        {initialsOf(conn.displayName as string)}
                    </PathNode>
                ) : (
                    <PathNode bg={GREEN} color={WARM} label="Opeari">
                        <PearMark size={30} />
                    </PathNode>
                )}
                <div style={link} />
                <PathNode bg={GREEN} color={WARM} label={other.display_name}>
                    {initialsOf(other.display_name)}
                </PathNode>
            </div>
            <p style={{ fontSize: 12.8, lineHeight: 1.5, color: MUTED, textAlign: 'center', margin: '2px 8px 15px' }}>
                {pathCaption(intro)}
            </p>
        </>
    );
}

function NoteBubble({ intro }: { intro: IntroductionCard }) {
    const body = intro.why_note
        ?? (intro.status === 'pending'
            ? 'Opeari is arranging this introduction personally. We will be in touch with the next step.'
            : null);
    if (!body) return null;
    return (
        <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', marginBottom: 15 }}>
            <div style={{ flexShrink: 0, marginTop: 2 }}><PearMark size={30} /></div>
            <div style={{ background: MINT_SOFT, borderRadius: '4px 18px 18px 18px', padding: '12px 14px', flex: 1 }}>
                <p style={{ margin: 0, fontSize: 11, fontWeight: 700, letterSpacing: 0.8, color: GREEN }}>
                    A NOTE FROM OPEARI
                </p>
                <p style={{ margin: '3px 0 0', fontSize: 14, lineHeight: 1.55, color: INK }}>{body}</p>
            </div>
        </div>
    );
}

function Stepper({ connected }: { connected: boolean }) {
    const dot: CSSProperties = { width: 9, height: 9, borderRadius: '50%', border: `2px solid ${MINT}`, boxSizing: 'border-box' };
    const dotOn: CSSProperties = { ...dot, background: GREEN, borderColor: GREEN };
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.8, fontWeight: 700, color: MUTED, whiteSpace: 'nowrap' }}>
            <span style={dotOn} />
            <span style={!connected ? { color: GREEN } : undefined}>Introduced</span>
            <span style={{ width: 14, height: 2.5, background: MINT, borderRadius: 2 }} />
            <span style={connected ? dotOn : dot} />
            <span style={connected ? { color: GREEN } : undefined}>Connected</span>
        </div>
    );
}

function CardCta({ intro, fullWidth }: { intro: IntroductionCard; fullWidth?: boolean }) {
    const connected = intro.status === 'connected';
    const style: CSSProperties = connected
        ? { background: GREEN, color: WARM, border: 'none' }
        : { background: '#fff', color: GREEN, border: `1.8px solid ${GREEN}` };
    return (
        <Link
            to={`/member/${intro.other.member_id}`}
            style={{
                ...style,
                display: 'block',
                marginLeft: fullWidth ? 0 : 'auto',
                flex: fullWidth ? undefined : '1 1 118px',
                width: fullWidth ? '100%' : undefined,
                textAlign: 'center', borderRadius: 999, textDecoration: 'none',
                padding: fullWidth ? '13px 18px' : '10px 12px',
                fontSize: fullWidth ? 14.5 : 13.2, fontWeight: 600, boxSizing: 'border-box',
                whiteSpace: 'nowrap',
            }}
        >
            {connected ? 'Say hello' : `Meet ${firstNameOf(intro.other.display_name)}`}
        </Link>
    );
}

function AvatarDisc({ intro, size }: { intro: IntroductionCard; size: number }) {
    const other = intro.other;
    const ring: CSSProperties = {
        width: size, height: size, borderRadius: '50%', flexShrink: 0, overflow: 'hidden',
        border: `3px solid ${MINT_SOFT}`, boxShadow: `0 0 0 1.5px ${MINT}`, boxSizing: 'border-box',
    };
    if (other.avatar_url) {
        return <img src={other.avatar_url} alt="" style={{ ...ring, objectFit: 'cover' }} />;
    }
    return (
        <div aria-hidden style={{
            ...ring, background: 'linear-gradient(140deg, #E4F5EF, #FDEEE7)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, color: GREEN, fontSize: size * 0.3,
        }}>
            {initialsOf(other.display_name)}
        </div>
    );
}

// ── Direction C — the Village Card ───────────────────────────

function VillageCard({ intro }: { intro: IntroductionCard }) {
    const other = intro.other;
    const { place, band } = placeAndBand(intro);
    const connected = intro.status === 'connected';
    const ages = agesFact(intro);
    const arrangements = arrangementsFact(intro);

    return (
        <div style={VCARD}>
            <div style={{ display: 'flex', gap: 13, alignItems: 'center' }}>
                <AvatarDisc intro={intro} size={74} />
                <div style={{ minWidth: 0 }}>
                    <h3 style={{ margin: 0, fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 21, color: GREEN, lineHeight: 1.15 }}>
                        {other.display_name}
                    </h3>
                    {(place || band) && (
                        <p style={{ margin: '4px 0 0', display: 'flex', gap: 5, alignItems: 'flex-start', fontSize: 12.8, color: MUTED, lineHeight: 1.4 }}>
                            <PinIcon />
                            <span>{[place, band].filter(Boolean).join(' · ')}</span>
                        </p>
                    )}
                </div>
            </div>

            <ConnectionPath intro={intro} />
            <NoteBubble intro={intro} />

            {(ages || arrangements) && (
                <div style={{ borderTop: `1.5px dashed ${LINE}`, paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {ages && (
                        <p style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.3, fontWeight: 500, color: INK }}>
                            <HeartIcon /><span>{ages}</span>
                        </p>
                    )}
                    {arrangements && (
                        <p style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.3, fontWeight: 500, color: INK }}>
                            <CalIcon /><span>{arrangements}</span>
                        </p>
                    )}
                </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 15, flexWrap: 'wrap', rowGap: 10 }}>
                <Stepper connected={connected} />
                <CardCta intro={intro} />
            </div>
        </div>
    );
}

// ── Direction A graft — the first introduction, as a letter ──

function LetterCard({ intro }: { intro: IntroductionCard }) {
    const other = intro.other;
    const { place, band } = placeAndBand(intro);
    const connected = intro.status === 'connected';
    const ages = agesFact(intro);
    const arrangements = arrangementsFact(intro);
    const psParts = [place, band, ages, arrangements].filter(Boolean) as string[];
    const body = intro.why_note
        ?? (connected
            ? 'A wonderful fit — we are so glad you two are connected.'
            : 'Opeari is arranging your first hello, and will be in touch with the next step.');

    return (
        <div style={{ ...VCARD, borderRadius: 22, padding: '20px 22px 22px', position: 'relative', textAlign: 'center' }}>
            <div style={{
                position: 'absolute', top: 14, right: 14, transform: 'rotate(5deg)',
                fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 10.5, letterSpacing: 1.2,
                padding: '6px 10px', borderRadius: 8, border: '1.6px dashed currentColor',
                color: connected ? GREEN : '#A34A24', background: connected ? MINT_SOFT : CORAL_SOFT,
            }}>
                {connected ? 'CONNECTED' : 'INTRODUCED'}
            </div>
            <div style={{
                display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'center',
                marginTop: 32, marginBottom: 18, color: GREEN,
                fontSize: 10, fontWeight: 700, letterSpacing: 1.8, whiteSpace: 'nowrap',
            }}>
                <span style={{ width: 24, height: 1, background: MINT }} />
                AN OPEARI INTRODUCTION
                <span style={{ width: 24, height: 1, background: MINT }} />
            </div>
            <div style={{
                width: 118, height: 118, borderRadius: '50%', margin: '0 auto 12px', padding: 5,
                background: `linear-gradient(140deg, ${MINT}, ${CORAL})`, boxSizing: 'border-box',
            }}>
                <div style={{ width: '100%', height: '100%', borderRadius: '50%', overflow: 'hidden', background: '#fff' }}>
                    {other.avatar_url ? (
                        <img src={other.avatar_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                        <div aria-hidden style={{
                            width: '100%', height: '100%', background: 'linear-gradient(140deg, #E4F5EF, #FDEEE7)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, color: GREEN, fontSize: 34,
                        }}>
                            {initialsOf(other.display_name)}
                        </div>
                    )}
                </div>
            </div>
            <h3 style={{ margin: '0 0 7px', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 23, color: GREEN }}>
                {other.display_name}
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 13, fontWeight: 600, color: GREEN, lineHeight: 1.45 }}>
                {letterTrustLine(intro)}
            </p>
            <p style={{
                margin: 0, fontSize: 15, lineHeight: 1.62, fontStyle: 'italic', color: INK,
                textAlign: 'left', background: WARM, borderRadius: 14, padding: '14px 16px',
            }}>
                &ldquo;{body}&rdquo;
            </p>
            <p style={{ margin: '13px 2px 0', textAlign: 'left', fontSize: 13.5, color: MUTED, lineHeight: 1.5 }}>
                Warmly,<br />
                <strong style={{ color: INK }}>The Opeari Team</strong>
            </p>
            {psParts.length > 0 && (
                <p style={{
                    margin: '15px 0 0', textAlign: 'left', fontSize: 12.8, lineHeight: 1.55, color: MUTED,
                    borderTop: `1.5px dashed ${LINE}`, paddingTop: 12,
                }}>
                    <strong>P.S.</strong> {psParts.join(' · ')}
                </p>
            )}
            <div style={{ marginTop: 16 }}>
                <CardCta intro={intro} fullWidth />
            </div>
            {intro.why_note && (
                <p style={{ margin: '10px 0 0', fontSize: 12, color: MUTED, lineHeight: 1.45 }}>
                    {connected
                        ? 'You are connected — say hello any time.'
                        : 'Opeari is arranging your first hello — we will be in touch with the next step.'}
                </p>
            )}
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
    // The first introduction a member ever receives — while it
    // is their only one — is presented as the introduction
    // letter (Direction A graft). From the second on, every
    // card is a Village Card.
    const firstIntro = intros && intros.length === 1 ? intros[0] : null;

    return (
        <div style={{ maxWidth: 720, margin: '0 auto', padding: '32px 16px 64px' }}>
            <Helmet><title>Matches | Opeari</title></Helmet>
            <h2 style={{ margin: '0 0 6px', fontSize: 26, color: '#1E6B4E' }}>Your matches</h2>
            <p style={{ margin: '0 0 20px', fontSize: 15, lineHeight: 1.6, color: '#234536' }}>
                {isCaregiverSide
                    ? 'Families Opeari has introduced to you — each one personally, for a reason.'
                    : 'People Opeari has introduced to your family — each one personally, for a reason.'}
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
            ) : firstIntro ? (
                <LetterCard intro={firstIntro} />
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                    {pending.map(i => <VillageCard key={i.id} intro={i} />)}
                    {connected.map(i => <VillageCard key={i.id} intro={i} />)}
                </div>
            )}

            <PreciseLocationCard zip={viewer?.member?.zip_code ?? null} />
        </div>
    );
}
