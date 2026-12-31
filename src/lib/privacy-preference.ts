export const PRIVACY_COOKIE = "vault-discrete";
export const LEGACY_PRIVACY_STORAGE_KEY = "vault:privacy-mode";

export function parsePrivacyPreference(value?: string | null): boolean | null {
  return value === "1" ? true : value === "0" ? false : null;
}
