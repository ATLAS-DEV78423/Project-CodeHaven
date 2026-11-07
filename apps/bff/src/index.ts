export {
  type ApiSession,
  createApiIdentity,
  IdentityError,
  type IdentityPort,
  type RegisterInput,
} from "./identity.ts";
export { type BffConfig, type BffDeps, createBffHandler, type ProviderDeps } from "./server.ts";
export { resolveInside, serveStatic } from "./static.ts";
export {
  AuthError,
  authorizeUrl,
  createGoTrue,
  isOAuthProvider,
  OAUTH_PROVIDERS,
  type OAuthIdentity,
  type OAuthPort,
  type OAuthProvider,
} from "./supabase.ts";
