// One-time self-heal for stale lazy chunks after a deploy.
//
// When a new build ships, chunk file names change. A tab still running
// the previous bundle then fails to load a route chunk (the old file is
// gone) and the dynamic import rejects. Reloading once picks up the
// fresh build and fixes it invisibly. The sessionStorage timestamp
// guard makes sure a genuinely broken build can never reload-loop:
// after one reload inside the guard window, callers fall through to
// the normal error screen instead.

const RELOAD_FLAG_KEY = 'opeari:chunk-reload-at';

// How long a reload suppresses further auto-reloads, and how long a
// fresh boot must stay healthy before the flag is cleared again.
export const CHUNK_RELOAD_GUARD_MS = 30_000;

const CHUNK_ERROR_SIGNATURES = [
    'Failed to fetch dynamically imported module',
    'Importing a module script failed',
    'Loading chunk',
    'ChunkLoadError',
];

// True when an error looks like a failed lazy-chunk load rather than an
// ordinary in-app crash: the standard browser/Vite messages, matched
// against both the error message and its name (ChunkLoadError is a
// name, not a message).
export function isChunkLoadError(error: unknown): boolean {
    if (!error) return false;
    const name = error instanceof Error ? error.name : '';
    const message = error instanceof Error ? error.message : String(error);
    return CHUNK_ERROR_SIGNATURES.some(
        (signature) => message.includes(signature) || name.includes(signature),
    );
}

// Attempts the single guarded reload. Returns true when a reload was
// triggered (the page is going away); false when the guard blocks it —
// a reload already happened inside the guard window, or storage is
// unavailable so the guard cannot be honored.
export function reloadOnceForChunkError(): boolean {
    try {
        const last = Number(sessionStorage.getItem(RELOAD_FLAG_KEY) ?? 0);
        if (Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_GUARD_MS) {
            return false;
        }
        sessionStorage.setItem(RELOAD_FLAG_KEY, String(Date.now()));
    } catch {
        return false;
    }
    window.location.reload();
    return true;
}

// Clears the reload flag. Called once a boot has stayed healthy for the
// guard window (see main.tsx), so a future deploy can self-heal again
// while a failure inside the window still trips the guard.
export function clearChunkReloadFlag(): void {
    try {
        sessionStorage.removeItem(RELOAD_FLAG_KEY);
    } catch {
        // Storage unavailable — nothing to clear.
    }
}
