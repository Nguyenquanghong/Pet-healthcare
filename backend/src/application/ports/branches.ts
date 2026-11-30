// M1 multi-branch: the branches of the chain (Core owns the table; Clinic asks through
// /internal/directory/authorize and never reads it).
export type BranchValue = {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  openingHours: string | null;
  isActive: boolean;
  directoryRevision: number;
  createdAt: Date;
  updatedAt: Date;
};
export type BranchWrite = {
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  openingHours: string | null;
  isActive: boolean;
};

export interface BranchRepository {
  list(includeInactive: boolean): Promise<BranchValue[]>;
  // Creates the branch and its room capacities in one transaction; 409 when the id or code is taken.
  create(id: string, data: BranchWrite, capacities: Record<string, number>): Promise<BranchValue>;
  // Applies the fields given and moves directoryRevision on; null when there is no such branch; 409 when the code is taken.
  update(id: string, data: Partial<BranchWrite>): Promise<BranchValue | null>;
}
