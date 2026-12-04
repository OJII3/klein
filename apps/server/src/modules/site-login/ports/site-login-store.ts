import type { SiteLogin } from "../domain/site-login";

export interface SiteLoginStore {
  get(userId: string, service: string): Promise<SiteLogin | undefined>;
  save(userId: string, login: SiteLogin): Promise<void>;
  delete(userId: string, service: string): Promise<boolean>;
}
