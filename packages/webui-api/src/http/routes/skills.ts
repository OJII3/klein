import { Elysia } from "elysia";

import type { SkillsReport } from "../../contract/skills";
import type { SkillReader } from "../../ports";
import { WebUiNotFoundError } from "../errors";
import {
  ErrorResponseSchema,
  SkillFileContentSchema,
  SkillFileQuerySchema,
  SkillParamsSchema,
  SkillsReportSchema,
} from "../schemas";

export function createSkillRoutes(dependencies: { readonly skills?: SkillReader }) {
  return new Elysia({ name: "klein-webui-skills", prefix: "/api" })
    .get("/skills", async () => dependencies.skills?.list() ?? emptySkillsReport(), {
      response: { 200: SkillsReportSchema, 401: ErrorResponseSchema },
    })
    .get(
      "/skills/:name/file",
      async ({ params, query }) => {
        if (!dependencies.skills) throw new WebUiNotFoundError("Skills are not available");
        const file = await dependencies.skills.readFile(params.name, query.path);
        if (!file) throw new WebUiNotFoundError("Skill file not found");
        return file;
      },
      {
        params: SkillParamsSchema,
        query: SkillFileQuerySchema,
        response: {
          200: SkillFileContentSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          422: ErrorResponseSchema,
        },
      },
    );
}

function emptySkillsReport(): SkillsReport {
  return { profile: "", directory: "", directoryExists: false, skills: [], diagnostics: [] };
}
