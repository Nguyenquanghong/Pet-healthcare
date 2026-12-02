import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/client/index.js';
import { DEFAULT_BRANCH_ID, parseEnvelope, type NotificationPayload, type Envelope } from '@nipopeto/contracts';
import { currentRequestId } from '@nipopeto/runtime';

// P2 proof adapter; future Clinic domains pass the same transaction used for
// their appointment/medical mutation. No Core client or domain repository here.
export async function writeNotification(
  tx: Pick<Prisma.TransactionClient, 'outboxEvent'>,
  payload: Omit<NotificationPayload, 'notificationId'>,
) {
  // M2.3: the branch rides along only when it is not main, so main traffic keeps its bytes.
  const { branchId, ...rest } = payload;
  const id = randomUUID(),
    notificationId = randomUUID(),
    occurredAt = new Date().toISOString();
  const event: Envelope = {
    eventId: id,
    eventType: 'notification.requested.v1',
    schemaVersion: 1,
    producer: 'clinic',
    aggregateType: 'notification',
    aggregateId: notificationId,
    aggregateVersion: 1,
    occurredAt,
    correlationId: currentRequestId() ?? id,
    payload: {
      ...rest,
      notificationId,
      createdAt: payload.createdAt ?? occurredAt,
      sentAt: payload.sentAt ?? occurredAt,
      ...(branchId && branchId !== DEFAULT_BRANCH_ID ? { branchId } : {}),
    },
  };
  parseEnvelope(JSON.stringify(event));
  await tx.outboxEvent.create({ data: { id, envelope: event as unknown as Prisma.InputJsonValue } });
  return notificationId;
}
