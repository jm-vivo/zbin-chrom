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
