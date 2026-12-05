import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { format } from "date-fns";

import { writingContentTypes } from "../src/contents/writings/types";
import {
  isWritingContentType,
  isWritingId,
  renderWritingTemplate,
} from "./new-writing/writing-template";

const WRITINGS_DIR = resolve(import.meta.dirname, "../src/contents/writings");
const WRITING_IMAGES_DIR = resolve(
  import.meta.dirname,
  "../public/img/writings",
);

const { values } = parseArgs({
  options: {
    id: { type: "string" },
    type: { type: "string" },
    index: { type: "boolean" },
  },
  allowNegative: true,
});

const now = new Date();
const defaults = {
  id: format(now, "yyyyMMdd"),
  type: "note",
  index: false,
};

const rl = stdin.isTTY
  ? createInterface({ input: stdin, output: stdout })
  : null;

const ask = async (
  flag: string,
  question: string,
  fallback: string,
): Promise<string> => {
  if (!rl) fail(`Missing --${flag}: pass it when not running in a terminal.`);
  const answer = await rl.question(`${question} (${fallback}): `);
  return answer.trim() || fallback;
};

function fail(message: string): never {
  rl?.close();
  console.error(message);
  process.exit(1);
}

const id = values.id ?? (await ask("id", "id", defaults.id));
if (!isWritingId(id)) {
  fail(`Invalid id "${id}": use YYYYMMDD or YYYYMMDD-N.`);
}

const type =
  values.type ??
  (await ask("type", `type [${writingContentTypes.join("/")}]`, defaults.type));
if (!isWritingContentType(type)) {
  fail(`Invalid type "${type}": use one of ${writingContentTypes.join(", ")}.`);
}

const confirmIndex = async (): Promise<boolean> => {
  if (!rl) return defaults.index;
  const answer = await ask(
    "index",
    "show in search results? [y/n]",
    defaults.index ? "y" : "n",
  );
  return answer.toLowerCase().startsWith("y");
};

const index = values.index ?? (await confirmIndex());

rl?.close();

const dir = resolve(WRITINGS_DIR, id);
if (existsSync(dir)) {
  fail(`Writing "${id}" already exists: ${dir}`);
}

const file = resolve(dir, "index.mdx");
await mkdir(dir, { recursive: true });
await writeFile(
  file,
  renderWritingTemplate({
    id,
    type,
    index,
    published: format(now, "yyyy-MM-dd"),
  }),
);
console.log(`Created ${file}`);

const imageDir = resolve(WRITING_IMAGES_DIR, id);
await mkdir(imageDir, { recursive: true });
console.log(`Created ${imageDir}`);
