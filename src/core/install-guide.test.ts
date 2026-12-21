import { describe, expect, test } from "nsh/test";
import {
  completeOnboardingSession,
  computeInstallProgress,
  createInitialInstallChecks,
  createOnboardingSession,
  FIRST_BATCH_WAIT_TIMEOUT_MS,
  getBrowserInstallGuide,
  onboardingElapsedMs,
  parseOnboardingSession,
  recordOnboardingStuckPoint,
  resolveOnboardingStuckPoint,
  startOnboardingSession,
  tryCopyText,
  tryOpenExtensionFolder,
} from "./install-guide";

describe("install-guide", () => {
  test("returns verified paths only for Chrome and Edge, and fallback list for other browsers", () => {
    const chrome = getBrowserInstallGuide("chrome");
    expect(chrome.verified).toBe(true);
    if (chrome.verified) {
      expect(chrome.extensionsUrl).toBe("chrome://extensions");
      expect(chrome.devModePosition).toBe("top-right");
    }

    const edge = getBrowserInstallGuide("edge");
    expect(edge.verified).toBe(true);
    if (edge.verified) {
      expect(edge.extensionsUrl).toBe("edge://extensions");
      expect(edge.devModePosition).toBe("left-sidebar");
    }

    for (const browser of ["other", "brave", "arc", "vivaldi", "chromium", "firefox"]) {
      const guide = getBrowserInstallGuide(browser);
      expect(guide.verified).toBe(false);
      expect(guide.extensionsUrl).toBeNull();
      if (!guide.verified) {
        expect(guide.verifiedPaths.map((p) => p.extensionsUrl)).toEqual([
          "chrome://extensions",
          "edge://extensions",
        ]);
      }
    }
  });

  test("computes three-stage progress accurately across failures, timeouts, and trial import", () => {
    const base = {
      browser: "chrome" as const,
      bridgeRunning: true,
      extensionDir: "/tmp/chrome-extension",
      checks: createInitialInstallChecks(),
      connection: null,
      extensionSourceCount: 0,
      extensionBookmarkCount: 0,
      importedBookmarkCount: 0,
      now: 100_000,
      awaitingSince: 95_000,
    };

    // Prepared and waiting within timeout
    const waiting = computeInstallProgress(base);
    expect(waiting.stages.map((s) => s.state)).toEqual(["done", "active", "pending"]);
    expect(waiting.firstBatchMissing).toBe(false);

    // Clipboard failure marks stage 1 warning
    const copyFail = computeInstallProgress({
      ...base,
      checks: {
        ...createInitialInstallChecks(),
        copyUrl: { status: "failed", code: "clipboard_denied" },
      },
    });
    expect(copyFail.stages[0].state).toBe("warning");
    expect(copyFail.anyFailure).toBe(true);

    // Folder open failure marks stage 1 warning
    const openFail = computeInstallProgress({
      ...base,
      checks: {
        ...createInitialInstallChecks(),
        openFolder: { status: "failed", code: "open_failed" },
      },
    });
    expect(openFail.stages[0].state).toBe("warning");
    expect(openFail.anyFailure).toBe(true);

    // Bridge failure marks stage 2 failed
    const bridgeFail = computeInstallProgress({
      ...base,
      bridgeRunning: false,
      checks: {
        ...createInitialInstallChecks(),
        bridge: { status: "failed", code: "bridge_start_failed" },
      },
    });
    expect(bridgeFail.stages[1].state).toBe("failed");

    // Timeout with no extension connection
    const timeoutNoConn = computeInstallProgress({
      ...base,
      now: 95_000 + FIRST_BATCH_WAIT_TIMEOUT_MS,
    });
    expect(timeoutNoConn.stages[2].state).toBe("warning");
    expect(timeoutNoConn.firstBatchReason).toBe("no_extension_connection");

    // Timeout with extension connected but no inject yet
    const timeoutConnected = computeInstallProgress({
      ...base,
      connection: { connectedAt: 96_000, browser: "edge" },
      now: 95_000 + FIRST_BATCH_WAIT_TIMEOUT_MS,
    });
    expect(timeoutConnected.stages[1].state).toBe("done");
    expect(timeoutConnected.stages[2].state).toBe("warning");
    expect(timeoutConnected.firstBatchReason).toBe("connected_no_inject");

    // Extension injected zero bookmarks
    const zeroInject = computeInstallProgress({
      ...base,
      connection: {
        connectedAt: 96_000,
        browser: "chrome",
        lastInjectedAt: 97_000,
        lastInjectedBookmarkCount: 0,
      },
    });
    expect(zeroInject.firstBatchReason).toBe("zero_bookmarks");
    expect(zeroInject.stages[2].state).toBe("warning");

    // Trial file imported before extension sync
    const trial = computeInstallProgress({
      ...base,
      importedBookmarkCount: 12,
    });
    expect(trial.hasTrialImport).toBe(true);
    expect(trial.firstBatchReceived).toBe(false);

    // Completed first batch via extension
    const done = computeInstallProgress({
      ...base,
      extensionSourceCount: 1,
      extensionBookmarkCount: 8,
      importedBookmarkCount: 12,
    });
    expect(done.stages.map((s) => s.state)).toEqual(["done", "done", "done"]);
    expect(done.firstBatchReceived).toBe(true);
    expect(done.hasTrialImport).toBe(false);
    expect(done.anyFailure).toBe(false);
  });

  test("tracks onboarding elapsed duration and stuck points and persists them to disk", async () => {
    let session = createOnboardingSession("chrome");
    session = startOnboardingSession(session, 1_000, "edge");
    session = recordOnboardingStuckPoint(session, "copy_url", "clipboard_denied", 2_000);
    // Repeated same stuck point is deduplicated
    session = recordOnboardingStuckPoint(session, "copy_url", "clipboard_denied", 3_000);
    expect(session.stuckPoints).toHaveLength(1);

    session = resolveOnboardingStuckPoint(session, "copy_url", "retry", 5_000);
    expect(session.stuckPoints[0]?.recoveryAction).toBe("retry");
    expect(session.stuckPoints[0]?.resolvedAt).toBe(5_000);

    session = recordOnboardingStuckPoint(session, "first_batch", "no_extension_connection", 12_000);
    expect(onboardingElapsedMs(session, 15_000)).toBe(14_000);

    // Complete via file import first, then upgrade completion method via extension without erasing first elapsed time
    session = completeOnboardingSession(session, "file-import", 21_000);
    expect(session.elapsedMs).toBe(20_000);
    expect(session.completionMethod).toBe("file-import");
    expect(session.stuckPoints[1]?.resolvedAt).toBe(21_000);
    expect(session.stuckPoints[1]?.recoveryAction).toBe("file_import");

    session = completeOnboardingSession(session, "extension", 40_000);
    expect(session.elapsedMs).toBe(20_000);
    expect(session.completionMethod).toBe("extension");

    // Round-trip serialization & corrupt payload safety
    const parsed = parseOnboardingSession(JSON.stringify(session));
    expect(parsed).toEqual(session);
    expect(parseOnboardingSession("{invalid json")).toBeNull();
    expect(parseOnboardingSession("null")).toBeNull();
  });

  test("reports real outcomes for clipboard copy and folder open with revealPath fallback", async () => {
    const okCopy = await tryCopyText("edge://extensions", async () => "written", 100);
    expect(okCopy).toEqual({
      status: "succeeded",
      detail: "edge://extensions",
      checkedAt: 100,
    });

    const returnedFailedCopy = await tryCopyText(
      "edge://extensions",
      async () => "failed",
      150,
    );
    expect(returnedFailedCopy).toEqual({
      status: "failed",
      code: "clipboard_denied",
      detail: "clipboard_write_failed",
      checkedAt: 150,
    });

    const deniedCopy = await tryCopyText(
      "edge://extensions",
      async () => {
        throw new Error("denied");
      },
      200,
    );
    expect(deniedCopy).toEqual({
      status: "failed",
      code: "clipboard_denied",
      detail: "denied",
      checkedAt: 200,
    });

    // openPath fails, revealPath fallback succeeds
    let revealed = "";
    const fallbackOk = await tryOpenExtensionFolder(
      "/data/chrome-extension",
      async () => {
        throw new Error("openPath failed");
      },
      async (p) => {
        revealed = p;
      },
      300,
    );
    expect(revealed).toBe("/data/chrome-extension");
    expect(fallbackOk.status).toBe("succeeded");

    // Both openPath and revealPath fail -> reports honest open_failed error
    const bothFailed = await tryOpenExtensionFolder(
      "/data/chrome-extension",
      async () => {
        throw new Error("openPath failed");
      },
      async () => {
        throw new Error("revealPath failed");
      },
      400,
    );
    expect(bothFailed).toEqual({
      status: "failed",
      code: "open_failed",
      detail: "revealPath failed",
      checkedAt: 400,
    });
  });
});
