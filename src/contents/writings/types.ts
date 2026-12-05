export const writingContentTypes = ["article", "note", "diary"] as const;

export type WritingContentType = (typeof writingContentTypes)[number];

/**
 * Writing の front-matter
 */
export type WritingContentFrontMatter = {
  id: string;
  type: WritingContentType;
  title: string;
  published: string;
  updated?: string;
  noindex?: boolean;
  archived?: boolean;
  tags: string[];
};

export type WritingContent = {
  frontMatter: WritingContentFrontMatter;
  body: string;
};
