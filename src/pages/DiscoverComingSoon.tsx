import { Link } from 'react-router-dom';

export default function DiscoverComingSoon() {
    return (
        <div className="min-h-screen bg-[#fffaf5]" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
            <div className="max-w-xl mx-auto px-4" style={{ paddingTop: '120px' }}>
                <div
                    className="bg-white rounded-[20px] p-8 text-center"
                    style={{ border: '1px solid #8BD7C7', boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)' }}
                >
                    <h1 className="text-xl font-bold text-[#1e6b4e] mb-2">Discover</h1>
                    <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif', lineHeight: 1.6 }}>
                        Discover is coming soon — Opeari is starting with your own trusted sitters.
                        In the meantime, the fastest way to grow your village is to bring the
                        sitters you already trust with you.
                    </p>
                    {/* Build #22: the page used to dead-end. Two real
                        next steps instead. */}
                    <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 20 }}>
                        <Link
                            to="/connections"
                            style={{
                                background: '#1E6B4E', color: '#fff', fontSize: 13, fontWeight: 700,
                                padding: '12px 22px', borderRadius: 50, textDecoration: 'none',
                                fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            Invite a sitter you trust
                        </Link>
                        <Link
                            to="/care-needs"
                            style={{
                                background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                fontSize: 13, fontWeight: 700, padding: '12px 22px', borderRadius: 50,
                                textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            Add a childcare need
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
