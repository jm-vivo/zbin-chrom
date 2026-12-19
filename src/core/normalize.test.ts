import { describe, expect, test } from "nsh/test";
import { hostOf, normalizeUrl } from "./normalize";

describe("normalizeUrl", () => {
  test("lowercases scheme/host, strips www., default ports, trailing slash and fragment", () => {
    expect(
      normalizeUrl("HTTPS://WWW.GitHub.com:443/longbridge/nsh/#readme"),
    ).toBe("https://github.com/longbridge/nsh");

    expect(normalizeUrl("http://www.example.com:80/")).toBe(
      "http://example.com",
    );

    expect(normalizeUrl("https://example.com:8443/api/")).toBe(
      "https://example.com:8443/api",
    );
  });

  test("strips tracking parameters and sorts remaining query parameters", () => {
    expect(
      normalizeUrl(
        "https://nsh.dev/docs/project-structure/?b=2&utm_source=hn&utm_medium=web&a=1&fbclid=xyz&spm=123&gclid=abc",
      ),
    ).toBe("https://nsh.dev/docs/project-structure?a=1&b=2");
  });

  test("preserves non-http(s) URLs as-is", () => {
    expect(normalizeUrl("javascript:void(0)")).toBe("javascript:void(0)");
    expect(normalizeUrl("chrome://bookmarks/#1")).toBe("chrome://bookmarks/#1");
    expect(normalizeUrl("mailto:zbin@company.dev")).toBe(
      "mailto:zbin@company.dev",
    );
  });

  test("respects option overrides", () => {
    expect(
      normalizeUrl("https://www.example.com/path/#sec", {
        stripWww: false,
        stripFragment: false,
        stripTrailingSlash: false,
      }),
    ).toBe("https://www.example.com/path/#sec");
  });

  test("hostOf extracts lowercase hostname without www.", () => {
    expect(hostOf("https://www.GitHub.com/longbridge/nsh")).toBe("github.com");
    expect(hostOf("https://docs.anthropic.com/en/docs")).toBe(
      "docs.anthropic.com",
    );
    expect(hostOf("not a url")).toBe("");
  });
});
