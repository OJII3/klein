import { readdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { type Static, type TSchema } from "typebox";
import { Check, Errors } from "typebox/value";

import { writeFileAtomic, type AtomicWriteOptions } from "./atomic-file";
import { withPathLock } from "./path-lock";
import { quarantineFile, readJsonRecord } from "./record-file";
import { isFileNotFound, parseJson } from "@shared/kernel/type-guards";

const DEFAULT_UPDATE_ATTEMPTS = 5;

export class WriteQueue {
  private queue: Promise<void> = Promise.resolve();

  enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const current = this.queue.catch(() => undefined).then(operation);
    this.queue = current.then(
      () => undefined,
      () => undefined,
    );
    return current;
  }
}

export function formatSchemaErrors(schema: TSchema, value: unknown): string {
  return Errors(schema, value)
    .slice(0, 5)
    .map((error) => `${error.instancePath || "$"}: ${error.message}`)
    .join("; ");
}

export class RecordConflictError extends Error {
  constructor(path: string, attempts: number) {
    super(`Concurrent update conflict for ${path} after ${attempts} attempts`);
    this.name = "RecordConflictError";
  }
}

async function readRawIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isFileNotFound(error)) return undefined;
    throw error;
  }
}

export interface JsonFileStoreOptions<T, S extends TSchema> {
  readonly path: string;
  readonly schema: S;
  readonly label: string;
  readonly initial: () => T;
  readonly parse: (value: Static<S>) => T;
  readonly serialize?: (state: T) => unknown;
  readonly writeOptions?: AtomicWriteOptions;
  readonly throwOnInvalid?: boolean;
  readonly onCorrupt?: (path: string, error: unknown) => void;
}

export class JsonFileStore<T, S extends TSchema = TSchema> {
  private state: T;

  constructor(private readonly options: JsonFileStoreOptions<T, S>) {
    this.state = options.initial();
  }

  async load(): Promise<T> {
    const { path, schema, label, initial, parse, throwOnInvalid } = this.options;
    const checked = (value: unknown): T => {
      if (!Check(schema, value)) {
        throw new Error(`${label} are invalid: ${path}. ${formatSchemaErrors(schema, value)}`);
      }
      return parse(value);
    };
    if (throwOnInvalid) {
      this.state = await this.loadThrowing(checked);
      return this.state;
    }
    const loaded = await readJsonRecord(
      path,
      checked,
      this.options.onCorrupt ? { onCorrupt: this.options.onCorrupt } : {},
    );
    this.state = loaded ?? initial();
    return this.state;
  }

  getState(): T {
    return this.state;
  }

  async update(mutator: (state: T) => T | void): Promise<void> {
    const { path } = this.options;
    await withPathLock(path, async () => {
      for (let attempt = 1; ; attempt += 1) {
        const { raw, state } = await this.readStateForUpdate();
        const result = mutator(state);
        const next = result === undefined ? state : result;
        const value = this.options.serialize ? this.options.serialize(next) : next;
        const content = `${JSON.stringify(value, undefined, 2)}\n`;
        if ((await readRawIfExists(path)) !== raw) {
          if (attempt >= DEFAULT_UPDATE_ATTEMPTS) {
            throw new RecordConflictError(path, DEFAULT_UPDATE_ATTEMPTS);
          }
          continue;
        }
        await writeFileAtomic(path, content, { ...this.options.writeOptions });
        this.state = next;
        return;
      }
    });
  }

  async persist(): Promise<void> {
    const { path } = this.options;
    await withPathLock(path, async () => {
      const value = this.options.serialize ? this.options.serialize(this.state) : this.state;
      await writeFileAtomic(path, `${JSON.stringify(value, undefined, 2)}\n`, {
        ...this.options.writeOptions,
      });
    });
  }

  private async readStateForUpdate(): Promise<{ raw: string | undefined; state: T }> {
    const { path, schema, label, initial, parse, throwOnInvalid, onCorrupt } = this.options;
    const raw = await readRawIfExists(path);
    if (raw === undefined) return { raw: undefined, state: initial() };

    try {
      const value: unknown = parseJson(raw);
      if (!Check(schema, value)) {
        throw new Error(`${label} are invalid: ${path}. ${formatSchemaErrors(schema, value)}`);
      }
      return { raw, state: parse(value) };
    } catch (error) {
      if (throwOnInvalid) throw error;
      onCorrupt?.(path, error);
      await quarantineFile(path);
      if ((await readRawIfExists(path)) !== undefined) throw error;
      return { raw: undefined, state: initial() };
    }
  }

  private async loadThrowing(checked: (value: unknown) => T): Promise<T> {
    const { path, label, initial } = this.options;
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (error) {
      if (isFileNotFound(error)) return initial();
      throw new Error(`Failed to read ${label}: ${path}`, { cause: error });
    }

    let value: unknown;
    try {
      value = parseJson(raw);
    } catch (error) {
      throw new Error(`${label} are not valid JSON: ${path}`, { cause: error });
    }
    return checked(value);
  }
}

export type JsonRecordMutator<T> = (current: T | undefined) => T | null | undefined;

export interface JsonRecordUpdateResult<T> {
  readonly record: T | undefined;
  readonly changed: boolean;
}

export interface JsonRecordStoreOptions<T> {
  readonly directory: string;
  readonly parse: (value: unknown) => T;
  readonly keyOf: (record: T) => string;
  readonly writeOptions?: AtomicWriteOptions;
}

export class JsonRecordStore<T> {
  private readonly directory: string;

  constructor(private readonly options: JsonRecordStoreOptions<T>) {
    this.directory = resolve(options.directory);
  }

  async get(key: string): Promise<T | undefined> {
    return readJsonRecord(this.getFilePath(key), this.options.parse);
  }

  async listAll(): Promise<T[]> {
    const paths = await this.getFiles();
    const records: Array<T | undefined> = await Promise.all(
      paths.map((path) => readJsonRecord<T>(path, this.options.parse)),
    );
    return records.filter((record): record is T => record !== undefined);
  }

  async save(record: T): Promise<void> {
    const path = this.getFilePath(this.options.keyOf(record));
    await withPathLock(path, async () => {
      await writeFileAtomic(path, `${JSON.stringify(record, null, 2)}\n`, {
        ...this.options.writeOptions,
      });
    });
  }

  /**
   * Why: Applies a read-modify-write against the latest stored record so one
   * writer cannot silently drop fields another writer just changed. Returning
   * `undefined` leaves the record untouched; returning `null` deletes it.
   */
  async update(
    key: string,
    mutate: JsonRecordMutator<T>,
    options: { readonly maxAttempts?: number } = {},
  ): Promise<JsonRecordUpdateResult<T>> {
    const path = this.getFilePath(key);
    const maxAttempts = options.maxAttempts ?? DEFAULT_UPDATE_ATTEMPTS;
    return withPathLock(path, async () => {
      for (let attempt = 1; ; attempt += 1) {
        const { raw, record } = await this.readForUpdate(path);
        const next = mutate(record);
        if (next === undefined) return { record, changed: false };
        if (next === null) {
          if (record === undefined) return { record: undefined, changed: false };
          if ((await readRawIfExists(path)) !== raw) {
            if (attempt >= maxAttempts) throw new RecordConflictError(path, maxAttempts);
            continue;
          }
          try {
            await rm(path);
          } catch (error) {
            if (!isFileNotFound(error)) throw error;
          }
          return { record: undefined, changed: true };
        }
        const content = `${JSON.stringify(next, null, 2)}\n`;
        if ((await readRawIfExists(path)) !== raw) {
          if (attempt >= maxAttempts) throw new RecordConflictError(path, maxAttempts);
          continue;
        }
        await writeFileAtomic(path, content, { ...this.options.writeOptions });
        return { record: next, changed: true };
      }
    });
  }

  async delete(key: string): Promise<boolean> {
    const path = this.getFilePath(key);
    return withPathLock(path, async () => {
      try {
        await rm(path);
        return true;
      } catch (error) {
        if (isFileNotFound(error)) return false;
        throw error;
      }
    });
  }

  private async readForUpdate(
    path: string,
  ): Promise<{ raw: string | undefined; record: T | undefined }> {
    const raw = await readRawIfExists(path);
    if (raw === undefined) return { raw: undefined, record: undefined };
    try {
      return { raw, record: this.options.parse(parseJson(raw)) };
    } catch {
      await quarantineFile(path);
      if ((await readRawIfExists(path)) !== undefined) {
        throw new Error(`Failed to read a corrupt record: ${path}`);
      }
      return { raw: undefined, record: undefined };
    }
  }

  private async getFiles(): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(this.directory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return [];
      throw error;
    }

    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => resolve(this.directory, entry.name));
  }

  private getFilePath(key: string): string {
    return resolve(this.directory, `${encodeURIComponent(key)}.json`);
  }
}
