import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(currentDir, "..");

const copies = [
  {
    source: resolve(projectRoot, "..", ".env"),
    target: resolve(projectRoot, ".env.local"),
  },
  {
    source: resolve(projectRoot, "..", "bandeiras_front_tables", "matches_tables - Copia", "all.txt"),
    target: resolve(projectRoot, "lib", "default-raw-companies.json"),
  },
];

for (const copy of copies) {
  try {
    await mkdir(dirname(copy.target), { recursive: true });
    await copyFile(copy.source, copy.target);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      continue;
    }

    throw error;
  }
}