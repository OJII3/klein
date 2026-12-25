import type { WebUiErrorCode } from "./schemas";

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

export class WebUiValidationError extends WebUiHttpError {
  constructor(message: string, options?: ErrorOptions) {
    super(422, "validation_failed", message, options);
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

export class WebUiNotFoundError extends WebUiHttpError {
  constructor(message: string) {
    super(404, "not_found", message);
  }
}

export class WebUiMethodNotAllowedError extends WebUiHttpError {
  constructor(message: string) {
    super(405, "method_not_allowed", message);
  }
}
