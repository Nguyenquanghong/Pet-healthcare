export type PaymentAttemptValue = {
  id: string;
  invoiceId: string;
  amount: number | { toString(): string };
  status: string;
  createdAt: Date;
  expiresAt: Date;
};
export type PaymentResult = {
  reference: string;
  amount: number;
  success: boolean;
  transactionNo: string;
  responseCode: string;
};
export type IpnReply = { RspCode: string; Message: string };
export interface PaymentGateway {
  // Availability for starting new payments; disabling it must not strand existing attempts.
  enabled(): boolean;
  canSettle(): boolean;
  url(attempt: PaymentAttemptValue, ip: string): string;
  verify(query: Record<string, unknown>): PaymentResult | null;
  query(attempt: PaymentAttemptValue, ip: string): Promise<PaymentResult | null>;
}
export interface PaymentRepository {
  prepare(invoiceId: string, ownerId: string): Promise<PaymentAttemptValue>;
  confirm(result: PaymentResult): Promise<IpnReply>;
  // M2.2: `branches` limits a scoped staff member to invoices of their branches (404 otherwise, before any attempt).
  latest(invoiceId: string, ownerId?: string, branches?: string[] | null): Promise<PaymentAttemptValue>;
}
