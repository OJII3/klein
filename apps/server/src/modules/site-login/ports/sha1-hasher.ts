export interface Sha1Hasher {
  hash(data: Uint8Array): Uint8Array;
}
