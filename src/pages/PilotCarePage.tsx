// ── PILOT ONLY — never merge to main as-is ────────────────────────────
// Preview-only route (/pilot-care-page) for the care-page redesign
// pilot on the v1-rebuild branch. It renders the new care-brief
// components (SafetyStrip, PlayIdeasCard, KidCareCard) with a
// FICTIONAL three-child family so the founder can judge the dense
// case honestly: three children, three different allergy pictures,
// three different nap patterns, long notes. Nothing here reads or
// writes the database; every name and detail below is invented.

import { Helmet } from 'react-helmet-async';
import { KidCareCard, PlayIdeasCard, SafetyStrip } from '../components/sits/CareBrief';
import type { CareKid } from '../components/sits/CareBrief';
import { activityById, bandsForKids } from '../lib/playIdeas';

const FICTIONAL_KIDS: CareKid[] = [
    {
        id: 'pilot-maya',
        first_name: 'Maya',
        birthday: '2020-09-14',
        allergies: ['Peanuts'],
        allergy_notes: 'EpiPen is in the kitchen drawer by the sink. Use it for trouble breathing, swelling, or vomiting after eating — then call 911, then the parents. No baked goods from outside the house unless a parent packed them.',
        nap_schedule: 'no_nap',
        leaving_house: 'park_beach',
        favorite_foods: 'Plain pasta, apple slices (no peanut butter), cheese sticks. Picky about sauces — serve them on the side.',
        daily_routines: 'School pickup is handled by a parent today. Homework folder goes on the kitchen counter. Reading for 20 minutes before dinner, her pick.',
        bedtime: 'Lights out 7:45 PM — one chapter read aloud, then her audiobook on low.',
        weight_range: '35-45',
        special_needs: 'Needs a five-minute warning before any transition or leaving an activity; surprise changes lead to tears. Sunscreen before any outside time — it is in her backpack side pocket.',
        personality_notes: 'A careful, funny big sister. Loves drawing maps of the house and being the one who knows where things are. Will try to negotiate bedtime like a lawyer — hold it warmly.',
    },
    {
        id: 'pilot-leo',
        first_name: 'Leo',
        birthday: '2023-05-02',
        allergies: ['Dairy'],
        allergy_notes: 'Milk, cheese, butter, and yogurt bring out hives within about 20 minutes. His oat milk is in the fridge door, blue cap. Benadryl is in the bathroom cabinet if hives appear, and text the parents right away.',
        nap_schedule: '12:30 – 2:00 PM',
        leaving_house: 'walks_nearby',
        favorite_foods: 'Chicken nuggets, banana, oat-milk mac and cheese from the freezer. Will eat almost anything cut into sticks.',
        daily_routines: 'Lunch around 11:45, then books on the couch, then nap. He wakes up slow — cuddles first, snack after. Potty practice after meals; pull-ups are in the bathroom basket.',
        bedtime: 'In bed by 7:15 PM if the nap ran short, 7:45 if he slept the full nap.',
        weight_range: '25-35',
        special_needs: 'Speech is still coming along — he uses some signs: more, all done, help. Eczema on his elbows; the cream is on his dresser, apply after the bath or if he is scratching.',
        personality_notes: 'A joyful copycat of his big sister. Loves trucks, dumping bins of toys, and being chased around the kitchen island. Redirect with a job — he loves carrying things.',
    },
    {
        id: 'pilot-june',
        first_name: 'June',
        birthday: '2026-03-29',
        allergies: [],
        allergy_notes: null,
        nap_schedule: '2_naps',
        leaving_house: 'stay_home',
        favorite_foods: 'Bottles are prepped in the fridge, dated — warm the morning one first. Just starting solids: sweet potato and banana, parent-prepped portions only.',
        daily_routines: 'Morning nap usually lands around 9:30, afternoon nap around 1:30 — watch for eye-rubbing. Tummy time after every diaper change. Bottles roughly every three hours; log each one as an update.',
        bedtime: 'Down by 6:45 PM — sleep sack is on the dresser, sound machine on, door pulled to.',
        weight_range: '15-20',
        special_needs: 'Back to sleep, every sleep, nothing in the crib but June. No honey in anything, including baked goods. She is rolling both ways now — never leave her on the couch or bed, even for a second.',
        personality_notes: 'A mellow, smiley baby who loves faces and being sung to. Fusses most when overtired — when in doubt, try the nap routine early.',
    },
];

const HOUSE_SECTIONS: { title: string; lines: string[] }[] = [
    {
        title: 'Arrival & getting in',
        lines: [
            '1234 Example Lane · Maplewood',
            'Come in through the side gate; the front steps are being repaired. Parking is fine anywhere on the street.',
        ],
    },
    {
        title: 'WiFi & codes',
        lines: ['WiFi: ExampleHome — the password is on the fridge note.', 'Garage code is in the family\u2019s packet for the day.'],
    },
    {
        title: 'Around the house',
        lines: [
            'Snacks in the pantry are fair game for everyone. The dog, Biscuit, is friendly and stays downstairs.',
            'Hills and terrain: flat street, easy stroller walking.',
        ],
    },
];

export default function PilotCarePage() {
    const chosenIdeas = ['draw-write', 'stack-knock', 'tummy-time']
        .map(activityById)
        .filter((a): a is NonNullable<typeof a> => !!a);
    const kidBands = bandsForKids(FICTIONAL_KIDS);
    return (
        <div style={{ minHeight: '100vh', background: '#FFFAF5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Care Page Pilot | Opeari</title>
            </Helmet>
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24, boxSizing: 'border-box' }}>
                <section style={{ background: '#1E6B4E', borderRadius: 20, padding: '18px 20px' }}>
                    <h1 style={{ fontSize: 18, fontWeight: 700, color: '#FFFAF5', margin: '0 0 6px' }}>
                        Care page pilot — design preview
                    </h1>
                    <p style={{ fontSize: 13.5, color: '#D8F5E5', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                        A fictional family of three, invented for this preview — different allergies, different naps, long
                        notes — so the busiest version of the new care page can be judged honestly. Nothing here is real data.
                    </p>
                </section>

                <SafetyStrip kids={FICTIONAL_KIDS} />

                <PlayIdeasCard chosenIdeas={chosenIdeas} kidBands={kidBands} />

                <section style={{ background: '#fff', borderRadius: 20, padding: 22, boxShadow: '0 2px 10px rgba(30, 107, 78, 0.06)' }}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>Care details</h2>
                    <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 10px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                        Care notes
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {FICTIONAL_KIDS.map((kid, i) => (
                            <KidCareCard key={kid.id} kid={kid} index={i} />
                        ))}
                    </div>
                    {HOUSE_SECTIONS.map(section => (
                        <div key={section.title} style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                                {section.title}
                            </h3>
                            {section.lines.map((line, idx) => (
                                <p key={idx} style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                    {line}
                                </p>
                            ))}
                        </div>
                    ))}
                </section>

                <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0, textAlign: 'center' }}>
                    End of pilot — the family, the children, and every detail above are invented.
                </p>
            </div>
        </div>
    );
}
