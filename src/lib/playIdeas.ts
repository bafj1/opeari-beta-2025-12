// ── Play ideas + age-band care notes (build #22) ──────────────────────
// Static, write-once content (drafted in the full-loop audit of
// 2026-11-29, appendix §5). The band is chosen from the child's
// birthday. Two hard rules, from the product design:
//   1. The child's own brief (the parent's food / sleep / diaper
//      instructions) ALWAYS outranks these notes — surfaces render the
//      brief first and label band content as general suggestions.
//   2. Band content deliberately contains NO feeding volumes, wake
//      windows, or nap durations — those vary too much and belong to
//      the brief, never to a generic table.

export interface PlayActivity {
    id: string;
    name: string;
    detail: string;
    /** What the parent might set out in advance. */
    setOut: string | null;
}

export interface AgeBand {
    id: string;
    label: string; // "2–3 years"
    minMonths: number; // inclusive
    maxMonths: number; // exclusive
    activities: PlayActivity[];
    careNotes: string[];
}

export const AGE_BANDS: AgeBand[] = [
    {
        id: '0-6m',
        label: '0–6 months',
        minMonths: 0,
        maxMonths: 6,
        activities: [
            { id: 'tummy-time', name: 'Tummy time', detail: 'On a blanket on the floor, face to face, 2–5 min at a time.', setOut: 'a blanket' },
            { id: 'faces-voices', name: 'Faces & voices', detail: 'Hold baby ~8–12 inches away, talk, sing, make faces; pause and let them answer.', setOut: null },
            { id: 'contrast-tracking', name: 'High-contrast show-and-tell', detail: 'Slowly move a black-and-white picture or book side to side for tracking.', setOut: 'a bold-pattern book or card' },
            { id: 'narrated-changes', name: 'Narrated diaper changes', detail: "Talk through what's happening — it's language exposure, not downtime.", setOut: null },
            { id: 'gentle-motion', name: 'Gentle motion', detail: 'Slow rocking or walking with baby held securely; narrate the house ("this is the kitchen").', setOut: null },
            { id: 'mirror-time', name: 'Mirror time', detail: 'Baby on the floor in front of a mirror for a few minutes.', setOut: 'a mirror' },
        ],
        careNotes: [
            'Most families follow back-to-sleep, every sleep — flat, firm surface, nothing soft in the sleep space.',
            "Feeding amounts and timing come from the parents' brief — follow it exactly and log every feed.",
            'Young babies eat and sleep on short cycles; a calm, slow pace is the whole job at this age.',
        ],
    },
    {
        id: '6-12m',
        label: '6–12 months',
        minMonths: 6,
        maxMonths: 12,
        activities: [
            { id: 'peekaboo', name: 'Peekaboo', detail: 'Hands, a cloth, behind the couch — endless at this age.', setOut: 'a cloth or blanket' },
            { id: 'stack-knock', name: 'Stack & knock down', detail: 'Blocks or plastic cups; the knocking down is the point.', setOut: 'cups or blocks' },
            { id: 'fill-dump', name: 'Fill & dump', detail: 'Soft objects into a basket, dump, repeat.', setOut: 'a basket and soft toys' },
            { id: 'water-play-6-12', name: 'Water play (seated, supervised)', detail: 'Shallow tray of water on a towel, cups to pour. Eyes on baby at all times around water.', setOut: 'a tray, cups, and a towel' },
            { id: 'roll-ball', name: 'Roll the ball', detail: 'Sit facing each other, roll a soft ball back and forth.', setOut: 'a soft ball' },
            { id: 'board-books', name: 'Board books together', detail: 'Board books to hold, mouth, and "read" together — chewing counts.', setOut: 'board books' },
        ],
        careNotes: [
            'Choking hazards: cut grapes, cherry tomatoes, and hot dogs lengthwise into quarters; whole nuts, popcorn, and hard candy are not for under-4s — keep them away entirely at this age.',
            'No honey before 12 months — including in baked goods and on pacifiers.',
            "Sleep follows the parents' schedule if they've set one — the brief outranks any generic schedule.",
        ],
    },
    {
        id: '12-18m',
        label: '12–18 months',
        minMonths: 12,
        maxMonths: 18,
        activities: [
            { id: 'push-pull', name: 'Push & pull parade', detail: 'A push toy, or a box with a string, pulled around the room.', setOut: 'a push toy or box' },
            { id: 'scribble', name: 'Scribble time', detail: 'Fat crayons on big paper taped to the table or floor.', setOut: 'paper and washable crayons' },
            { id: 'courier', name: 'Fill, dump, carry', detail: 'Toddlers this age are couriers — give them things to transport.', setOut: 'a bag or basket and soft items' },
            { id: 'simple-puzzles', name: 'Simple puzzles & shape sorters', detail: '2–4 piece puzzles; celebrate attempts, not just fits.', setOut: 'a puzzle or shape sorter' },
            { id: 'dance-break', name: 'Dance break', detail: "One song, freeze when it stops (they'll just dance — that's fine).", setOut: 'music' },
            { id: 'pouring-station', name: 'Water pouring station', detail: 'Two cups and a shallow bin, outside or on towels.', setOut: 'cups, a bin, and a towel' },
        ],
        careNotes: [
            'Most families do a small-object sweep at this age — coins, batteries, magnets, and grapes within reach are the usual finds; button batteries are an emergency if swallowed.',
            "Climbing is the headline skill and the headline risk — stay within arm's reach of new climbers.",
            'One nap or two varies by child at this age — the brief decides.',
        ],
    },
    {
        id: '18-24m',
        label: '18–24 months',
        minMonths: 18,
        maxMonths: 24,
        activities: [
            { id: 'dough-play', name: 'Play dough', detail: 'Roll, squish, stamp with cups and forks.', setOut: 'dough and cookie cutters or cups' },
            { id: 'stickers', name: 'Sticker pages', detail: 'Big stickers on paper; peeling is the fine-motor work.', setOut: 'stickers and paper' },
            { id: 'pretend-feeding', name: 'Pretend feeding', detail: 'Feed a stuffed animal with a spoon and cup; take its "order."', setOut: 'a stuffed animal and play dishes' },
            { id: 'matching-pairs', name: 'Matching pairs', detail: 'Match socks, lids to containers, or picture cards.', setOut: 'household pairs' },
            { id: 'tunnel-fort', name: 'Tunnel & fort', detail: 'Couch cushions and a blanket; crawl through, hide, reappear.', setOut: 'cushions and a blanket' },
            { id: 'helping-jobs', name: 'Helping jobs', detail: 'Carry napkins to the table, put soft toys in the bin — toddlers this age want real work.', setOut: null },
        ],
        careNotes: [
            'Tantrums are normal at this age — most families prefer redirecting and offering a choice of two good options over discipline; follow the brief if it says otherwise.',
            'Diaper checks roughly every 2 hours, and right before any sleep.',
            "Language is exploding — narrate and name things; it looks like nothing and it's the main event.",
        ],
    },
    {
        id: '2-3y',
        label: '2–3 years',
        minMonths: 24,
        maxMonths: 36,
        activities: [
            { id: 'drawing-together', name: 'Drawing together', detail: 'Sitter draws, child directs ("draw a dog!") — or color side by side.', setOut: 'paper and crayons or markers' },
            { id: 'memory-lite', name: 'Matching & memory-lite', detail: '4–6 cards face down, find the pairs.', setOut: 'any paired cards or objects' },
            { id: 'dance-party', name: 'One-song dance party', detail: 'Pick a song, dance, freeze at the end.', setOut: 'music' },
            { id: 'building-challenge', name: 'Building challenge', detail: '"Can we build a tower taller than your knee?"', setOut: 'blocks' },
            { id: 'pretend-picnic', name: 'Pretend picnic', detail: 'Set out play food (or real snack items before snack) and serve each other.', setOut: 'play food and plates' },
            { id: 'sticker-story', name: 'Sticker story', detail: 'Stickers placed on paper become a story the sitter narrates back.', setOut: 'stickers and paper' },
        ],
        careNotes: [
            "Diaper checks roughly every 2 hours; if potty training has started, the brief will say how — follow its exact routine.",
            'Nap timing comes from the brief — never from a generic schedule.',
            'Big feelings and running off are the age — most families prefer calm redirection to a table activity over chase games; house rules are in the brief and outrank everything here.',
        ],
    },
    {
        id: '3-4y',
        label: '3–4 years',
        minMonths: 36,
        maxMonths: 48,
        activities: [
            { id: 'simple-games', name: 'Simple board & card games', detail: "Matching games, race games; losing gracefully is coached, not assumed.", setOut: "the family's game" },
            { id: 'story-back-forth', name: 'Story back-and-forth', detail: 'Sitter starts ("Once there was a bear who lost his…"), child continues, alternate.', setOut: null },
            { id: 'build-describe', name: 'Build & describe', detail: 'Build something, then the child "gives a tour" of it.', setOut: 'blocks or magna-tiles' },
            { id: 'scavenger-hunt', name: 'Scavenger hunt (indoor)', detail: '"Find something red / soft / round" — three at a time.', setOut: null },
            { id: 'cutting-gluing', name: 'Cutting & gluing practice', detail: 'Safety scissors on paper strips, glue-stick collage.', setOut: 'safety scissors, paper, and a glue stick' },
            { id: 'baking-help', name: 'Baking help', detail: 'Washing fruit, stirring, pouring pre-measured ingredients.', setOut: 'whatever the family already planned' },
        ],
        careNotes: [
            '"I do it myself" is the developmental headline — most families build in extra minutes rather than taking over.',
            "Bathroom independence varies widely at this age — the brief, not the child, says what's expected.",
            'Screen expectations differ by family and live in the brief; the default suggestion is activities first.',
        ],
    },
    {
        id: '4-6y',
        label: '4–6 years',
        minMonths: 48,
        maxMonths: 84,
        activities: [
            { id: 'card-games-rules', name: 'Card games with rules', detail: 'Go Fish, Uno-style; real turn-taking and winning/losing.', setOut: 'cards' },
            { id: 'draw-write', name: 'Draw & write', detail: 'Draw a picture, dictate or write a caption; the sitter writes their words verbatim.', setOut: 'paper and pencils' },
            { id: 'science-lite', name: 'Science-lite', detail: 'Sink-or-float predictions in a bowl of water; ice-melting races.', setOut: 'a bowl and household objects' },
            { id: 'obstacle-course', name: 'Obstacle course (furniture-safe)', detail: 'Cushions to jump between, a tape line to balance on.', setOut: "cushions and painter's tape" },
            { id: 'board-strategy', name: 'Board games & simple strategy', detail: "The family's shelf; the sitter plays to enjoy, not to let them win.", setOut: 'family games' },
            { id: 'reading-together', name: 'Reading together, their pick', detail: 'They choose; read with voices; early readers may "read" the memorized parts.', setOut: 'books' },
        ],
        careNotes: [
            "School-age kids negotiate — most families prefer the sitter to hold the brief's limits warmly and note disagreements in the summary rather than relitigating rules mid-session.",
            'Homework and reading routines, if any, are in the brief with times.',
            'Independence grows fast at this age — agreed boundaries (which rooms, yard, doors) come from the brief, confirmed at arrival.',
        ],
    },
];

/** Whole months old from a YYYY-MM-DD birthday, or null. */
export function ageInMonths(birthday: string | null | undefined): number | null {
    if (!birthday) return null;
    const birth = new Date(`${birthday}T12:00:00`);
    if (Number.isNaN(birth.getTime())) return null;
    const now = new Date();
    let months = (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth());
    if (now.getDate() < birth.getDate()) months -= 1;
    return months < 0 ? null : months;
}

/** The age token captured on a care need ("8 mo" under a year, else
 *  whole years), or null when the row carries no usable age.
 *  Kids rows are written with birth_year / birth_month (onboarding
 *  and Settings never write birthday), so reading birthday alone
 *  left every modern child's age off the need (Dec 10 golden path).
 *  Exact birthday first, then year+month, then year alone — a
 *  year-only age is the calendar-year difference, the same reading
 *  the accepted job/incoming cards already use, so it can be off
 *  by one around a birthday; a child born this year with no month
 *  stays ageless rather than "0". */
export function ageTokenFromKid(
    kid: { birthday?: string | null; birth_year?: number | null; birth_month?: number | null },
    now: Date = new Date(),
): string | null {
    let months: number | null = null;
    if (kid.birthday) {
        const birth = new Date(`${kid.birthday}T12:00:00`);
        if (!Number.isNaN(birth.getTime())) {
            months = (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth());
            if (now.getDate() < birth.getDate()) months -= 1;
        }
    }
    if (months === null && kid.birth_year && kid.birth_month && kid.birth_month >= 1 && kid.birth_month <= 12) {
        months = (now.getFullYear() - kid.birth_year) * 12 + (now.getMonth() + 1 - kid.birth_month);
    }
    if (months !== null) {
        if (months < 0) return null;
        return months < 12 ? `${months} mo` : `${Math.floor(months / 12)}`;
    }
    if (kid.birth_year) {
        const years = now.getFullYear() - kid.birth_year;
        return years >= 1 ? `${years}` : null;
    }
    return null;
}

export function bandForBirthday(birthday: string | null | undefined): AgeBand | null {
    const months = ageInMonths(birthday);
    if (months === null) return null;
    return AGE_BANDS.find(b => months >= b.minMonths && months < b.maxMonths) || null;
}

export function activityById(id: string): PlayActivity | null {
    for (const band of AGE_BANDS) {
        const found = band.activities.find(a => a.id === id);
        if (found) return found;
    }
    return null;
}

/** Bands for a set of children (deduped, youngest first). */
export function bandsForKids(kids: { birthday?: string | null }[]): AgeBand[] {
    const seen = new Map<string, AgeBand>();
    for (const kid of kids) {
        const band = bandForBirthday(kid.birthday);
        if (band) seen.set(band.id, band);
    }
    return [...seen.values()].sort((a, b) => a.minMonths - b.minMonths);
}
