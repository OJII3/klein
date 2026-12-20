import { useCallback, useEffect, useState } from "preact/hooks";

import type { SkillFileContent, SkillsReport } from "@klein/webui-api";

import { getSkillFile, getSkills } from "../api";
import { errorText } from "../lib/error-text";
import { isAbortError, useRequestGate } from "./use-request";

const DEFAULT_SKILL_FILE = "SKILL.md";

interface UseSkillsOptions {
  active: boolean;
  onUpdated: () => void;
  selectedSkillName: string | null;
}

interface FileSelection {
  readonly skillName: string;
  readonly path: string;
}

interface FileResult extends FileSelection {
  readonly content: SkillFileContent;
}

interface FileFailure extends FileSelection {
  readonly message: string;
}

export function useSkills({ active, onUpdated, selectedSkillName }: UseSkillsOptions) {
  const [report, setReport] = useState<SkillsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileSelection, setFileSelection] = useState<FileSelection | null>(null);
  const [fileResult, setFileResult] = useState<FileResult | null>(null);
  const [fileFailure, setFileFailure] = useState<FileFailure | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileReloadKey, setFileReloadKey] = useState(0);
  const gate = useRequestGate();

  const selectedSkill = report?.skills.find((skill) => skill.name === selectedSkillName) ?? null;
  const defaultPath = selectedSkill?.files[0]?.path ?? DEFAULT_SKILL_FILE;
  const selectedPath =
    selectedSkill && fileSelection?.skillName === selectedSkill.name
      ? fileSelection.path
      : defaultPath;
  const fileContent =
    fileResult && fileResult.skillName === selectedSkill?.name && fileResult.path === selectedPath
      ? fileResult.content
      : null;
  const fileError =
    fileFailure &&
    fileFailure.skillName === selectedSkill?.name &&
    fileFailure.path === selectedPath
      ? fileFailure.message
      : null;

  const load = useCallback(async () => {
    const controller = gate.begin();
    setError(null);
    try {
      const response = await getSkills(controller.signal);
      if (!gate.isCurrent(controller)) return;
      setReport(response);
      onUpdated();
    } catch (requestError) {
      if (!gate.isCurrent(controller) || isAbortError(requestError)) return;
      setError(errorText(requestError, "Failed to load skills"));
    } finally {
      if (gate.isCurrent(controller)) gate.finish(controller);
    }
  }, [gate, onUpdated]);

  useEffect(() => {
    if (!active) {
      gate.cancel();
      return undefined;
    }
    void load();
    return () => gate.cancel();
  }, [active, gate, load]);

  useEffect(() => {
    setFileSelection(null);
    setFileResult(null);
    setFileFailure(null);
  }, [selectedSkillName]);

  useEffect(() => {
    if (!active || !selectedSkill) {
      setFileLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    const skillName = selectedSkill.name;
    const path = selectedPath;
    setFileLoading(true);

    void (async () => {
      try {
        const content = await getSkillFile(skillName, path, controller.signal);
        if (controller.signal.aborted) return;
        setFileResult({ skillName, path, content });
        setFileFailure(null);
      } catch (requestError) {
        if (controller.signal.aborted || isAbortError(requestError)) return;
        setFileResult(null);
        setFileFailure({
          skillName,
          path,
          message: errorText(requestError, "Failed to load skill file"),
        });
      } finally {
        if (!controller.signal.aborted) setFileLoading(false);
      }
    })();

    return () => controller.abort();
  }, [active, fileReloadKey, selectedPath, selectedSkill]);

  const selectFile = useCallback(
    (path: string) => {
      if (!selectedSkill) return;
      setFileSelection({ skillName: selectedSkill.name, path });
    },
    [selectedSkill],
  );

  const retryFile = useCallback(() => {
    setFileReloadKey((key) => key + 1);
  }, []);

  return {
    error,
    fileContent,
    fileError,
    fileLoading,
    reload: load,
    report,
    retryFile,
    selectedPath,
    selectedSkill,
    selectFile,
  };
}
