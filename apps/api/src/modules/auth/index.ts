export { ApiModuleError } from './errors';
export { registerAuthRoutes } from './routes';
export {
  AuthService,
  createAuthService,
  type AuthCredential,
  type AuthServiceOptions,
  type AuthStore,
  type ConsentRequirement,
  type RefreshRotationResult,
  type SessionIdentity,
  type SessionPrincipal,
  type TokenSet,
} from './service';
export { Argon2idPasswordHasher, type PasswordHasher } from './password';
export { AuthorizationPolicy, type AccountAccessState } from './policies';
export { AccessTokenSigner, type AccessTokenClaims, type Clock, RefreshTokenCodec } from './tokens';
