import { randomUUID } from "node:crypto";
import { chmod, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface AtomicWriteOptions {
  readonly mode?: number;
  readonly directoryMode?: number;
}

export async function writeFileAtomic(
  path: string,
  content: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const { mode, directoryMode } = options;
  await mkdir(dirname(path), {
    recursive: true,
    ...(directoryMode === undefined ? {} : { mode: directoryMode }),
  });
  if (directoryMode !== undefined && process.platform !== "win32") {
    await chmod(dirname(path), directoryMode);
  }

  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, content, {
      encoding: "utf8",
      ...(mode === undefined ? {} : { mode }),
    });
    await rename(temporaryPath, path);
    if (mode !== undefined && process.platform !== "win32") await chmod(path, mode);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}
