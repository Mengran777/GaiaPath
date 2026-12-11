// Shared helpers for Unsplash API compliance: attribution metadata and the
// download-trigger ping required by https://help.unsplash.com/en/articles/2511245.
export interface UnsplashAttribution {
  photographerName: string;
  photographerUrl: string; // profile URL, utm-tagged
}

export interface UnsplashPhoto extends UnsplashAttribution {
  url: string;
  /** Set while the photo is only a candidate: ping it with trackUnsplashDownload once it is used */
  downloadLocation?: string;
}

/** The download-trigger ping for a candidate that has now been chosen */
export function trackUnsplashDownload(photo: UnsplashPhoto, accessKey: string): void {
  if (!photo.downloadLocation) return;
  fetch(photo.downloadLocation, { headers: { Authorization: `Client-ID ${accessKey}` } }).catch(() => {});
}

const APP_NAME = "gaiapath";

export function withUtm(url: string): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}utm_source=${APP_NAME}&utm_medium=referral`;
}

export const UNSPLASH_HOME_LINK = withUtm("https://unsplash.com/");

// Extracts what we need from a Search Photos API result and fires the
// required download-trigger ping in the same step, since that call marks the
// exact moment we've decided to actually use this photo (not just preview it).
export function selectUnsplashPhoto(
  result: any,
  urlField: "regular" | "small",
  accessKey: string,
  /** false: only a candidate, the caller pings it later if it is used */
  track = true,
): UnsplashPhoto | null {
  const url: string | undefined = result?.urls?.[urlField];
  const photographerName: string | undefined = result?.user?.name;
  const photographerProfile: string | undefined = result?.user?.links?.html;
  const downloadLocation: string | undefined = result?.links?.download_location;
  if (!url || !photographerName || !photographerProfile || !downloadLocation) return null;

  const photo: UnsplashPhoto = { url, photographerName, photographerUrl: withUtm(photographerProfile) };
  if (!track) return { ...photo, downloadLocation };
  fetch(downloadLocation, { headers: { Authorization: `Client-ID ${accessKey}` } }).catch(() => {});
  return photo;
}
