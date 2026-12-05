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

const { values } = parseArgs({
  options: {
    id: { type: "string" },
    type: { type: "string" },
    index: { type: "boolean" },
    "no-index": { type: "boolean" },
  },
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

const ask = async (question: string, fallback: string): Promise<string> => {
  if (!rl) return fallback;
  const answer = await rl.question(`${question} (${fallback}): `);
  return answer.trim() || fallback;
};

function fail(message: string): never {
  rl?.close();
  console.error(message);
  process.exit(1);
}

const id = values.id ?? (await ask("id", defaults.id));
if (!isWritingId(id)) {
  fail(`Invalid id "${id}": use YYYYMMDD or YYYYMMDD-N.`);
}

const type =
  values.type ??
  (await ask(`type [${writingContentTypes.join("/")}]`, defaults.type));
if (!isWritingContentType(type)) {
  fail(`Invalid type "${type}": use one of ${writingContentTypes.join(", ")}.`);
}

const index =
  values.index ??
  (values["no-index"]
    ? false
    : (await ask("show in search results? [y/n]", defaults.index ? "y" : "n"))
        .toLowerCase()
        .startsWith("y"));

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
