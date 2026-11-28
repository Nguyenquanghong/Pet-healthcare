import amqp from 'amqplib';
import { consumes, parseEnvelope, type Envelope } from '@nipopeto/contracts';
import { logEvent } from './eventLog.js';
import { defaultClassify, failureCode, type ClassifyFailure, type FailureKind } from './failures.js';
import { publishConfirmed } from './publisher.js';
import { retryDelays, retryQueue, retryTarget } from './retry.js';
import { type ConsumerName } from './topology.js';
export interface ConsumerOptions {
  // Delay before each retry; default BROKER_RETRY_DELAYS_MS, else defaultRetryDelaysMs.
  retryDelaysMs?: readonly number[];
  // Tests only: the former ladder of b and 2b ms (three attempts in all).
  retryBaseMs?: number;
  classify?: ClassifyFailure;
  // Test callbacks only; never exposed by HTTP/environment variables.
  afterCommit?: () => void | Promise<void>;
  beforeRepublish?: () => void | Promise<void>;
  afterRepublishConfirm?: () => void | Promise<void>;
}
export async function consumeEvents(
  brokerUrl: string,
  queue: string,
  consumerName: ConsumerName,
  apply: (raw: string) => Promise<unknown>,
  options: ConsumerOptions = {},
) {
  // Validated before connecting: a bad ladder fails the start, not the first retry.
  const delays = resolveDelays(options);
  const classify = options.classify ?? defaultClassify;
  const { connection, channel } = await openConfirmChannel(brokerUrl);
  const done = new Promise<void>(resolve => connection.once('close', resolve));
  let closing = false,
    disconnected = false;
  channel.once('close', () => {
    disconnected = true;
    if (!closing) void connection.close().catch(() => {});
  });
  const pending = new Set<Promise<void>>();
  const terminate = async () => {
    closing = true;
    await channel.close().catch(() => {});
    await connection.close().catch(() => {});
  };
  try {
    await assertTopology(channel, queue, delays);
  } catch (error) {
    await terminate();
    throw error;
  }
  async function handle(message: amqp.ConsumeMessage) {
    const started = performance.now();
    const { observed, valid, reason: rejected } = inspectMessage(message, consumerName);
    let reason = rejected,
      failure: FailureKind = 'permanent';
    if (valid) {
      try {
        const applied = await apply(message.content.toString('utf8'));
        logEvent(consumerName, observed!, applied === false ? 'effect-duplicate' : 'effect-committed', started);
        try {
          await options.afterCommit?.();
        } catch {
          await terminate();
          return;
        }
        if (!disconnected) {
          channel.ack(message);
          logEvent(consumerName, observed!, 'acknowledged', started);
        }
        return;
      } catch (error) {
        reason = failureCode(error);
        failure = classifySafely(classify, error);
      }
    }
    const attempt = attemptOf(message);
    // The message waits in a retry queue, not in this handler: the next message runs now.
    const target = retryTarget(queue, attempt, failure, delays);
    try {
      if (disconnected) return;
      await options.beforeRepublish?.();
      await republish(channel, target.queue, message, attempt + 1, reason, failure);
      if (observed)
        logEvent(consumerName, observed, target.delay === null ? 'dlq-confirmed' : 'retry-confirmed', started);
      await options.afterRepublishConfirm?.();
      if (!disconnected) channel.ack(message);
    } catch {
      await terminate();
    } // original remains unacknowledged
  }
  const result = await channel.consume(queue, message => {
    if (!message) {
      void terminate();
      return;
    }
    const work = handle(message)
      .catch(() => terminate())
      .finally(() => pending.delete(work));
    pending.add(work);
  });
  return {
    done,
    channel,
    connection,
    close: async () => {
      if (closing) {
        await done;
        return;
      }
      closing = true;
      if (!disconnected) await channel.cancel(result.consumerTag).catch(() => {});
      await Promise.allSettled([...pending]);
      await terminate();
    },
  };
}

function resolveDelays(options: ConsumerOptions) {
  if (options.retryDelaysMs) return retryDelays(options.retryDelaysMs.join(','));
  if (options.retryBaseMs !== undefined) return retryDelays(`${options.retryBaseMs},${options.retryBaseMs * 2}`);
  return retryDelays();
}

async function openConfirmChannel(brokerUrl: string) {
  const connection = await amqp.connect(brokerUrl, { timeout: 5000 });
  connection.on('error', () => {});
  const channel = await connection.createConfirmChannel().catch(async error => {
    await connection.close().catch(() => {});
    throw error;
  });
  channel.on('error', () => {});
  return { connection, channel };
}

// The work queue, its DLQ and one TTL queue per retry delay that dead-letters back into the work queue.
async function assertTopology(channel: amqp.ConfirmChannel, queue: string, delays: readonly number[]) {
  await channel.assertQueue(queue, { durable: true });
  await channel.assertQueue(`${queue}.dlq`, { durable: true });
  for (const delay of delays)
    await channel.assertQueue(retryQueue(queue, delay), {
      durable: true,
      messageTtl: delay,
      deadLetterExchange: '',
      deadLetterRoutingKey: queue,
    });
  await channel.prefetch(1);
}

// `observed` is kept when the envelope parsed, even if this consumer does not handle its type, so the retry/DLQ step can log it.
function inspectMessage(message: amqp.ConsumeMessage, consumerName: ConsumerName) {
  let observed: Envelope | undefined;
  try {
    observed = parseEnvelope(message.content.toString('utf8'));
    const valid = consumes(consumerName, observed.eventType);
    return { observed, valid, reason: valid ? 'INVALID_EVENT' : 'UNSUPPORTED_EVENT' };
  } catch {
    return { observed, valid: false, reason: 'INVALID_EVENT' };
  }
}

// A classifier that throws must not lose the message: treat the failure as transient.
function classifySafely(classify: ClassifyFailure, error: unknown): FailureKind {
  try {
    return classify(error);
  } catch {
    return 'transient';
  }
}

function attemptOf(message: amqp.ConsumeMessage) {
  const header = message.properties.headers?.['p2-attempt'];
  return Number.isSafeInteger(header) && header >= 0 ? (header as number) : 0;
}

function republish(
  channel: amqp.ConfirmChannel,
  targetQueue: string,
  message: amqp.ConsumeMessage,
  attempt: number,
  reason: string,
  failure: FailureKind,
) {
  return publishConfirmed(channel, '', targetQueue, message.content, {
    ...message.properties,
    headers: { ...message.properties.headers, 'p2-attempt': attempt, 'p2-error-code': reason, 'p2-failure': failure },
  });
}
