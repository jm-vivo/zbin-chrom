export interface ProfileMeta {
  profileDir: string;
  name: string;
  account?: string;
  gaiaName?: string;
  hostedDomain?: string;
}

interface LocalStateFile {
  profile?: {
    info_cache?: Record<
      string,
      {
        name?: unknown;
        shortcut_name?: unknown;
        gaia_name?: unknown;
        user_name?: unknown;
        hosted_domain?: unknown;
      }
    >;
  };
}

interface PreferencesFile {
  profile?: {
    name?: unknown;
  };
  account_info?: Array<{
    email?: unknown;
    full_name?: unknown;
    given_name?: unknown;
    hosted_domain?: unknown;
  }>;
}

function cleanStr(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Parses Chromium's `Local State` JSON and extracts profile directories, display names, and Google accounts.
 */
export function parseLocalState(text: string): ProfileMeta[] {
  let parsed: LocalStateFile;
  try {
    parsed = JSON.parse(text) as LocalStateFile;
  } catch {
    return [];
  }

  const cache = parsed?.profile?.info_cache;
  if (!cache || typeof cache !== "object") {
    return [];
  }

  const profiles: ProfileMeta[] = [];
  for (const [profileDir, info] of Object.entries(cache)) {
    if (!info || typeof info !== "object") continue;
    const gaiaName = cleanStr(info.gaia_name);
    const rawName =
      cleanStr(info.name) ??
      cleanStr(info.shortcut_name) ??
      gaiaName ??
      (profileDir === "Default" ? "默认" : profileDir);
    const account = cleanStr(info.user_name);
    const hostedDomain = cleanStr(info.hosted_domain);

    profiles.push({
      profileDir,
      name: rawName,
      account,
      gaiaName,
      hostedDomain,
    });
  }

  profiles.sort((a, b) => {
    if (a.profileDir === "Default") return -1;
    if (b.profileDir === "Default") return 1;
    return a.profileDir.localeCompare(b.profileDir);
  });

  return profiles;
}

/**
 * Fallback parser for `<Profile>/Preferences` JSON to recover signed-in Google account email and name
 * when `Local State` is missing or lacks `user_name`.
 */
export function parsePreferencesAccount(
  text: string,
): { account?: string; gaiaName?: string; profileName?: string } {
  let parsed: PreferencesFile;
  try {
    parsed = JSON.parse(text) as PreferencesFile;
  } catch {
    return {};
  }

  const firstAcc = Array.isArray(parsed.account_info)
    ? parsed.account_info[0]
    : undefined;

  return {
    account: cleanStr(firstAcc?.email),
    gaiaName: cleanStr(firstAcc?.full_name) ?? cleanStr(firstAcc?.given_name),
    profileName: cleanStr(parsed.profile?.name),
  };
}
