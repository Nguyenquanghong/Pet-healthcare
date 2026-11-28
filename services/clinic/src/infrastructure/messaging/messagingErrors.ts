import { permanentOn } from '@nipopeto/messaging';

// P03: what no retry can heal in Clinic's event consumer. Everything else (Core or
// the database not answering, a timeout) goes through the broker retry ladder.
// A Prisma validation error is a query built wrongly by the code, the same every time.
// BILLING_TERMINAL_CONFLICT: a second billing terminal that contradicts the one already applied (other appointment,
// state or invoice). Replaying it cannot agree with the recorded terminal, so it goes to the DLQ at once instead of
// waiting out the retry ladder; the DLQ alert then asks for a manual comparison of Core's operation and Clinic's reservation.
const prismaValidation = (error: unknown) => error instanceof Error && error.name === 'PrismaClientValidationError';
export const classifyClinicFailure = permanentOn(
  ['UNSUPPORTED_EVENT', 'TERMINAL_CONFLICT', 'BILLING_TERMINAL_CONFLICT'],
  prismaValidation,
);
