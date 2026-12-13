import { readdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { type Static, type TSchema } from "typebox";
import { Check, Errors } from "typebox/value";

import { writeFileAtomic, type AtomicWriteOptions } from "./atomic-file";
import { readJsonRecord } from "./record-file";
import { isFileNotFound, parseJson } from "../kernel/type-guards";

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
  private readonly writeQueue = new WriteQueue();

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
    const result = mutator(this.state);
    if (result !== undefined) this.state = result;
    await this.persist();
  }

  async persist(): Promise<void> {
    await this.writeQueue.enqueue(async () => {
      const value = this.options.serialize ? this.options.serialize(this.state) : this.state;
      await writeFileAtomic(this.options.path, `${JSON.stringify(value, undefined, 2)}\n`, {
        ...this.options.writeOptions,
      });
    });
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
    await writeFileAtomic(
      this.getFilePath(this.options.keyOf(record)),
      `${JSON.stringify(record, null, 2)}\n`,
      { ...this.options.writeOptions },
    );
  }

  async delete(key: string): Promise<boolean> {
    try {
      await rm(this.getFilePath(key));
      return true;
    } catch (error) {
      if (isFileNotFound(error)) return false;
      throw error;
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
