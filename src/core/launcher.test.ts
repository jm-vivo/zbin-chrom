import { describe, expect, test } from "nsh/test";
import { launchCommand } from "./launcher";

describe("launchCommand", () => {
  test("builds macOS open -na command with --profile-directory for each Chromium browser", () => {
    const chrome = launchCommand(
      { browser: "chrome", profileDir: "Profile 1" },
      "https://nsh.dev",
      "macos",
    );
    expect(chrome).toEqual({
      command: "open",
      args: [
        "-na",
        "Google Chrome",
        "--args",
        "--profile-directory=Profile 1",
        "https://nsh.dev",
      ],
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

  test("returns null on non-macOS platforms so caller falls back to openUrl", () => {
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
