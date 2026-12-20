import { createLogger } from "./logger";
import { configurePiPackageDir } from "./pi-package-dir";

configurePiPackageDir(process.env);

export async function bootstrap(): Promise<void> {
  configurePiPackageDir(process.env);
  const { bootstrapApplication } = await import("./bootstrap-application");
  await bootstrapApplication({ args: process.argv.slice(2), environment: process.env });
}

try {
  const args = process.argv.slice(2);
  if (args[0] === "mcp") {
    try {
      const { runMcpCommand } = await import("./mcp-cli");
      process.exitCode = await runMcpCommand(args.slice(1), undefined, process.env);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  } else {
    await bootstrap();
  }
} catch (error) {
  createLogger({ environment: process.env }).fatal(
    { err: error, event: "bootstrap_failed" },
    "Klein failed to start",
  );
  process.exitCode = 1;
}
