import express from 'express';
import type { Express, RequestHandler } from 'express';
import swaggerUi from 'swagger-ui-express';
import type { PrismaClient } from '@prisma/client';
import { servicePrefixes } from '@nipopeto/contracts';
import openapi from '../../openapi.json' with { type: 'json' };
import { HotelBookingsService } from '../application/services/hotelBookings.js';
import { AuthService } from '../application/services/auth.js';
import { PetsService } from '../application/services/pets.js';
import { ListsService } from '../application/services/lists.js';
import { PrismaListsRepository } from '../infrastructure/persistence/listsRepository.js';
import { createListsRouter } from '../routes/lists.js';
import { OwnersService } from '../application/services/owners.js';
import { OwnerActivationService } from '../application/services/ownerActivation.js';
import { PrismaOwnerActivationRepository } from '../infrastructure/persistence/ownerActivationRepository.js';
import { activationTokenAdapter } from '../infrastructure/security/activationToken.js';
import { PublicRescueService } from '../application/services/publicRescue.js';
import { InvoicesService } from '../application/services/invoices.js';
import { BookingLifecycleService, lifecycleByKind } from '../application/services/bookingLifecycle.js';
import { PrismaHotelLifecycleStore } from '../infrastructure/persistence/bookingLifecycleRepository.js';
import {
  AppointmentService,
  MedicalRecordsService,
  NotificationsService,
  PrismaAppointmentLifecycleStore,
  PrismaNotificationRepository,
  appointmentInvoiceSource,
  clinicalBootstrap,
  clinicalListSource,
  createAppointmentDependencies,
  createAppointmentsRouter,
  createBootstrapRouter,
  createClinicalListsRouter,
  createMedicalDependencies,
  createMedicalRecordsRouter,
  createNotificationsRouter,
  mountClinicDashboard,
  notificationBootstrap,
} from '../legacy/index.js';
import { VietQrGenerator } from '../infrastructure/payments/vietqr.js';
import { PaymentsService } from '../application/services/payments.js';
import { PrismaPaymentRepository } from '../infrastructure/persistence/paymentRepository.js';
import { VnpaySandboxGateway } from '../infrastructure/security/vnpay.js';
import { bankTransferConfig } from '../infrastructure/config/bankTransfer.js';
import { createPaymentsRouter } from '../routes/payments.js';
import { BootstrapService } from '../application/services/bootstrap.js';
import { createHotelDependencies } from '../infrastructure/persistence/hotelRepository.js';
import { PrismaUserRepository } from '../infrastructure/persistence/userRepository.js';
import { PrismaPetRepository } from '../infrastructure/persistence/petRepository.js';
import { PrismaOwnerRepository } from '../infrastructure/persistence/ownerRepository.js';
import { createPublicRescueDependencies } from '../infrastructure/persistence/publicRescueRepository.js';
import { PrismaInvoiceRepository } from '../infrastructure/persistence/invoiceRepository.js';
import { PrismaBootstrapRepository } from '../infrastructure/persistence/bootstrapRepository.js';
import { databaseHealthCheck } from '../infrastructure/persistence/healthRepository.js';
import { passwordAdapter, tokenAdapter } from '../infrastructure/security/authAdapters.js';
import { qrTokenAdapter } from '../infrastructure/security/qrToken.js';
import { ClinicBillingRemote } from '../infrastructure/http/clinicBillingRemote.js';
import { serviceVersion } from '../lib/version.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { serviceProxy } from '../gateway/serviceProxy.js';
import { notificationScopeHeaders } from './notificationScope.js';
import { createAuthRouter } from '../routes/auth.js';
import { createHotelBookingsRouter } from '../routes/hotelBookings.js';
import { createHotelCapacityRouter } from '../routes/hotelCapacity.js';
import { HotelCapacityService } from '../application/services/hotelCapacity.js';
import { PrismaHotelCapacityRepository } from '../infrastructure/persistence/hotelCapacityRepository.js';
import { createBranchesRouter } from '../routes/branches.js';
import { BranchesService } from '../application/services/branches.js';
import { PrismaBranchRepository } from '../infrastructure/persistence/branchRepository.js';
import { createInvoicesRouter } from '../routes/invoices.js';
import { createPetsRouter } from '../routes/pets.js';
import { createOwnersRouter } from '../routes/owners.js';
import { createPublicRouter } from '../routes/public.js';
import { mountAppointmentBilling } from '../routes/appointmentBilling.js';
import { mountBillingEvidence } from '../routes/internal/billing.js';
import { mountDashboards } from '../routes/dashboard.js';
import { AppointmentInvoiceBilling } from './appointmentBilling.js';
import { servesClinical, type CoreSettings } from './config.js';
import { mountDirectory, mountNotificationAuthorization } from './internalRoutes.js';

// Paths the gateway forwards to Clinic; the proxy checks them again after resolving the URL.
const clinicPrefixes = servicePrefixes('clinic');
const notificationPrefixes = servicePrefixes('notification');

export type CoreRouteOptions = {
  // The appointment and medical-record routers, the clinical list routes and the repository sources behind them. Off when a
  // Clinic service is split off (servesClinical), where the proxy answers those paths.
  clinical: boolean;
  // Only the legacy entrypoint: /api/auth with its limiter, /api/bootstrap and the in-process /api/notifications (which also needs `clinical`).
  monolith?: { authLimiter: RequestHandler };
};

// The OpenAPI document, its docs page and the health check: no authentication and no domain.
function mountServiceInfo(app: Express, client: PrismaClient) {
  const checkDatabase = databaseHealthCheck(client);
  app.get('/api/openapi.json', (_req, res) => res.json(openapi));
  app.use(
    '/api/docs',
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
      );
      next();
    },
    swaggerUi.serve,
    swaggerUi.setup(openapi, { customSiteTitle: 'NIPOPETO API docs' }),
  );

  app.get('/api/health', async (_req, res) => {
    try {
      await checkDatabase();
      res.json({ status: 'ok', service: 'NIPOPETO API', version: serviceVersion, database: 'connected' });
    } catch {
      res
        .status(503)
        .json({ status: 'degraded', service: 'NIPOPETO API', version: serviceVersion, database: 'disconnected' });
    }
  });
}

// The dashboard repository of the monolith's /api/bootstrap: it reads the clinical and notification tables only where this
// process serves clinical routes (servesClinical), as the repository of every other route does.
const bootstrapRepository = (client: PrismaClient, clinical: boolean) =>
  clinical
    ? new PrismaBootstrapRepository(client, clinicalBootstrap, notificationBootstrap)
    : new PrismaBootstrapRepository(client);

// The routes every Core composition shares. The order is part of the contract: the first matching mount answers.
export function mountCoreRoutes(app: Express, client: PrismaClient, { clinical, monolith }: CoreRouteOptions) {
  // Read when the routes are mounted, so a restart picks up a changed environment.
  const bankTransfer = bankTransferConfig(process.env);
  const activation = new OwnerActivationService(
    new PrismaOwnerActivationRepository(client),
    activationTokenAdapter,
    passwordAdapter,
  );
  const lifecycle = new BookingLifecycleService(
    lifecycleByKind({
      hotel: new PrismaHotelLifecycleStore(client),
      ...(clinical ? { appointment: new PrismaAppointmentLifecycleStore(client) } : {}),
    }),
  );

  mountServiceInfo(app, client);
  if (monolith)
    app.use(
      '/api/auth',
      monolith.authLimiter,
      createAuthRouter(
        new AuthService({ users: new PrismaUserRepository(client), passwords: passwordAdapter, tokens: tokenAdapter }),
        activation,
      ),
    );
  app.use('/api/public', createPublicRouter(new PublicRescueService(createPublicRescueDependencies(client))));
  const lists = new ListsService(new PrismaListsRepository(client, clinical ? clinicalListSource : undefined));
  app.use('/api', createListsRouter(lists));
  if (clinical) app.use('/api', createClinicalListsRouter(lists));
  if (monolith)
    app.use(
      '/api/bootstrap',
      requireAuth,
      createBootstrapRouter(new BootstrapService(bootstrapRepository(client, clinical))),
    );
  app.use('/api/pets', requireAuth, createPetsRouter(new PetsService(new PrismaPetRepository(client), qrTokenAdapter)));
  app.use(
    '/api/owners',
    requireAuth,
    requirePermission('owner.manage'),
    createOwnersRouter(new OwnersService(new PrismaOwnerRepository(client)), activation),
  );
  if (clinical) {
    app.use(
      '/api/appointments',
      requireAuth,
      createAppointmentsRouter(new AppointmentService(createAppointmentDependencies(client), lifecycle)),
    );
    app.use(
      '/api/medical-records',
      requireAuth,
      createMedicalRecordsRouter(new MedicalRecordsService(createMedicalDependencies(client))),
    );
  }
  app.use(
    '/api/hotel-bookings',
    requireAuth,
    createHotelBookingsRouter(new HotelBookingsService(createHotelDependencies(client), lifecycle)),
  );
  app.use(
    '/api/hotel-capacity',
    requireAuth,
    createHotelCapacityRouter(new HotelCapacityService(new PrismaHotelCapacityRepository(client))),
  );
  // M1 multi-branch: after requireAuth, like every other Core resource (no exception in currentAccount).
  app.use('/api/branches', requireAuth, createBranchesRouter(new BranchesService(new PrismaBranchRepository(client))));
  if (monolith && clinical)
    app.use(
      '/api/notifications',
      requireAuth,
      createNotificationsRouter(new NotificationsService(new PrismaNotificationRepository(client))),
    );
  app.use(
    '/api/invoices',
    requireAuth,
    createInvoicesRouter(
      new InvoicesService(
        new PrismaInvoiceRepository(client, clinical ? appointmentInvoiceSource : undefined),
        bankTransfer,
        new VietQrGenerator(),
      ),
    ),
  );
  app.use(
    '/api/payments',
    createPaymentsRouter(
      new PaymentsService(
        new PrismaPaymentRepository(client),
        new VnpaySandboxGateway({
          tmnCode: process.env.VNPAY_TMN_CODE || '',
          hashSecret: process.env.VNPAY_HASH_SECRET || '',
          returnUrl: process.env.VNPAY_RETURN_URL || '',
          active: process.env.VNPAY_ENABLED === 'true',
        }),
        bankTransfer,
      ),
    ),
  );
}

// What only the gateway composition mounts, ahead of the shared routes: the shared auth policy, the private Core endpoints,
// the dashboards, and the Clinic and Notification services when they are split off.
export function mountSplitRoutes(app: Express, db: PrismaClient, settings: CoreSettings, runtimeActive: boolean) {
  const { config, clinic, notification } = settings;
  if (runtimeActive)
    app.use(
      '/api/auth',
      createAuthRouter(
        new AuthService({ users: new PrismaUserRepository(db), passwords: passwordAdapter, tokens: tokenAdapter }),
        new OwnerActivationService(new PrismaOwnerActivationRepository(db), activationTokenAdapter, passwordAdapter),
      ),
    );
  mountDirectory(app, db, config.directoryToken ?? config.clinicToken);
  const account = (id: string) => db.user.findUnique({ where: { id }, select: { role: true } });
  mountDashboards(app, { core: new BootstrapService(new PrismaBootstrapRepository(db)), account });
  if (servesClinical(settings))
    mountClinicDashboard(app, {
      clinic: new BootstrapService(new PrismaBootstrapRepository(db, clinicalBootstrap)),
      account,
    });
  if (clinic) {
    app.use(
      [...clinicPrefixes],
      express.json({ limit: '8mb' }),
      serviceProxy({
        name: 'clinic',
        origin: clinic,
        prefixes: clinicPrefixes,
        forwardRequestHeaders: ['authorization', 'idempotency-key'],
        forwardResponseHeaders: ['x-service-instance', 'x-service-degraded', 'retry-after', 'cache-control'],
        timeoutMs: 6000,
        unavailableMessage: 'Clinic service unavailable. Retry the same request key.',
        notFoundMessage: 'Clinic route not found.',
      }),
    );
    const billing = new AppointmentInvoiceBilling(db, new ClinicBillingRemote(clinic, config.clinicToken!));
    mountBillingEvidence(app, billing, config.evidenceToken ?? config.clinicToken!);
    mountAppointmentBilling(app, billing);
  }
  mountNotificationAuthorization(app, db, config.notificationToken);

  const notificationProxy = notification
    ? serviceProxy({
        name: 'notification',
        origin: notification,
        prefixes: notificationPrefixes,
        forwardRequestHeaders: ['authorization', 'idempotency-key'],
        forwardResponseHeaders: ['retry-after', 'x-service-degraded', 'x-service-instance'],
        actorHeaders: notificationScopeHeaders,
        timeoutMs: 4000,
        unavailableMessage: 'Notification service unavailable. Retry the same request key.',
        notFoundMessage: 'Notification route not found.',
      })
    : null;
  app.use([...notificationPrefixes], express.json({ limit: '96kb' }), (req, res, next) => {
    if (!notificationProxy) {
      res.status(503).json({ error: 'Notification service is not configured.' });
      return;
    }
    return notificationProxy(req, res, next);
  });
}
