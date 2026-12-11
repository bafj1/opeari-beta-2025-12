import { useCallback, useEffect, useState } from 'react';
import Loading from '../components/common/Loading';
import IntroductionCard from '../components/introductions/IntroductionCard';
import { fetchIntroductions, introStrings, respondToIntroduction, type IntroductionsData } from '../lib/introductions';
import { useLang } from '../lib/i18n';

export default function Introductions() {
    const lang = useLang(); const S = introStrings(lang);
    const [data, setData] = useState<IntroductionsData | null>(null);
    const [busy, setBusy] = useState(false); const [error, setError] = useState('');
    const load = useCallback(() => fetchIntroductions().then(setData), []);
    useEffect(() => { load(); }, [load]);
    if (!data) return <Loading />;
    const respond = async (id: string, r: 'interested' | 'declined') => {
        setBusy(true); setError('');
        if (await respondToIntroduction(id, r)) await load(); else setError(S.error);
        setBusy(false);
    };
    return <main style={{ background: '#FFFAF5', minHeight: '70vh', padding: '28px 16px 56px' }}>
        <div style={{ maxWidth: 620, margin: '0 auto', display: 'grid', gap: 18 }}>
            <h1 style={{ fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E', fontSize: 32, margin: 0 }}>{S.title}</h1>
            {!data.pilot || data.cards.length === 0
                ? <section style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 24, padding: 24, textAlign: 'center' }}>
                    <img src="/opeari-waving.webp" alt="" style={{ width: 110, height: 110, objectFit: 'contain' }} />
                    <p style={{ color: '#2E4B3C', lineHeight: 1.6 }}>{data.pilot ? S.empty : S.notPilot}</p>
                  </section>
                : data.cards.map(c => <IntroductionCard key={c.id} card={c} sessionReady={data.session_ready} lang={lang} onRespond={respond} busy={busy} />)}
            {error && <p role="alert" style={{ color: '#9A3B2E' }}>{error}</p>}
        </div>
    </main>;
}
