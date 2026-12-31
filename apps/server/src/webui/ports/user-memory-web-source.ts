import type {
  UserMemoryEditor as SourceUserMemoryEditor,
  UserMemoryReader as SourceUserMemoryReader,
} from "@modules/user-memory";

export type UserMemoryWebSource = SourceUserMemoryReader & SourceUserMemoryEditor;
