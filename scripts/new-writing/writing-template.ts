import {
  type WritingContentType,
  writingContentTypes,
} from "../../src/contents/writings/types";

export type WritingTemplateInput = {
  id: string;
  type: WritingContentType;
  index: boolean;
  published: string;
};

const writingIdPattern = /^\d{8}(-\d+)?$/;

export const isWritingId = (value: string): boolean =>
  writingIdPattern.test(value);

export const isWritingContentType = (
  value: string,
): value is WritingContentType =>
  (writingContentTypes as readonly string[]).includes(value);

export const renderWritingTemplate = ({
  id,
  type,
  index,
  published,
}: WritingTemplateInput): string =>
  [
    "---",
    `id: "${id}"`,
    `type: "${type}"`,
    `title: "Sample Writing"`,
    `published: "${published}"`,
    ...(index ? [] : ["noindex: true"]),
    "tags:",
    `  - "雑記"`,
    "---",
    "",
    "導入文",
    "",
    "## Sample title",
    "",
    "本文",
    "",
  ].join("\n");
