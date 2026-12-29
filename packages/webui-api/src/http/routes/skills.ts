import { Elysia } from "elysia";

import type { SkillsReport } from "../../contract/skills";
import type { SkillReader } from "../../ports";
import { webUiErrorResponse } from "../errors";
import {
  SkillFileContentSchema,
  SkillFileQuerySchema,
  SkillParamsSchema,
  SkillsReportSchema,
  WebUiErrorResponseMap,
} from "../schemas";

export function createSkillRoutes(dependencies: { readonly skills?: SkillReader }) {
  return new Elysia({ name: "klein-webui-skills", prefix: "/api" })
    .get(
      "/skills",
      { response: { 200: SkillsReportSchema, ...WebUiErrorResponseMap } },
      async () => dependencies.skills?.list() ?? emptySkillsReport(),
    )
    .get(
      "/skills/:name/file",
      {
        params: SkillParamsSchema,
        query: SkillFileQuerySchema,
        response: { 200: SkillFileContentSchema, ...WebUiErrorResponseMap },
      },
      async ({ params, query, status }) => {
        if (!dependencies.skills) {
          return status(404, webUiErrorResponse(404, "not_found", "Skills are not available"));
        }
        const file = await dependencies.skills.readFile(params.name, query.path);
        if (!file) {
          return status(404, webUiErrorResponse(404, "not_found", "Skill file not found"));
        }
        return file;
      },
    );
}

function emptySkillsReport(): SkillsReport {
  return { profile: "", directory: "", directoryExists: false, skills: [], diagnostics: [] };
}
