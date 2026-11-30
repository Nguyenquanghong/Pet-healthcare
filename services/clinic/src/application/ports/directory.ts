import type { Actor } from '../../domain/auth.js';

export type PetSnapshot = {
  id: string;
  ownerId: string;
  name: string;
  directoryVersion: number;
  [key: string]: unknown;
};
export type OwnerSnapshot = { id: string; fullName: string; directoryVersion: number; [key: string]: unknown };
export type DoctorSnapshot = { id: string; fullName: string };
// M1: Core's answer for a branch named in the request: the branch, or null when there is none. Absent when the
// request named no branch. Core never refuses for a branch; Clinic answers 404 (null) or 409 (inactive) itself.
export type BranchSnapshot = { id: string; name: string; isActive: boolean };
export type DirectorySnapshot = {
  // M2.2: branchIds only for a staff member or doctor limited to these branches (absent = the whole chain).
  actor: Actor & { fullName: string; branchIds?: string[] };
  pets: PetSnapshot[];
  owners: OwnerSnapshot[];
  doctor?: DoctorSnapshot;
  branch?: BranchSnapshot | null;
};

// Per-request directory view authorized by Core for the verified actor.
// Adapter: RequestDirectory (directory.ts); the port lives here so application
// code never depends on the HTTP adapter.
export interface DirectoryLookup {
  pet(id: string): Promise<PetSnapshot>;
  lookup(petIds: string[], ownerIds: string[]): Promise<DirectorySnapshot>;
  // A user Core currently holds in the doctor role (422 otherwise).
  doctor(id: string): Promise<DoctorSnapshot>;
  // The acting user as Core verified them for this request.
  signer(): DoctorSnapshot;
  // M2.2: the branches Core limits the actor to, or null for the whole chain (asks Core when not yet asked).
  branchScope(): Promise<string[] | null>;
}
