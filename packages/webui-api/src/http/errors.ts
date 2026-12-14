export class WebUiHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class WebUiBadRequestError extends WebUiHttpError {
  constructor(message: string, options?: ErrorOptions) {
    super(400, message, options);
  }
}

export class WebUiUnauthorizedError extends WebUiHttpError {
  constructor(message = "Unauthorized") {
    super(401, message);
  }
}

export class WebUiNotFoundError extends WebUiHttpError {
  constructor(message: string) {
    super(404, message);
  }
}

export class WebUiMethodNotAllowedError extends WebUiHttpError {
  constructor(message: string) {
    super(405, message);
  }
}
