import { describe, expect, test } from "nsh/test";
import { resolveTagTone } from "./tag-tone";

describe("resolveTagTone", () => {
  test("maps domain keywords and 2-level categories to distinct semantic tones", () => {
    expect(resolveTagTone("ai")).toBe("ai");
    expect(resolveTagTone("AI/Agent框架")).toBe("ai");
    expect(resolveTagTone("开发/前端框架")).toBe("dev");
    expect(resolveTagTone("docs")).toBe("docs");
    expect(resolveTagTone("设计/UI灵感")).toBe("design");
    expect(resolveTagTone("协作")).toBe("work");
    expect(resolveTagTone("云服务")).toBe("work");
    expect(resolveTagTone("读书")).toBe("read");
    expect(resolveTagTone("视频")).toBe("media");
    expect(resolveTagTone("待清理")).toBe("cleanup");
  });

  test("assigns a deterministic vivid non-cleanup tone to arbitrary custom tags", () => {
    const t1 = resolveTagTone("摄影器材");
    const t2 = resolveTagTone("摄影器材");
    expect(t1).toBe(t2);
    expect(t1).not.toBe("cleanup");
  });
});
