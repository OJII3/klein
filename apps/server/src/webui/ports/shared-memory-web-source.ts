import type {
  SharedMemoryEditor as SourceSharedMemoryEditor,
  SharedMemoryReader as SourceSharedMemoryReader,
} from "@modules/shared-memory";

export type SharedMemoryWebSource = SourceSharedMemoryReader & SourceSharedMemoryEditor;
