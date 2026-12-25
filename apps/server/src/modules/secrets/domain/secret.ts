/** Format: A service slug is also the file name and the environment-variable prefix. */
export const SECRET_SERVICE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/u;

/** Format: Field keys become the last segment of `KLEIN_SECRET_<SERVICE>_<FIELD>`. */
export const SECRET_FIELD_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/u;

export const SECRET_ENVIRONMENT_ALIAS_PATTERN = /^[A-Z_][A-Z0-9_]{0,63}$/u;

/** Security: Variables the shell owns; a secret must not replace them. */
const RESERVED_ENVIRONMENT_ALIASES = new Set([
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "LANG",
  "TERM",
  "IFS",
  "ENV",
  "BASH_ENV",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "PYTHONPATH",
  "NODE_OPTIONS",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
]);

/** External: Discord modals accept at most five text inputs. */
export const SECRET_MAX_FIELDS = 5;

export const SECRET_DEFAULT_REQUEST_TTL_MINUTES = 15;
export const SECRET_MAX_REQUEST_TTL_MINUTES = 60;
export const SECRET_MAX_ALLOWED_COMMANDS = 10;
export const SECRET_ALLOWED_COMMAND_MAX_LENGTH = 200;

/** Security: Allowed commands are shell prefixes, so shell control operators must be rejected. */
const SHELL_CONTROL_OPERATORS = /[;&|<>()`\r\n]/u;

export interface SecretField {
  readonly key: string;
  readonly label: string;
  readonly env?: string;
}

export interface SecretSummary {
  readonly service: string;
  readonly label: string;
  readonly fields: readonly SecretField[];
  /** Security: Command prefixes the user approved when saving this secret. */
  readonly allowedCommands: readonly string[];
  readonly updatedAt: string;
}

/** Security: Decrypted secret values, only used to build a command environment. */
export interface SecretValues extends SecretSummary {
  readonly values: Readonly<Record<string, string>>;
}

export function secretEnvironmentVariableName(service: string, fieldKey: string): string {
  return `KLEIN_SECRET_${service.toUpperCase().replaceAll("-", "_")}_${fieldKey.toUpperCase()}`;
}

export function normalizeSecretCommand(command: string): string {
  return command.trim().replaceAll(/\s+/gu, " ");
}

export function validateSecretAllowedCommands(commands: readonly string[]): string | undefined {
  if (commands.length === 0) return "At least one allowed command is required.";
  if (commands.length > SECRET_MAX_ALLOWED_COMMANDS) {
    return `At most ${SECRET_MAX_ALLOWED_COMMANDS} allowed commands are supported.`;
  }
  for (const raw of commands) {
    if (SHELL_CONTROL_OPERATORS.test(raw)) {
      return `An allowed command must be a single command without shell operators: ${raw}`;
    }
    const command = normalizeSecretCommand(raw);
    if (command.length === 0 || command.length > SECRET_ALLOWED_COMMAND_MAX_LENGTH) {
      return `Allowed commands must be 1 to ${SECRET_ALLOWED_COMMAND_MAX_LENGTH} characters.`;
    }
  }
  return undefined;
}

/**
 * Security: `secret_run` only injects a secret into a command whose prefix the user
 * approved, and refuses shell chaining that could escape that prefix.
 */
export function matchAllowedSecretCommand(
  command: string,
  allowedCommands: readonly string[],
): string | undefined {
  if (SHELL_CONTROL_OPERATORS.test(command)) return undefined;
  const normalized = normalizeSecretCommand(command);
  return allowedCommands.find((allowed) => {
    const prefix = normalizeSecretCommand(allowed);
    return normalized === prefix || normalized.startsWith(`${prefix} `);
  });
}

/** External: Discord modal titles and input labels are single-line. */
export function normalizeSecretLabel(label: string): string {
  return label.replaceAll(/\s+/gu, " ").trim();
}

export function validateSecretFields(fields: readonly SecretField[]): string | undefined {
  if (fields.length === 0) return "At least one field is required.";
  if (fields.length > SECRET_MAX_FIELDS) {
    return `At most ${SECRET_MAX_FIELDS} fields are supported.`;
  }

  const keys = new Set<string>();
  const environmentNames = new Set<string>();
  const aliases = new Set<string>();
  for (const field of fields) {
    if (!SECRET_FIELD_KEY_PATTERN.test(field.key)) {
      return `Invalid field key: ${field.key}`;
    }
    if (keys.has(field.key)) return `Duplicate field key: ${field.key}`;
    keys.add(field.key);

    const label = normalizeSecretLabel(field.label);
    if (label.length === 0 || label.length > 45) {
      return `Field labels must be 1 to 45 characters: ${field.key}`;
    }

    const environmentName = secretEnvironmentVariableName("service", field.key);
    if (environmentNames.has(environmentName)) {
      return `Field keys collide as environment variables: ${field.key}`;
    }
    environmentNames.add(environmentName);

    if (field.env !== undefined) {
      if (!SECRET_ENVIRONMENT_ALIAS_PATTERN.test(field.env)) {
        return `Invalid environment alias: ${field.env}`;
      }
      if (field.env.startsWith("KLEIN_SECRET_")) {
        return "Environment aliases cannot use the KLEIN_SECRET_ prefix.";
      }
      if (RESERVED_ENVIRONMENT_ALIASES.has(field.env)) {
        return `The environment alias ${field.env} is reserved by the shell.`;
      }
      if (aliases.has(field.env)) {
        return `Duplicate environment alias: ${field.env}`;
      }
      aliases.add(field.env);
    }
  }
  return undefined;
}
