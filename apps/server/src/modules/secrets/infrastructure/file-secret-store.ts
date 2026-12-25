import { readdir, readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import type { Logger } from "pino";
import { Type } from "typebox";
import { Check } from "typebox/value";

import { writeFileAtomic } from "@shared/io/atomic-file";
import { formatSchemaErrors } from "@shared/io/json-file-store";
import type { UserEnvironment } from "@shared/io/user-environment";
import { isFileNotFound, isRecord, parseJson } from "@shared/kernel/type-guards";
import { ensureUserEnvironment, resolveUserEnvironment } from "@shared/io/user-environment";

import {
  SECRET_ENVIRONMENT_ALIAS_PATTERN,
  SECRET_FIELD_KEY_PATTERN,
  SECRET_SERVICE_PATTERN,
  normalizeSecretLabel,
  normalizeSecretCommand,
  validateSecretAllowedCommands,
  validateSecretFields,
  type SecretSummary,
  type SecretValues,
} from "../domain/secret";
import {
  EncryptedSecretPayloadSchema,
  secretAdditionalData,
  type EncryptedSecretPayload,
  type SecretCipherPort,
} from "../ports/secret-cipher";
import type { SecretSaveInput, SecretStore } from "../ports/secret-store";

const SECRET_DIRECTORY = "secrets";

const fieldSchema = Type.Object(
  {
    key: Type.String({ minLength: 1, maxLength: 32, pattern: SECRET_FIELD_KEY_PATTERN.source }),
    label: Type.String({ minLength: 1, maxLength: 45 }),
    env: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 64,
        pattern: SECRET_ENVIRONMENT_ALIAS_PATTERN.source,
      }),
    ),
  },
  { additionalProperties: false },
);

const secretFileSchema = Type.Object(
  {
    version: Type.Literal(1),
    service: Type.String({ minLength: 1, pattern: SECRET_SERVICE_PATTERN.source }),
    label: Type.String({ minLength: 1, maxLength: 80 }),
    fields: Type.Array(fieldSchema, { minItems: 1, maxItems: 5 }),
    allowedCommands: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 10 }),
    ),
    updatedAt: Type.String({ minLength: 1 }),
    encryption: EncryptedSecretPayloadSchema,
  },
  { additionalProperties: false },
);

interface SecretFile extends Omit<SecretSummary, "allowedCommands"> {
  readonly version: 1;
  readonly allowedCommands?: readonly string[];
  readonly encryption: EncryptedSecretPayload & { readonly algorithm: "aes-256-gcm" };
}

/**
 * Security: Stores one encrypted JSON file per service under the user's secrets
 * directory. The directory and files are owner-only, and the plaintext values
 * never appear in a listing, a log, or the file itself.
 */
export class FileSecretStore implements SecretStore {
  constructor(
    private readonly agentDir: string,
    private readonly cipher: SecretCipherPort,
    private readonly logger?: Logger,
  ) {}

  async save(userId: string, input: SecretSaveInput): Promise<SecretSummary> {
    const fieldProblem = validateSecretFields(input.fields);
    if (fieldProblem) throw new Error(fieldProblem);
    const commandProblem = validateSecretAllowedCommands(input.allowedCommands);
    if (commandProblem) throw new Error(commandProblem);
    if (!SECRET_SERVICE_PATTERN.test(input.service)) {
      throw new Error(`Invalid service name: ${input.service}`);
    }
    const label = normalizeSecretLabel(input.label);
    if (label.length === 0 || label.length > 80) {
      throw new Error("A secret label must be 1 to 80 characters.");
    }

    const fields = input.fields.map((field) => ({
      key: field.key,
      label: normalizeSecretLabel(field.label),
      ...(field.env ? { env: field.env } : {}),
    }));
    const expectedKeys = fields.map((field) => field.key).toSorted();
    const actualKeys = Object.keys(input.values).toSorted();
    if (
      expectedKeys.length !== actualKeys.length ||
      expectedKeys.some((key, index) => key !== actualKeys[index])
    ) {
      throw new Error("Secret values do not match the declared fields.");
    }
    if (!Object.values(input.values).every((value) => typeof value === "string")) {
      throw new Error("Secret values must be strings.");
    }

    const environment = this.resolveEnvironment(userId);
    const directory = this.getDirectory(environment);

    const file: SecretFile = {
      version: 1,
      service: input.service,
      label,
      fields,
      allowedCommands: input.allowedCommands.map(normalizeSecretCommand),
      updatedAt: input.updatedAt,
      encryption: {
        algorithm: "aes-256-gcm",
        ...this.cipher.encrypt(
          JSON.stringify(input.values),
          secretAdditionalData(userId, input.service),
        ),
      },
    };

    const path = this.getFilePath(directory, input.service);
    await writeFileAtomic(path, `${JSON.stringify(file, undefined, 2)}\n`, {
      mode: 0o600,
      directoryMode: 0o700,
    });

    return toSummary(file);
  }

  async read(userId: string, service: string): Promise<SecretValues | undefined> {
    this.requireService(service);
    const path = this.getFilePath(this.getDirectory(this.resolveEnvironment(userId)), service);
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }

    const file = parseSecretFile(raw, path);
    if (file.service !== service) {
      throw new Error(`Secret file service mismatch: ${path}`);
    }

    let value: unknown;
    try {
      value = parseJson(
        this.cipher.decrypt(file.encryption, secretAdditionalData(userId, service)),
      );
    } catch (error) {
      throw new Error(`Failed to decrypt secret: ${service} for ${userId}`, { cause: error });
    }
    if (
      !isRecord(value) ||
      !hasExactKeys(
        value,
        file.fields.map((field) => field.key),
      )
    ) {
      throw new Error(`Secret values are invalid: ${path}`);
    }

    const entries: [string, string][] = [];
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") {
        throw new TypeError(`Secret values are invalid: ${path}`);
      }
      entries.push([key, entry]);
    }

    return {
      ...toSummary(file),
      values: Object.fromEntries(entries),
    };
  }

  async list(userId: string): Promise<readonly SecretSummary[]> {
    const directory = this.getDirectory(this.resolveEnvironment(userId));
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return [];
      throw error;
    }

    const summaries: SecretSummary[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const path = resolve(directory, entry.name);
      try {
        summaries.push(toSummary(parseSecretFile(await readFile(path, "utf8"), path)));
      } catch (error) {
        this.logger?.warn(
          { err: error, event: "secret_file_invalid", userId, path },
          "Skipping an unreadable secret file",
        );
      }
    }
    return summaries.toSorted((left, right) => left.service.localeCompare(right.service));
  }

  async delete(userId: string, service: string): Promise<boolean> {
    this.requireService(service);
    const path = this.getFilePath(this.getDirectory(this.resolveEnvironment(userId)), service);
    try {
      await unlink(path);
      return true;
    } catch (error) {
      if (isFileNotFound(error)) return false;
      throw error;
    }
  }

  private resolveEnvironment(userId: string): UserEnvironment {
    return ensureUserEnvironment(resolveUserEnvironment(this.agentDir, userId));
  }

  private getDirectory(environment: UserEnvironment): string {
    return resolve(environment.credentialsDirectory, SECRET_DIRECTORY);
  }

  private getFilePath(directory: string, service: string): string {
    return resolve(directory, `${service}.json`);
  }

  private requireService(service: string): void {
    if (!SECRET_SERVICE_PATTERN.test(service)) {
      throw new Error(`Invalid service name: ${service}`);
    }
  }
}

function toSummary(file: SecretFile): SecretSummary {
  return {
    service: file.service,
    label: file.label,
    fields: file.fields,
    allowedCommands: file.allowedCommands ?? [],
    updatedAt: file.updatedAt,
  };
}

function parseSecretFile(raw: string, path: string): SecretFile {
  let value: unknown;
  try {
    value = parseJson(raw);
  } catch (error) {
    throw new Error(`Secret file is not valid JSON: ${path}`, { cause: error });
  }
  if (!Check(secretFileSchema, value)) {
    throw new Error(
      `Secret file is invalid: ${path}. ${formatSchemaErrors(secretFileSchema, value)}`,
    );
  }
  return value;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).toSorted();
  const expected = [...keys].toSorted();
  return actual.length === expected.length && expected.every((key, index) => key === actual[index]);
}
