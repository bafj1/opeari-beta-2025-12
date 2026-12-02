import { supabase } from './supabase';

// ── Photo uploads: ONE pipeline for every photo (build #7) ──────
// Before this build the two upload surfaces each had their own
// chain: the care-photo composer (build #21's timeout-raced
// re-encode, 2048px cap) and the Settings avatar crop (full-
// resolution crop output, no cap, no landing check, a decode that
// could hang forever). Every photo now goes through this file:
//
//   preparePhoto(file, cap)  — decode with the EXIF orientation
//     applied, re-encode to JPEG at a standard size with the
//     metadata gone, every step raced against a timeout so no
//     step can hang silently (the Nov 29 failure: a phone photo
//     upload that died three times without a word).
//   uploadPhotoVerified(...) — upload, then confirm the object
//     is actually listed in the bucket before any UI may call
//     the upload done. A failure throws; the caller shows its
//     retry state. Nothing succeeds silently.
//
// Standard sizes: avatars 512px on the longest edge (the plan's
// standard), care photos 1024px — big enough for the summary
// keepsake, small enough for a phone connection. One JPEG
// quality (0.82) everywhere.
//
// The fallback in preparePhoto is build #21's honesty rule and
// stays: if a photo cannot be re-encoded on this device at all,
// the ORIGINAL file uploads labelled with its true content type
// (the buckets allow HEIC/HEIF, so a phone original passes as
// itself) rather than the photo being lost. Standardization
// applies to every photo the device can decode — the common
// case — and the exception is a photo that would otherwise
// never arrive.

export const AVATAR_MAX_DIMENSION = 512;
export const CARE_PHOTO_MAX_DIMENSION = 1024;
export const PHOTO_JPEG_QUALITY = 0.82;

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(label)), ms)),
    ]);
}

export function sniffImageType(file: File): string {
    if (file.type && file.type.startsWith('image/')) return file.type;
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.heic')) return 'image/heic';
    if (name.endsWith('.heif')) return 'image/heif';
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.webp')) return 'image/webp';
    if (name.endsWith('.gif')) return 'image/gif';
    return 'image/jpeg';
}

function extForType(contentType: string): string {
    switch (contentType) {
        case 'image/png': return 'png';
        case 'image/webp': return 'webp';
        case 'image/gif': return 'gif';
        case 'image/heic': return 'heic';
        case 'image/heif': return 'heif';
        default: return 'jpg';
    }
}

export interface PreparedPhoto {
    blob: Blob;
    name: string;
    contentType: string;
    reencoded: boolean;
    // Dimensions of the prepared blob when it was re-encoded;
    // null when the original file went up as-is.
    width: number | null;
    height: number | null;
}

// Decode + standardize a chosen photo file. Never hangs: every
// step races an 8s timeout. Never lies about the content type.
export async function preparePhoto(file: File, maxDimension: number): Promise<PreparedPhoto> {
    try {
        let source: any = null;
        try {
            source = await withTimeout(
                (window as any).createImageBitmap(file, {
                    imageOrientation: 'from-image',
                    resizeWidth: maxDimension,
                    resizeQuality: 'high',
                }),
                8000,
                'photo decode timed out'
            );
        } catch { source = null; }
        if (!source) {
            source = await withTimeout(
                new Promise((resolve, reject) => {
                    const url = URL.createObjectURL(file);
                    const img = new Image();
                    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
                    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
                    img.src = url;
                }),
                8000,
                'photo decode timed out'
            );
        }
        const w = source.width;
        const h = source.height;
        if (!w || !h) throw new Error('no dimensions');
        const scale = Math.min(1, maxDimension / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas context');
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        if (typeof source.close === 'function') { try { source.close(); } catch { /* noop */ } }
        const blob = await encodeCanvasAsPhoto(canvas);
        return { blob, name: 'photo.jpg', contentType: 'image/jpeg', reencoded: true, width: canvas.width, height: canvas.height };
    } catch {
        const contentType = sniffImageType(file);
        return {
            blob: file,
            name: file.name && /\.[a-z0-9]+$/i.test(file.name) ? file.name : `photo.${extForType(contentType)}`,
            contentType,
            reencoded: false,
            width: null,
            height: null,
        };
    }
}

// A canvas → the standard JPEG blob, timeout-raced (a null blob
// or a hang both throw — the avatar crop path used to await a
// decode that could simply never settle).
export async function encodeCanvasAsPhoto(canvas: HTMLCanvasElement): Promise<Blob> {
    const blob = await withTimeout(
        new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', PHOTO_JPEG_QUALITY)),
        8000,
        'photo encode timed out'
    );
    if (!blob) throw new Error('encode failed');
    return blob;
}

// Upload, then verify the object landed: it must be listed in
// its bucket folder before the caller may treat the photo as
// stored. Throws on any failure — upload error, list error, or
// the object simply not there.
export async function uploadPhotoVerified(
    bucket: string,
    path: string,
    blob: Blob,
    contentType: string,
    opts?: { upsert?: boolean },
): Promise<void> {
    const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(path, blob, { contentType, upsert: opts?.upsert ?? false });
    if (uploadError) throw new Error(uploadError.message || 'upload failed');
    const slash = path.lastIndexOf('/');
    const folder = slash >= 0 ? path.slice(0, slash) : '';
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const { data: listed, error: listError } = await supabase.storage
        .from(bucket)
        .list(folder, { search: name });
    if (listError || !listed || !listed.some(o => o.name === name)) {
        throw new Error('the upload could not be confirmed in storage');
    }
}
