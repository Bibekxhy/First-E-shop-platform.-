// Customer profile photos are OFF by default (the shop shows the default avatar for everyone, and no photo is stored or synced).
// To turn the feature back on, set PROFILE_PHOTOS_ENABLED=1 (all the photo code, limits and tests are still here).
export const PROFILE_PHOTOS_ENABLED = ['1', 'true', 'on', 'yes'].includes(String(process.env.PROFILE_PHOTOS_ENABLED ?? '').trim().toLowerCase());
