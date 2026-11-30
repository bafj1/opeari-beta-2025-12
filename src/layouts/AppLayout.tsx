import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Header from '../components/common/Header';
import TabBar from '../components/common/TabBar';

export default function AppLayout() {
    const location = useLocation();

    useEffect(() => {
        if (location.hash === '#main-content') {
            requestAnimationFrame(() => {
                document.getElementById('main-content')?.focus();
            });
            return;
        }
        // In-page anchors carried by the tab bar (the caregiver Jobs
        // tab lands on /village#jobs): scroll the section into view
        // once the page has had a beat to render it.
        if (location.hash && location.hash.length > 1) {
            const id = location.hash.slice(1);
            const t = setTimeout(() => {
                document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 350);
            return () => clearTimeout(t);
        }
    }, [location.key, location.hash]);

    return (
        <div className="min-h-screen flex flex-col">
            <Header />
            <main
                id="main-content"
                className={`flex-grow pt-24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1e6b4e]`}
                tabIndex={-1}
                // Navigation pilot: the fixed bottom TabBar overlays
                // the page end, so app pages carry clearance for it
                // (bar height + the phone's safe-area inset). The old
                // marketing-style footer (brand + link row) no longer
                // renders inside the app — its destinations live in
                // the tab bar and on the More page now, so the app
                // never shows two competing bottom bars.
                style={{ paddingBottom: 'calc(96px + env(safe-area-inset-bottom))' }}
            >
                {/* pt-24 to account for the fixed header — the same on
                    every app page since build #22 unified the header
                    (home included; its dashboards no longer carry
                    their own). */}
                <Outlet />
            </main>
            <TabBar />
        </div>
    );
}
