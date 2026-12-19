import { describe, expect, test } from "nsh/test";
import { matchesPinyinQuery, toPinyinInitials } from "./pinyin";

describe("toPinyinInitials", () => {
  test("converts common Chinese bookmark, tech, banking, and reading terms accurately", () => {
    const cases: readonly [string, string][] = [
      ["工行", "gh"],
      ["书签", "sq"],
      ["开发", "kf"],
      ["前端", "qd"],
      ["设计", "sj"],
      ["知乎", "zh"],
      ["掘金", "jj"],
      ["飞书", "fs"],
      ["阿里", "al"],
      ["微信", "wx"],
      ["读书", "ds"],
      ["豆瓣", "db"],
      ["哔哩", "bl"],
      ["文档", "wd"],
      ["协作", "xz"],
      ["测试", "cs"],
      ["工具", "gj"],
      ["控制台", "kzt"],
      ["书签中枢", "sqzs"],
      ["中国工商银行", "zggsyh"],
    ];

    for (const [input, expected] of cases) {
      expect(toPinyinInitials(input)).toBe(expected);
    }
  });

  test("handles context-aware polyphones accurately", () => {
    expect(toPinyinInitials("工行网银")).toBe("ghwy");
    expect(toPinyinInitials("运行测试")).toBe("yxcs");
    expect(toPinyinInitials("代码重构")).toBe("dmcg");
    expect(toPinyinInitials("重要文档")).toBe("zywd");
    expect(toPinyinInitials("网易云音乐")).toBe("wyyyy");
    expect(toPinyinInitials("前端调试工具")).toBe("qdtsgj");
    expect(toPinyinInitials("任务调度")).toBe("rwdd");
    expect(toPinyinInitials("收藏夹")).toBe("scj");
  });

  test("passes ASCII letters and digits through lowercased while omitting punctuation/spaces", () => {
    expect(toPinyinInitials("React 前端文档")).toBe("reactqdwd");
    expect(toPinyinInitials("Vue3 开发指南")).toBe("vue3kfzn");
    expect(toPinyinInitials("Chrome · 工作 (2026)")).toBe("chromegz2026");
    expect(toPinyinInitials("")).toBe("");
  });
});

describe("matchesPinyinQuery", () => {
  test("matches pinyin initials as prefix or substring case-insensitively", () => {
    expect(matchesPinyinQuery("工行网银", "gh")).toBe(true);
    expect(matchesPinyinQuery("工行网银", "GH")).toBe(true);
    expect(matchesPinyinQuery("阿里云控制台", "kzt")).toBe(true);
    expect(matchesPinyinQuery("阿里云控制台", "aly")).toBe(true);
    expect(matchesPinyinQuery("React 前端开发文档", "react qd")).toBe(true);
    expect(matchesPinyinQuery("哔哩哔哩动画", "blbl")).toBe(true);
    expect(matchesPinyinQuery("飞书协作文档", "fsxz")).toBe(true);
  });

  test("returns false for empty queries or non-matches", () => {
    expect(matchesPinyinQuery("工行网银", "")).toBe(false);
    expect(matchesPinyinQuery("工行网银", "   ")).toBe(false);
    expect(matchesPinyinQuery("", "gh")).toBe(false);
    expect(matchesPinyinQuery("工行网银", "zh")).toBe(false);
    expect(matchesPinyinQuery("知乎专栏", "jj")).toBe(false);
  });
});
