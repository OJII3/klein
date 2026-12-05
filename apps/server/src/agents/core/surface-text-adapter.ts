export interface SurfaceTextAdapter {
  extract(input: Record<string, unknown>): readonly string[];
  replace(input: Record<string, unknown>, texts: readonly string[]): Record<string, unknown>;
}

export function singleTextField(field: string): SurfaceTextAdapter {
  return {
    extract(input) {
      const value = input[field];
      return typeof value === "string" ? [value] : [];
    },
    replace(input, texts) {
      const [text] = texts;
      return text === undefined ? input : { ...input, [field]: text };
    },
  };
}

export function optionalSingleTextField(field: string): SurfaceTextAdapter {
  return {
    extract(input) {
      if (!(field in input)) return [];
      const value = input[field];
      return typeof value === "string" ? [value] : [];
    },
    replace(input, texts) {
      const [text] = texts;
      return text === undefined ? input : { ...input, [field]: text };
    },
  };
}
