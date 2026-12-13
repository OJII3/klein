import { readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { Type } from "typebox";
import { Check } from "typebox/value";

import { writeFileAtomic } from "@shared/io/atomic-file";
import { formatSchemaErrors } from "@shared/io/json-file-store";
import type { UserEnvironment } from "@shared/io/user-environment";
import { isFileNotFound, parseJson } from "@shared/kernel/type-guards";
import { ensureUserEnvironment, resolveUserEnvironment } from "@shared/io/user-environment";
import {
  EncryptedSecretPayloadSchema,
  type EncryptedSecretPayload,
  type SecretCipherPort,
} from "@modules/secrets/ports/secret-cipher";

import {
  SITE_LOGIN_SERVICE_PATTERN,
  isSiteLoginService,
  type SiteLogin,
} from "../domain/site-login";
import type { SiteLoginStore } from "../ports/site-login-store";

const SITE_LOGIN_DIRECTORY = "site-logins";

const cookieSchema = Type.Object(
  {
    name: Type.String({ minLength: 1 }),
    value: Type.String(),
    domain: Type.String({ minLength: 1 }),
    path: Type.String({ minLength: 1 }),
    expires: Type.Optional(Type.Number()),
    httpOnly: Type.Optional(Type.Boolean()),
    secure: Type.Optional(Type.Boolean()),
    sameSite: Type.Optional(
      Type.Union([Type.Literal("Strict"), Type.Literal("Lax"), Type.Literal("None")]),
    ),
  },
  { additionalProperties: false },
);

const sessionSchema = Type.Object(
  {
    cookies: Type.Array(cookieSchema),
    capturedAt: Type.String({ minLength: 1 }),
    verifiedUrl: Type.String({ minLength: 1 }),
    title: Type.String(),
  },
  { additionalProperties: false },
);

const expiredReasonSchema = Type.Union([
  Type.Literal("login-page"),
  Type.Literal("http-401"),
  Type.Literal("http-403"),
  Type.Literal("missing-session"),
]);

const failureReasonSchema = Type.Union([
  Type.Literal("browser-unavailable"),
  Type.Literal("login-form-not-found"),
  Type.Literal("login-rejected"),
  Type.Literal("totp-required"),
  Type.Literal("invalid-credentials"),
]);

const stateSchema = Type.Union([
  Type.Object({ kind: Type.Literal("never-verified") }, { additionalProperties: false }),
  Type.Object(
    {
      kind: Type.Literal("verified"),
      verifiedAt: Type.String({ minLength: 1 }),
      session: sessionSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("expired"),
      expiredAt: Type.String({ minLength: 1 }),
      reason: expiredReasonSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("failed"),
      failedAt: Type.String({ minLength: 1 }),
      reason: failureReasonSchema,
    },
    { additionalProperties: false },
  ),
]);

const loginSchema = Type.Object(
  {
    service: Type.String({ minLength: 1, pattern: SITE_LOGIN_SERVICE_PATTERN.source }),
    loginUrl: Type.String({ minLength: 1 }),
    verifyUrl: Type.Optional(Type.String({ minLength: 1 })),
    credentials: Type.Object(
      {
        username: Type.String({ minLength: 1 }),
        password: Type.String({ minLength: 1 }),
        totpSecret: Type.Optional(Type.String({ minLength: 1 })),
      },
      { additionalProperties: false },
    ),
    credentialsUpdatedAt: Type.String({ minLength: 1 }),
    approval: Type.Object(
      {
        kind: Type.Literal("owner-supplied-credentials"),
        approvedAt: Type.String({ minLength: 1 }),
      },
      { additionalProperties: false },
    ),
    state: stateSchema,
    lastVerifiedAt: Type.Optional(Type.String({ minLength: 1 })),
    updatedAt: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

const siteLoginFileSchema = Type.Object(
  {
    version: Type.Literal(1),
    service: Type.String({ minLength: 1, pattern: SITE_LOGIN_SERVICE_PATTERN.source }),
    updatedAt: Type.String({ minLength: 1 }),
    encryption: EncryptedSecretPayloadSchema,
  },
  { additionalProperties: false },
);

interface SiteLoginFile {
  readonly version: 1;
  readonly service: string;
  readonly updatedAt: string;
  readonly encryption: EncryptedSecretPayload & { readonly algorithm: "aes-256-gcm" };
}

export class FileSiteLoginStore implements SiteLoginStore {
  constructor(
    private readonly agentDir: string,
    private readonly cipher: SecretCipherPort,
  ) {}

  async get(userId: string, service: string): Promise<SiteLogin | undefined> {
    this.requireService(service);
    const path = this.getFilePath(this.getDirectory(this.resolveEnvironment(userId)), service);
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }

    const file = parseSiteLoginFile(raw, path);
    if (file.service !== service) throw new Error(`Site login file service mismatch: ${path}`);

    let value: unknown;
    try {
      value = parseJson(
        this.cipher.decrypt(file.encryption, siteLoginAdditionalData(userId, service)),
      );
    } catch (error) {
      throw new Error(`Failed to decrypt site login: ${service}`, { cause: error });
    }
    const login = parseSiteLogin(value, path);
    if (login.service !== service) throw new Error(`Site login payload mismatch: ${path}`);
    return login;
  }

  async save(userId: string, login: SiteLogin): Promise<void> {
    this.requireService(login.service);
    if (!Check(loginSchema, login)) {
      throw new Error(`Site login is invalid: ${formatSchemaErrors(loginSchema, login)}`);
    }

    const environment = this.resolveEnvironment(userId);
    const directory = this.getDirectory(environment);

    const file: SiteLoginFile = {
      version: 1,
      service: login.service,
      updatedAt: login.updatedAt,
      encryption: {
        algorithm: "aes-256-gcm",
        ...this.cipher.encrypt(
          JSON.stringify(login),
          siteLoginAdditionalData(userId, login.service),
        ),
      },
    };

    const path = this.getFilePath(directory, login.service);
    await writeFileAtomic(path, `${JSON.stringify(file, undefined, 2)}\n`, {
      mode: 0o600,
      directoryMode: 0o700,
    });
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
    return resolve(environment.credentialsDirectory, SITE_LOGIN_DIRECTORY);
  }

  private getFilePath(directory: string, service: string): string {
    return resolve(directory, `${service}.json`);
  }

  private requireService(service: string): void {
    if (!isSiteLoginService(service)) throw new Error(`Invalid site login service: ${service}`);
  }
}

function siteLoginAdditionalData(userId: string, service: string): string {
  return `${userId}\u0000site-login\u0000${service}\u0000aes-256-gcm`;
}

function parseSiteLoginFile(raw: string, path: string): SiteLoginFile {
  let value: unknown;
  try {
    value = parseJson(raw);
  } catch (error) {
    throw new Error(`Site login file is not valid JSON: ${path}`, { cause: error });
  }
  if (!Check(siteLoginFileSchema, value)) {
    throw new Error(
      `Site login file is invalid: ${path}. ${formatSchemaErrors(siteLoginFileSchema, value)}`,
    );
  }
  return value;
}

function parseSiteLogin(value: unknown, path: string): SiteLogin {
  if (!Check(loginSchema, value)) {
    throw new Error(
      `Site login payload is invalid: ${path}. ${formatSchemaErrors(loginSchema, value)}`,
    );
  }
  return value;
}
