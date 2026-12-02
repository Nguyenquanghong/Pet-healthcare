import type { Actor } from '../../domain/auth.js';
import type { BlobStore } from './blobs.js';
export type MedicalRecordValue = {
  id: string;
  petId: string;
  ownerId: string;
  appointmentId: string | null;
  doctorId: string | null;
  doctorName: string;
  revision: number;
  visitDate: Date;
  title: string;
  symptoms: string | null;
  diagnosis: string;
  treatment: string;
  medications: string | null;
  vaccineName: string | null;
  followUpDate: Date | null;
  weightKg: number | { toString(): string } | null;
  temperatureC: number | { toString(): string } | null;
  heartRateBpm: number | null;
  internalNote: string | null;
  createdAt: Date;
  updatedAt: Date;
};

// AQ-09 Claim Check: the row holds a claim on a bucket object, never the bytes.
// storageKey is null only for legacy base64 rows not yet moved by the migration tool.
export type MedicalImageValue = {
  id: string;
  petId: string;
  title: string;
  mimeType: string;
  createdAt: Date;
  storageKey: string | null;
  sizeBytes: number | null;
};
export type MedicalImageWrite = {
  id: string;
  petId: string;
  title: string;
  mimeType: string;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
};

export type MedicalWrite = {
  petId: string;
  ownerId: string;
  appointmentId: string | null;
  doctorId: string;
  doctorName: string;
  visitDate: Date;
  title: string;
  symptoms: string | null;
  diagnosis: string;
  treatment: string;
  medications: string | null;
  vaccineName: string | null;
  followUpDate: Date | null;
  weightKg?: number | null;
  temperatureC?: number | null;
  heartRateBpm?: number | null;
  internalNote: string | null;
};

// The author (doctorId/doctorName) is fixed at creation; edits never reassign it.
export type MedicalUpdate = Partial<
  Omit<MedicalWrite, 'petId' | 'ownerId' | 'appointmentId' | 'doctorId' | 'doctorName'>
>;

// AQ-15 audit entry; before/after are full record snapshots (staff-only).
export type MedicalRevisionValue = {
  id: string;
  recordId: string;
  action: 'create' | 'update' | 'delete';
  before: unknown;
  after: unknown;
  actorId: string;
  actorRole: string;
  changedAt: Date;
  recordRevision: number | null;
};

export interface MedicalRecordRepository {
  list(ownerId?: string, petId?: string): Promise<MedicalRecordValue[]>;
  findPet(id: string): Promise<{ id: string; ownerId: string; name: string } | null>;
  // Locks the appointment row and reads it; it does not judge the billing state (see ensureAppointmentUnlocked).
  findAppointment(id: string): Promise<{ id: string; petId: string; ownerId: string; branchId: string } | null>;
  // 409 while a billing reservation is HELD or INVOICED. Called after the scope and ownership checks, so an actor
  // outside the appointment's branch gets 404 and never sees its billing state.
  ensureAppointmentUnlocked(id: string): Promise<void>;
  // Unlocked read, so the doctor lookup can run before the record's transaction.
  appointmentDoctor(id: string): Promise<string | null>;
  findDoctor(id: string): Promise<{ id: string; fullName: string }>;
  // The acting user, for a record they sign as themself.
  signer(): { id: string; fullName: string };
  // M2.2: the branches Core limits the actor to for this request, or null for the whole chain. A record itself is
  // chain-wide; this only decides which appointments the actor may link to a record and complete with it.
  branchScope(): Promise<string[] | null>;
  find(id: string): Promise<MedicalRecordValue | null>;
  // Writes record a revision in the same transaction as the change.
  create(data: MedicalWrite, actor: Actor): Promise<MedicalRecordValue>;
  // Compare-and-set on `revision`: a stale expectedRevision throws StaleRevision.
  update(id: string, data: MedicalUpdate, actor: Actor, expectedRevision: number): Promise<MedicalRecordValue>;
  delete(id: string, actor: Actor, expectedRevision: number): Promise<void>;
  history(recordId: string): Promise<MedicalRevisionValue[]>;
  createImage(data: MedicalImageWrite): Promise<MedicalImageValue>;
  // AQ-09 retention: tombstone + deletion log + cleanup claim due after the window, in one transaction.
  deleteImage(id: string, actor: Actor): Promise<void>;
  // Clears the tombstone and cancels the cleanup claim while the window is open.
  restoreImage(id: string, actor: Actor): Promise<void>;
  completeAppointment(id: string, actor: Actor): Promise<void>;
}

export interface MedicalNotificationWriter {
  create(draft: {
    recipientOwnerId: string;
    recipientRole: string;
    type: string;
    title: string;
    message: string;
    actionUrl: string;
    relatedPetId: string;
    relatedAppointmentId: string | null;
    // M2.3: the branch of the linked appointment (absent without one); sent only when it is not main.
    branchId?: string;
  }): Promise<void>;
}

export interface MedicalTransaction {
  records: MedicalRecordRepository;
  notifications: MedicalNotificationWriter;
}

export interface MedicalUnitOfWork {
  run<T>(work: (repos: MedicalTransaction) => Promise<T>): Promise<T>;
}

export interface MedicalDependencies {
  records: MedicalRecordRepository;
  unitOfWork: MedicalUnitOfWork;
  blobs: BlobStore;
}
