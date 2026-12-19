export interface ProfileMeta {
  profileDir: string;
  name: string;
  account?: string;
}

interface LocalStateFile {
  profile?: {
    info_cache?: Record<
      string,
      {
        name?: unknown;
        gaia_name?: unknown;
        user_name?: unknown;
      }
    >;
  };
}

/**
 * Parses Chromium's `Local State` JSON and extracts profile directories, display names, and accounts.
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
    const rawName =
      typeof info.name === "string" && info.name.trim()
        ? info.name.trim()
        : typeof info.gaia_name === "string" && info.gaia_name.trim()
          ? info.gaia_name.trim()
          : profileDir === "Default"
            ? "默认"
            : profileDir;
    const account =
      typeof info.user_name === "string" && info.user_name.trim()
        ? info.user_name.trim()
        : undefined;

    profiles.push({
      profileDir,
      name: rawName,
      account,
    });
  }

  profiles.sort((a, b) => {
    if (a.profileDir === "Default") return -1;
    if (b.profileDir === "Default") return 1;
    return a.profileDir.localeCompare(b.profileDir);
  });

  return profiles;
}
