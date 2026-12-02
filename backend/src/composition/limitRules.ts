import type { LimitRule } from '@nipopeto/runtime';
// What Core tells the shared runtime about its own HTTP surface: the rate-limit rules for sign-in and the public
// rescue form, the size limit for sign-in bodies, and the metric label of every route Core serves or proxies.

// Sign-in bodies are parsed before the limiter (the login rule reads the account), so they get a small limit.
export const coreBodyLimits = [{ path: '/api/auth', limit: '16kb' }] as const;

// LIMIT-ROUTE-ALIASES (review 02/12): the rules match a path as Express routes it (Router defaults: case-insensitive,
// a trailing slash allowed), else '/auth/OWNER/LOGIN' or '/auth/owner/login/' reached the handler under the general
// policy, without the account bucket. Only the static parts ignore case; a rescue token keeps its own.
const routed = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

// LIMIT-ADMIN-IGNORED-EMAIL (review 02/12): the account bucket is keyed by the route (not the raw path) and by the
// field that route signs in with, normalized as AuthService does: an owner's email, an admin's username. A field the
// handler ignores (an email sent to the admin login) never changes the bucket.
const login: LimitRule = ({ req, ip, bucket, limit }) => {
  const match = req.method === 'POST' ? routed(req.path).match(/^\/auth\/(owner|admin)\/login$/i) : null;
  if (!match) return undefined;
  const kind = match[1]!.toLowerCase();
  const raw = kind === 'owner' ? req.body?.email : req.body?.username;
  const account = typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 254) : 'invalid';
  return {
    group: 'auth-login',
    read: false,
    buckets: [
      bucket(ip, limit('AUTH_LOGIN_IP_LIMIT', 1000)),
      bucket(`account:${kind}-login:${account}`, limit('AUTH_LOGIN_ACCOUNT_LIMIT', 30)),
    ],
  };
};
const register: LimitRule = ({ req, ip, bucket, limit }) =>
  req.method === 'POST' && /^\/auth\/owner\/register$/i.test(routed(req.path))
    ? { group: 'auth-register', read: false, buckets: [bucket(ip, limit('AUTH_REGISTER_IP_LIMIT', 300))] }
    : undefined;
const activation: LimitRule = ({ req, ip, bucket, limit }) =>
  req.method === 'POST' && /^\/auth\/owner\/activation(\/|$)/i.test(req.path)
    ? { group: 'auth-activation', read: false, buckets: [bucket(ip, limit('AUTH_ACTIVATION_IP_LIMIT', 300))] }
    : undefined;
// AQ-01: unauthenticated rescue reports notify an owner. The token buckets cap
// a flood against one pet across IPs (5 per 15 minutes, 20 per day); the token
// is HMACed with the other keys.
const rescue: LimitRule = ({ req, ip, bucket, limit }) => {
  const match =
    req.method === 'POST' ? routed(req.path).match(/^\/public\/pets\/([^/]{1,200})\/rescue-reports$/i) : null;
  if (!match) return undefined;
  let token = match[1]!;
  try {
    token = decodeURIComponent(token);
  } catch {}
  return {
    group: 'public-rescue',
    read: false,
    buckets: [
      bucket(ip, limit('RESCUE_REPORT_IP_LIMIT', 20)),
      bucket('rescue-token:' + token, limit('RESCUE_REPORT_TOKEN_LIMIT', 5)),
      bucket('rescue-token-day:' + token, limit('RESCUE_REPORT_TOKEN_DAILY_LIMIT', 20), 86400000),
    ],
  };
};
const password: LimitRule = ({ req, ip, bucket, limit, identity }) =>
  req.method === 'POST' && /^\/auth\/me\/password$/i.test(routed(req.path))
    ? {
        group: 'auth-password',
        read: false,
        buckets: [bucket(identity(), limit('AUTH_PASSWORD_ACTOR_LIMIT', 10)), bucket(ip, 200)],
      }
    : undefined;
// Sign-in, activation and public pages (rescue tokens) stay on the shared limiter even for GET.
const sharedReads: LimitRule = ({ req, general }) =>
  /^\/+(auth|public)(\/|$)/i.test(req.path) ? general({ shared: true }) : undefined;
// Order matters: the first rule that answers decides, and sharedReads covers every other path under /auth and /public.
export const coreLimitRules: readonly LimitRule[] = [login, register, activation, rescue, password, sharedReads];

// The metric label of a path, or undefined for 'unknown'. Core also labels the routes it only proxies to Clinic and
// Notification, so this is the whole public API. Labels never come from req.route: a proxied route and a request
// refused before the router have none.
export function coreRouteLabel(p: string): string | undefined {
  const fixed =
    /^\/api\/(auth\/(owner\/(login|register|activation(\/inspect)?)|admin\/login|me(\/password)?)|dashboard\/(core|clinic)|appointments\/(calendar|availability|capacity)|medical-records\/images|notifications\/(unread-count|send|read-all)|invoices\/checkout|bootstrap|analytics\/summary|openapi.json|docs|pets|owners|doctors|appointments|medical-records|hotel-bookings|branches|notifications|invoices|operations|payments)$/;
  if (fixed.test(p)) return p;
  // M2.2: staff branch assignment (before the /api/branches/:id template).
  if (p === '/api/branches/staff') return p;
  if (/^\/api\/branches\/staff\/[^/]{1,200}$/.test(p)) return '/api/branches/staff/:userId';
  // M2.1: a resource group is a label part, never an id.
  if (/^\/api\/appointments\/capacity\/[^/]{1,40}$/.test(p)) return '/api/appointments/capacity/:resourceGroup';
  const item = p.match(
    /^\/api\/(pets|owners|appointments|medical-records|hotel-bookings|notifications|invoices|operations|branches)\/[^/]{1,200}(\/(status|reschedule|cancel|status-history|history|undo-status|reminder|read|pay|daily-care|activation))?$/,
  );
  if (item) return `/api/${item[1]}/:id${item[2] ?? ''}`;
  if (/^\/api\/medical-records\/images\/[^/]{1,200}$/.test(p)) return '/api/medical-records/images/:id';
  if (/^\/api\/public\/rescue\/[^/]{1,200}(\/report)?$/.test(p)) return '/api/public/rescue/:token';
  const pet = p.match(/^\/api\/public\/pets\/[^/]{1,200}(\/rescue-reports)?$/);
  if (pet) return '/api/public/pets/:token' + (pet[1] ?? '');
  return undefined;
}
