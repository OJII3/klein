import { Type } from "typebox";

export interface EncryptedSecretPayload {
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}

export const EncryptedSecretPayloadSchema = Type.Object(
  {
    algorithm: Type.Literal("aes-256-gcm"),
    iv: Type.String({ minLength: 1 }),
    tag: Type.String({ minLength: 1 }),
    data: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

export interface SecretCipherPort {
  encrypt(plaintext: string, additionalData: string): EncryptedSecretPayload;
  decrypt(payload: EncryptedSecretPayload, additionalData: string): string;
}

export function secretAdditionalData(userId: string, service: string): string {
  return `${userId}\u0000${service}\u0000aes-256-gcm`;
}
