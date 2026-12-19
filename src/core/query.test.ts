import { describe, expect, test } from "nsh/test";
import { parseQuery } from "./query";

describe("parseQuery", () => {
  test("parses structured filters, flags, exclusions, and quoted phrases", () => {
    const q = parseQuery(
      'site:github.com tag:dev in:工作 folder:前端 is:dup is:starred "native shell" -native -site:spam.com',
    );
    expect(q.sites).toEqual(["github.com"]);
    expect(q.tags).toEqual(["dev"]);
    expect(q.sources).toEqual(["工作"]);
    expect(q.folders).toEqual(["前端"]);
    expect(q.flags).toEqual(["dup", "starred"]);
    expect(q.terms).toEqual(["native shell"]);
    expect(q.excludes).toEqual(["native"]);
    expect(q.excludeSites).toEqual(["spam.com"]);
  });

  test("treats unknown prefixes as plain terms", () => {
    const q = parseQuery("foo:bar is:unknown https://nsh.dev");
    expect(q.terms).toEqual(["foo:bar", "is:unknown", "https://nsh.dev"]);
    expect(q.flags).toEqual([]);
  });

  test("normalizes www. on site: and # on tag:", () => {
    const q = parseQuery("site:www.GitHub.com tag:#Dev");
    expect(q.sites).toEqual(["github.com"]);
    expect(q.tags).toEqual(["dev"]);
  });
});
