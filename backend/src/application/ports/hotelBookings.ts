export type HotelBookingValue = {
  id: string;
  branchId: string;
  petId: string;
  ownerId: string;
  checkIn: Date;
  checkOut: Date;
  nights: number;
  roomType: 'standard' | 'deluxe' | 'vip';
  serviceKeys: string[];
  totalAmount: number | { toString(): string };
  status: 'pending' | 'confirmed' | 'in_stay' | 'checked_out' | 'cancelled' | 'rejected';
  ownerNote: string | null;
  internalNote: string | null;
  createdAt: Date;
  updatedAt: Date;
  dailyCareNotes?: Array<{ id: string }>;
  statusRevision: number;
};

export type CareNoteValue = {
  id: string;
  bookingId: string;
  noteDate: Date;
  eatingStatus: string;
  mood: string;
  note: string;
  visibleToOwner: boolean;
  createdByStaffId: string | null;
  createdAt: Date;
};

export type HotelBookingWrite = {
  branchId: string;
  petId: string;
  ownerId: string;
  checkIn: Date;
  checkOut: Date;
  nights: number;
  roomType: string;
  serviceKeys: string[];
  totalAmount: number;
  ownerNote: string | null;
};

export type CareNoteWrite = {
  bookingId: string;
  noteDate: Date;
  eatingStatus: string;
  mood: string;
  note: string;
  visibleToOwner: boolean;
  createdByStaffId: string;
};

export interface HotelBookingRepository {
  list(ownerId?: string): Promise<HotelBookingValue[]>;
  find(id: string): Promise<HotelBookingValue | null>;
  findPet(id: string): Promise<{ id: string; ownerId: string; name: string } | null>;
  // M1: the branch a stay is booked at (never asked for main, which always exists and is active).
  findBranch(id: string): Promise<{ id: string; name: string; isActive: boolean } | null>;
  findWithPet(id: string): Promise<{ booking: HotelBookingValue; petName: string } | null>;
  lockActor(id: string): Promise<void>;
  lockPet(id: string): Promise<void>;
  findRequest(actorId: string, key: string): Promise<{ fingerprint: string; bookingId: string } | null>;
  saveRequest(actorId: string, key: string, fingerprint: string, bookingId: string): Promise<void>;
  hasOverlappingStay(petId: string, checkIn: Date, checkOut: Date): Promise<boolean>;
  create(data: HotelBookingWrite): Promise<HotelBookingValue>;
  createCareNote(data: CareNoteWrite): Promise<CareNoteValue>;
}

export interface HotelNotificationWriter {
  create(draft: {
    recipientOwnerId?: string;
    recipientRole: string;
    type: string;
    title: string;
    message: string;
    actionUrl: string;
    relatedPetId: string;
    relatedBookingId: string;
    // M2.3: the branch of the stay; the outbox sends it only when it is not main.
    branchId?: string;
  }): Promise<void>;
}

export interface HotelTransaction {
  bookings: HotelBookingRepository;
  notifications: HotelNotificationWriter;
}

export interface HotelUnitOfWork {
  run<T>(work: (repos: HotelTransaction) => Promise<T>): Promise<T>;
}

export interface HotelDependencies {
  bookings: HotelBookingRepository;
  unitOfWork: HotelUnitOfWork;
}
