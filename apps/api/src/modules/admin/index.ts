export {
  AdministratorAccess,
  createAdministratorAccess,
  FixedWindowAdministratorRateLimiter,
  type NamedAdministratorAccounts,
} from './access';
export {
  registerAdminRoutes,
  type AdminAccessTokenAuthenticator,
  type AdminRouteDependencies,
} from './routes';
export { AdminService, createAdminService, redactSensitiveText } from './service';
export type * from './types';
