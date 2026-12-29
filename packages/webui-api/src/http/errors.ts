import type { ErrorResponse, WebUiErrorCode } from "./schemas";

export function webUiErrorResponse(
  status: ErrorResponse["status"],
  code: WebUiErrorCode,
  message: string,
): ErrorResponse {
  return { status, code, message };
}

export class WebUiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: WebUiErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class WebUiBadRequestError extends WebUiHttpError {
  constructor(message: string, options?: ErrorOptions) {
    super(400, "bad_request", message, options);
  }
}

export class WebUiUnauthorizedError extends WebUiHttpError {
  constructor(message = "Unauthorized") {
    super(401, "unauthorized", message);
  }
}

export class WebUiForbiddenError extends WebUiHttpError {
  constructor(message = "Forbidden") {
    super(403, "forbidden", message);
  }
}
