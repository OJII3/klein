import {
  DEFAULT_MAX_LINES,
  defineTool,
  truncateHead,
  type ExtensionFactory,
  type ReadToolDetails,
  type ToolDefinition,
  type TruncationResult,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { MAX_RESTRICTED_FILE_BYTES, readRestrictedFile } from "./restricted-file";

export interface RestrictedReadOptions {
  readonly roots: string | readonly string[];
  readonly maxLines?: number;
  readonly maxBytes?: number;
  readonly toolName?: string;
  readonly label?: string;
  readonly description?: string;
  readonly promptSnippet?: string;
  readonly promptGuidelines?: readonly string[];
  /** Format: Subject used in error messages, for example "Skill file". Defaults to "File". */
  readonly subject?: string;
  /** Format: Root subject in the unavailable error. Defaults to "Read root". */
  readonly rootSubject?: string;
}

const DEFAULT_TOOL_NAME = "read";
const DEFAULT_LABEL = "Read File";
const DEFAULT_DESCRIPTION =
  "Read a text file from the configured readable directories. Use offset and limit for large files. Paths outside those directories and binary files are rejected.";
// External: Pi does not inherit the built-in read tool's prompt metadata when a tool overrides it.
const DEFAULT_PROMPT_SNIPPET = "Read a text file from the configured readable directories";

const restrictedReadParameters = Type.Object({
  path: Type.String({ minLength: 1 }),
  offset: Type.Optional(Type.Integer({ minimum: 1 })),
  limit: Type.Optional(Type.Integer({ minimum: 1 })),
});

/**
 * External: Pi's built-in `read` renderer reads `details.truncation` (TruncationResult). Returning
 * that public shape lets the built-in renderer show truncation warnings when overriding `read`.
 */
export function createRestrictedReadTool(
  options: RestrictedReadOptions,
): ToolDefinition<typeof restrictedReadParameters, ReadToolDetails> {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? MAX_RESTRICTED_FILE_BYTES;
  const toolName = options.toolName ?? DEFAULT_TOOL_NAME;

  return defineTool({
    name: toolName,
    label: options.label ?? DEFAULT_LABEL,
    description: options.description ?? DEFAULT_DESCRIPTION,
    promptSnippet: options.promptSnippet ?? DEFAULT_PROMPT_SNIPPET,
    promptGuidelines: options.promptGuidelines
      ? [...options.promptGuidelines]
      : [`Use ${toolName} only for files under the configured readable directories.`],
    parameters: restrictedReadParameters,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const file = await readRestrictedFile(options.roots, params.path, {
        cwd: ctx.cwd,
        stripAtPrefix: true,
        subject: options.subject,
        rootSubject: options.rootSubject,
      });
      const lines = file.content.split("\n");
      const start = (params.offset ?? 1) - 1;
      if (start >= lines.length) {
        throw new Error(`Offset ${params.offset} is beyond the end of ${params.path}`);
      }
      const truncation = selectLines(lines, start, params.limit, maxLines, maxBytes);
      const text = truncation.truncated
        ? `${truncation.content}\n… (truncated)`
        : truncation.content;

      return {
        content: [{ type: "text", text }],
        details: { truncation },
      };
    },
  });
}

export function createRestrictedReadExtension(options: RestrictedReadOptions): ExtensionFactory {
  return (pi) => {
    pi.registerTool(createRestrictedReadTool(options));
  };
}

function selectLines(
  lines: readonly string[],
  start: number,
  limit: number | undefined,
  maxLines: number,
  maxBytes: number,
): TruncationResult {
  if (limit === undefined) {
    return truncateHead(lines.slice(start).join("\n"), { maxLines, maxBytes });
  }
  return truncateHead(lines.slice(start, start + limit).join("\n"), {
    maxLines: limit,
    maxBytes,
  });
}
