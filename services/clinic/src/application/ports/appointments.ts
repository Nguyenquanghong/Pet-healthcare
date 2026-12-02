import type { BranchSnapshot } from './directory.js';
import type { Actor } from '../../domain/auth.js';
import type { SlotPolicy } from '../../domain/scheduling.js';

export const appointmentTypes = [
  'general_checkup',
  'vaccination',
  'dental',
  'dermatology',
  'surgery',
  'hotel_consultation',
  'spa_bath',
  'spa_grooming',
  'spa_combo',
  'other',
] as const;
export const appointmentStatuses = [
  'pending',
  'confirmed',
  'checked_in',
  'in_progress',
  'completed',
  'cancelled',
  'no_show',
] as const;
export type AppointmentType = (typeof appointmentTypes)[number];
export type AppointmentStatus = (typeof appointmentStatuses)[number];

export type SlotCapacity = { resourceGroup: string; capacity: number; defaultCapacity: number; custom: boolean };
export type PetForAppointment = { id: string; ownerId: string; name: string };
export type AppointmentRecord = {
  id: string;
  petId: string;
  ownerId: string;
  doctorId: string | null;
  type: AppointmentType;
  serviceName: string;
  clinicName: string;
  appointmentDate: Date;
  appointmentTime: string;
  status: AppointmentStatus;
  statusRevision: number;
  ownerNote: string | null;
  internalNote: string | null;
  createdBy: string;
  branchId: string;
  createdAt: Date;
  updatedAt: Date;
};

export type NotificationDraft = {
  recipientOwnerId?: string;
  recipientRole: string;
  type: string;
  title: string;
  message: string;
  actionUrl: string;
  relatedPetId: string;
  relatedAppointmentId: string;
  // M2.3: the branch of the appointment; the outbox sends it only when it is not main.
  branchId?: string;
};

export interface AppointmentRepository {
  list(ownerId?: string): Promise<AppointmentRecord[]>;
  findPet(id: string): Promise<PetForAppointment | null>;
  find(id: string): Promise<AppointmentRecord | null>;
  findWithPet(id: string): Promise<{ appointment: AppointmentRecord; pet: PetForAppointment } | null>;
  // P10: the scheduling policy of a type, and what the database has counted in a time window.
  // M2.1: with a branch, `capacity` is that branch's places per slot (its own row, else the chain default).
  slotPolicy(type: AppointmentType, branchId?: string): Promise<SlotPolicy>;
  slotUsage(
    resourceGroup: string,
    from: Date,
    to: Date,
    branchId: string,
  ): Promise<{ slotStart: Date; booked: number; capacity: number }[]>;
  // M1: Core's answer for the branch the request named (scope.ts asked); undefined when it named none.
  branch(): BranchSnapshot | null | undefined;
  doctorSlots(doctorId: string, from: Date, to: Date): Promise<Date[]>;
  // M2.1: places per slot of each resource group at a branch (its own, else the chain default).
  capacities(branchId: string): Promise<SlotCapacity[]>;
  // Sets a branch's places per slot for a group from `from` on (409 below what a later slot holds).
  setCapacity(branchId: string, resourceGroup: string, capacity: number, from: Date): Promise<void>;
  create(data: {
    petId: string;
    ownerId: string;
    doctorId: string | null;
    type: AppointmentType;
    serviceName: string;
    clinicName: string;
    appointmentDate: Date;
    appointmentTime: string;
    ownerNote: string | null;
    createdBy: string;
    branchId: string;
  }): Promise<AppointmentRecord>;
}

export interface NotificationWriter {
  create(draft: NotificationDraft): Promise<void>;
}

export interface AppointmentTransaction {
  appointments: AppointmentRepository;
  notifications: NotificationWriter;
}

export interface AppointmentUnitOfWork {
  run<T>(work: (repos: AppointmentTransaction) => Promise<T>): Promise<T>;
}

export interface AppointmentDependencies {
  appointments: AppointmentRepository;
  notifications: NotificationWriter;
  unitOfWork: AppointmentUnitOfWork;
}

export type AppointmentActor = Actor;
