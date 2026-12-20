import { describe, expect, test } from "nsh/test";
import {
  canTargetProfile,
  launchCapability,
  launchCommand,
  openInSource,
  planLaunch,
  resolveProfileDirectory,
} from "./launcher";

describe("launcher capabilities & commands", () => {
  test("resolveProfileDirectory accepts valid local profiles and rejects extension/imported/unsafe values", () => {
    expect(
      resolveProfileDirectory({ profileDir: "Profile 1", origin: "local" }),
    ).toBe("Profile 1");
    expect(resolveProfileDirectory({ profileDir: "Default" })).toBe("Default");

    expect(
      resolveProfileDirectory({
        profileDir: "Profile 1",
        origin: "extension",
      }),
    ).toBeNull();
    expect(
      resolveProfileDirectory({
        profileDir: "bookmarks_export",
        origin: "imported",
      }),
    ).toBeNull();
    expect(
      resolveProfileDirectory({ profileDir: "   ", origin: "local" }),
    ).toBeNull();
    expect(
      resolveProfileDirectory({ profileDir: "--evil", origin: "local" }),
    ).toBeNull();
    expect(
      resolveProfileDirectory({ profileDir: "../Default", origin: "local" }),
    ).toBeNull();
    expect(
      resolveProfileDirectory({ profileDir: "a\\b", origin: "local" }),
    ).toBeNull();
  });

  test("distinguishes profile, browser, and default capabilities accurately", () => {
    const localChrome = {
      browser: "chrome" as const,
      profileDir: "Profile 1",
      origin: "local" as const,
    };
    const extChrome = {
      browser: "chrome" as const,
      profileDir: "alice@company.dev",
      origin: "extension" as const,
    };
    const importedEdge = {
      browser: "edge" as const,
      profileDir: "export",
      origin: "imported" as const,
    };

    expect(launchCapability(localChrome, "macos")).toBe("profile");
    expect(canTargetProfile(localChrome, "macos")).toBe(true);

    expect(launchCapability(extChrome, "macos")).toBe("browser");
    expect(canTargetProfile(extChrome, "macos")).toBe(false);

    expect(launchCapability(importedEdge, "macos")).toBe("browser");
    expect(launchCapability(localChrome, "linux")).toBe("default");
    expect(launchCapability(localChrome, "windows")).toBe("default");
    expect(launchCapability(undefined, "macos")).toBe("default");
  });

  test("builds macOS open -na command with --profile-directory for distinct Chromium profiles and channels", () => {
    const chromeWork = launchCommand(
      { browser: "chrome", profileDir: "Profile 1", origin: "local" },
      "https://nsh.dev",
      "macos",
    );
    expect(chromeWork).toEqual({
      command: "open",
      args: [
        "-na",
        "Google Chrome",
        "--args",
        "--profile-directory=Profile 1",
        "https://nsh.dev",
      ],
    });

    const chromePersonal = launchCommand(
      { browser: "chrome", profileDir: "Default", origin: "local" },
      "https://nsh.dev",
      "macos",
    );
    expect(chromePersonal).toEqual({
      command: "open",
      args: [
        "-na",
        "Google Chrome",
        "--args",
        "--profile-directory=Default",
        "https://nsh.dev",
      ],
    });

    const chromeBeta = planLaunch(
      {
        browser: "chrome",
        channel: "Chrome Beta",
        profileDir: "Profile 2",
        origin: "local",
      },
      "https://nsh.dev",
      "macos",
    );
    expect(chromeBeta).toEqual({
      capability: "profile",
      appName: "Google Chrome Beta",
      browserLabel: "Chrome Beta",
      profileDir: "Profile 2",
      spec: {
        command: "open",
        args: [
          "-na",
          "Google Chrome Beta",
          "--args",
          "--profile-directory=Profile 2",
          "https://nsh.dev",
        ],
      },
    });

    const edge = launchCommand(
      { browser: "edge", profileDir: "Default" },
      "https://github.com",
      "macos",
    );
    expect(edge?.args[1]).toBe("Microsoft Edge");
    expect(edge?.args[3]).toBe("--profile-directory=Default");
  });

  test("opens browser without --profile-directory for extension or imported sources", () => {
    const ext = launchCommand(
      {
        browser: "chrome",
        profileDir: "alice@company.dev",
        origin: "extension",
      },
      "https://nsh.dev",
      "macos",
    );
    expect(ext).toEqual({
      command: "open",
      args: ["-a", "Google Chrome", "https://nsh.dev"],
    });

    const imp = launchCommand(
      {
        browser: "edge",
        profileDir: "bookmarks_export",
        origin: "imported",
      },
      "https://github.com",
      "macos",
    );
    expect(imp).toEqual({
      command: "open",
      args: ["-a", "Microsoft Edge", "https://github.com"],
    });
  });

  test("returns null launchCommand on non-macOS platforms", () => {
    expect(
      launchCommand(
        { browser: "chrome", profileDir: "Default" },
        "https://nsh.dev",
        "linux",
      ),
    ).toBeNull();
    expect(
      launchCommand(
        { browser: "brave", profileDir: "Default" },
        "https://nsh.dev",
        "windows",
      ),
    ).toBeNull();
  });
});

describe("openInSource", () => {
  test("launches local profile cleanly without calling default browser", async () => {
    const runs: Array<{ cmd: string; args: string[] }> = [];
    let defaultCalls = 0;

    const res = await openInSource(
      { browser: "chrome", profileDir: "Profile 1", origin: "local" },
      "https://nsh.dev",
      {
        platform: "macos",
        runCommand: async (cmd, args) => {
          runs.push({ cmd, args });
          return { code: 0, stderr: "" };
        },
        openDefaultUrl: async () => {
          defaultCalls += 1;
          return { opened: true };
        },
      },
    );

    expect(res).toMatchObject({
      method: "profile",
      capability: "profile",
      opened: true,
    });
    expect(runs).toEqual([
      {
        cmd: "open",
        args: [
          "-na",
          "Google Chrome",
          "--args",
          "--profile-directory=Profile 1",
          "https://nsh.dev",
        ],
      },
    ]);
    expect(defaultCalls).toBe(0);
  });

  test("never silently falls back to default browser on command failure or thrown error", async () => {
    let defaultCalls = 0;

    const failed = await openInSource(
      { browser: "chrome", profileDir: "Profile 1", origin: "local" },
      "https://nsh.dev",
      {
        platform: "macos",
        runCommand: async () => ({ code: 1, stderr: "Unable to find Chrome" }),
        openDefaultUrl: async () => {
          defaultCalls += 1;
          return { opened: true };
        },
      },
    );
    expect(failed).toMatchObject({
      method: "profile",
      capability: "profile",
      opened: false,
      reason: "command_failed",
      error: "Unable to find Chrome",
    });

    const thrown = await openInSource(
      { browser: "chrome", profileDir: "Profile 1", origin: "local" },
      "https://nsh.dev",
      {
        platform: "macos",
        runCommand: async () => {
          throw new Error("ENOENT open");
        },
        openDefaultUrl: async () => {
          defaultCalls += 1;
          return { opened: true };
        },
      },
    );
    expect(thrown).toMatchObject({
      method: "profile",
      capability: "profile",
      opened: false,
      reason: "command_error",
      error: "ENOENT open",
    });

    expect(defaultCalls).toBe(0);
  });

  test("refuses strict profile mode for extension/imported sources without falling back", async () => {
    let runCalls = 0;
    let defaultCalls = 0;

    const res = await openInSource(
      { browser: "chrome", profileDir: "work@company.dev", origin: "extension" },
      "https://nsh.dev",
      {
        mode: "profile",
        platform: "macos",
        runCommand: async () => {
          runCalls += 1;
          return { code: 0 };
        },
        openDefaultUrl: async () => {
          defaultCalls += 1;
          return { opened: true };
        },
      },
    );

    expect(res).toEqual({
      method: "profile",
      capability: "browser",
      opened: false,
      reason: "profile_unavailable",
    });
    expect(runCalls).toBe(0);
    expect(defaultCalls).toBe(0);
  });

  test("never silently switches to default browser on unsupported platforms unless explicitly requested", async () => {
    let defaultCalls = 0;

    const blocked = await openInSource(
      { browser: "chrome", profileDir: "Profile 1", origin: "local" },
      "https://nsh.dev",
      {
        platform: "linux",
        openDefaultUrl: async () => {
          defaultCalls += 1;
          return { opened: true };
        },
      },
    );
    expect(blocked).toEqual({
      method: "default",
      capability: "default",
      opened: false,
      reason: "unsupported_platform",
    });
    expect(defaultCalls).toBe(0);

    const explicitDefault = await openInSource(
      { browser: "chrome", profileDir: "Profile 1", origin: "local" },
      "https://nsh.dev",
      {
        mode: "default",
        platform: "linux",
        openDefaultUrl: async () => {
          defaultCalls += 1;
          return { opened: true };
        },
      },
    );
    expect(explicitDefault).toEqual({
      method: "default",
      capability: "default",
      opened: true,
    });
    expect(defaultCalls).toBe(1);
  });

  test("reports browser-only launch accurately and reports default browser failure honestly", async () => {
    const runs: Array<{ cmd: string; args: string[] }> = [];
    const browserRes = await openInSource(
      { browser: "chrome", profileDir: "work@company.dev", origin: "extension" },
      "https://nsh.dev",
      {
        mode: "browser",
        platform: "macos",
        runCommand: async (cmd, args) => {
          runs.push({ cmd, args });
          return { code: 0 };
        },
      },
    );
    expect(browserRes).toMatchObject({
      method: "browser",
      capability: "browser",
      opened: true,
    });
    expect(runs).toEqual([
      { cmd: "open", args: ["-a", "Google Chrome", "https://nsh.dev"] },
    ]);

    const defaultFail = await openInSource(undefined, "https://nsh.dev", {
      platform: "macos",
      openDefaultUrl: async () => ({ opened: false }),
    });
    expect(defaultFail).toEqual({
      method: "default",
      capability: "default",
      opened: false,
      reason: "default_failed",
    });
  });
});
