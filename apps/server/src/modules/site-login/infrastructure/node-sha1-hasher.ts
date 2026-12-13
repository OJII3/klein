import { createHash } from "node:crypto";

import type { Sha1Hasher } from "../ports/sha1-hasher";

export class NodeSha1Hasher implements Sha1Hasher {
  hash(data: Uint8Array): Uint8Array {
    return new Uint8Array(createHash("sha1").update(data).digest());
  }
}
