import type { SiteSession, SiteSessionCookie } from "../domain/site-login";

export interface SiteLoginPageState {
  readonly url: string;
  readonly title: string;
  readonly httpStatus?: number;
  readonly hasUsernameField: boolean;
  readonly hasPasswordField: boolean;
  readonly hasTotpField: boolean;
  readonly hasSubmit: boolean;
}

export interface SiteLoginPage extends AsyncDisposable {
  state(): Promise<SiteLoginPageState>;
  fillCredentials(username: string, password: string): Promise<void>;
  fillTotp(code: string): Promise<void>;
  submit(): Promise<SiteLoginPageState>;
  cookies(): Promise<readonly SiteSessionCookie[]>;
}

export interface SiteLoginBrowser {
  open(url: string, session?: SiteSession): Promise<SiteLoginPage>;
}
