import { Type } from "typebox";

import { JsonFileStore } from "@shared/io/json-file-store";

import { parseLocationFix, type LocationFix } from "../domain/location-fix";
import type { LocationTrailRepository } from "../ports/location-store";

const fixFields = {
  latitude: Type.Number({ minimum: -90, maximum: 90 }),
  longitude: Type.Number({ minimum: -180, maximum: 180 }),
  accuracyMeters: Type.Optional(Type.Number({ minimum: 0 })),
  headingDegrees: Type.Optional(Type.Number({ minimum: 0, maximum: 360 })),
  speedMetersPerSecond: Type.Optional(Type.Number({ minimum: 0 })),
};

const fixSchema = Type.Object(
  {
    ...fixFields,
    receivedAt: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

const fileSchema = Type.Object({ fixes: Type.Array(fixSchema) }, { additionalProperties: false });

/** Security: location history is personal data, so the fix file stays owner-only. */
export class FileLocationStore implements LocationTrailRepository {
  private readonly store: JsonFileStore<LocationFix[], typeof fileSchema>;

  constructor(filePath: string) {
    this.store = new JsonFileStore<LocationFix[], typeof fileSchema>({
      path: filePath,
      schema: fileSchema,
      label: "Location fixes",
      initial: () => [],
      parse: (value) => value.fixes.map((fix) => parseLocationFix(fix)),
      serialize: (fixes) => ({ fixes }),
      writeOptions: { mode: 0o600, directoryMode: 0o700 },
    });
  }

  async load(): Promise<readonly LocationFix[]> {
    await this.store.load();
    return [...this.store.getState()];
  }

  async save(fixes: readonly LocationFix[]): Promise<void> {
    await this.store.update(() => [...fixes]);
  }
}
