import matter from "gray-matter";
import { describe, expect, it } from "vitest";

import {
  isWritingContentType,
  isWritingId,
  renderWritingTemplate,
} from "./writing-template";

describe("isWritingId", () => {
  it.each(["20261205", "20210920-2"])("accepts %s", (id) => {
    expect(isWritingId(id)).toBe(true);
  });

  it.each(["2026125", "2026-12-05", "20261205-", "../20261205", ""])(
    "rejects %j",
    (id) => {
      expect(isWritingId(id)).toBe(false);
    },
  );
});

describe("isWritingContentType", () => {
  it("accepts a known type", () => {
    expect(isWritingContentType("note")).toBe(true);
  });

  it("rejects an unknown type", () => {
    expect(isWritingContentType("essay")).toBe(false);
  });
});

describe("renderWritingTemplate", () => {
  const input = {
    id: "20261205",
    type: "note",
    published: "2026-12-05",
  } as const;

  it("renders front matter the writing reader can parse", () => {
    const { data } = matter(renderWritingTemplate({ ...input, index: true }));

    expect(data).toEqual({
      id: "20261205",
      type: "note",
      title: "Sample Writing",
      published: "2026-12-05",
      tags: ["雑記"],
    });
  });

  it("adds noindex when the writing is hidden from search", () => {
    const { data } = matter(renderWritingTemplate({ ...input, index: false }));

    expect(data.noindex).toBe(true);
  });
});
