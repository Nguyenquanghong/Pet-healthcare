-- M1 multi-branch, expand step (phase2-plan/multi-clinic-expansion-spec.md §3.1 A).
-- Every existing row belongs to the seeded branch 'main' through DEFAULT 'main'; a client
-- that never names a branch keeps the behaviour it had. The default stays for all of M1.
--
--   branches                 the chain's branches; id is a stable slug, never an integer
--   hotel_room_capacity      PK (branch_id, room_type): rooms per type per branch
--   hotel_room_nights        PK (branch_id, room_type, night): a full branch never blocks another
--   hotel_bookings, invoices branch_id, immutable after creation (BEFORE UPDATE triggers)
--   appointments (legacy)    branch_id only, so the P7 import fills Clinic's NOT NULL column
--
-- Kept chain-wide on purpose: hotel_bookings_pet_active_stay_excl (one active stay per pet,
-- whatever the branch).

CREATE TABLE "branches" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "address" TEXT,
  "phone" TEXT,
  "opening_hours" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "directory_revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "branches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "branches_id_slug_check" CHECK ("id" ~ '^[a-z0-9-]{2,40}$'),
  -- 'main' is where every client without a branch lands: it can never be switched off.
  CONSTRAINT "branches_main_active_check" CHECK ("id" <> 'main' OR "is_active")
);
CREATE UNIQUE INDEX "branches_code_key" ON "branches"("code");
-- Seeded before any foreign key points at it. The name is the clinic name appointments
-- already carry ('Nippon Pet Care'), so naming 'main' explicitly changes nothing.
INSERT INTO "branches" ("id", "code", "name") VALUES ('main', 'MAIN', 'Nippon Pet Care') ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "appointments" ADD COLUMN "branch_id" TEXT NOT NULL DEFAULT 'main';
ALTER TABLE "hotel_bookings" ADD COLUMN "branch_id" TEXT NOT NULL DEFAULT 'main';
ALTER TABLE "invoices" ADD COLUMN "branch_id" TEXT NOT NULL DEFAULT 'main';
ALTER TABLE "hotel_room_capacity" ADD COLUMN "branch_id" TEXT NOT NULL DEFAULT 'main';
ALTER TABLE "hotel_room_nights" ADD COLUMN "branch_id" TEXT NOT NULL DEFAULT 'main';

ALTER TABLE "hotel_room_capacity" DROP CONSTRAINT "hotel_room_capacity_pkey",
  ADD CONSTRAINT "hotel_room_capacity_pkey" PRIMARY KEY ("branch_id", "room_type");
ALTER TABLE "hotel_room_nights" DROP CONSTRAINT "hotel_room_nights_pkey",
  ADD CONSTRAINT "hotel_room_nights_pkey" PRIMARY KEY ("branch_id", "room_type", "night");

ALTER TABLE "hotel_bookings" ADD CONSTRAINT "hotel_bookings_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "hotel_room_capacity" ADD CONSTRAINT "hotel_room_capacity_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "hotel_room_nights" ADD CONSTRAINT "hotel_room_nights_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE INDEX "hotel_bookings_branch_idx" ON "hotel_bookings"("branch_id", "status", "check_in");
CREATE INDEX "invoices_branch_idx" ON "invoices"("branch_id", "issued_at", "id");

-- A booking or an invoice never changes branch: moving means cancel and book again. This
-- removes the cross-branch move (two branches' night rows locked in one statement) and
-- keeps an invoice on the branch of the source it was issued from.
CREATE FUNCTION branch_id_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."branch_id" IS DISTINCT FROM OLD."branch_id" THEN
    RAISE EXCEPTION 'BRANCH_IMMUTABLE' USING DETAIL = TG_TABLE_NAME || '.branch_id cannot change';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER hotel_bookings_branch_immutable BEFORE UPDATE OF "branch_id" ON "hotel_bookings"
  FOR EACH ROW EXECUTE FUNCTION branch_id_immutable();
CREATE TRIGGER invoices_branch_immutable BEFORE UPDATE OF "branch_id" ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION branch_id_immutable();

-- AQ-10 + M1: the night rows of the union OLD ∪ NEW are locked in one canonical order
-- (branch_id, room_type, night) before any count changes, so two writers that touch the
-- same nights (an extended stay against a shortened one, a room-type swap) queue instead
-- of deadlocking (40P01). The occupying set is unchanged: pending, confirmed, in_stay.
-- A branch with no capacity row for the room type refuses the stay (no silent overbooking).
CREATE OR REPLACE FUNCTION hotel_room_nights_sync() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  was_active boolean := TG_OP <> 'INSERT' AND OLD."status" IN ('pending', 'confirmed', 'in_stay');
  is_active boolean := TG_OP <> 'DELETE' AND NEW."status" IN ('pending', 'confirmed', 'in_stay');
  counted integer;
BEGIN
  IF TG_OP = 'UPDATE' AND was_active = is_active AND OLD."branch_id" = NEW."branch_id" AND OLD."room_type" = NEW."room_type"
     AND OLD."check_in" = NEW."check_in" AND OLD."check_out" = NEW."check_out" THEN
    RETURN NULL;
  END IF;
  IF is_active THEN
    INSERT INTO "hotel_room_nights" ("branch_id", "room_type", "night", "booked", "capacity")
    SELECT NEW."branch_id", NEW."room_type", d::date, 0, c."capacity"
    FROM generate_series(NEW."check_in", NEW."check_out" - 1, interval '1 day') d
    JOIN "hotel_room_capacity" c ON c."branch_id" = NEW."branch_id" AND c."room_type" = NEW."room_type"
    ORDER BY d
    ON CONFLICT ("branch_id", "room_type", "night") DO NOTHING;
  END IF;
  PERFORM 1 FROM "hotel_room_nights" n
  WHERE (was_active AND n."branch_id" = OLD."branch_id" AND n."room_type" = OLD."room_type"
         AND n."night" >= OLD."check_in" AND n."night" < OLD."check_out")
     OR (is_active AND n."branch_id" = NEW."branch_id" AND n."room_type" = NEW."room_type"
         AND n."night" >= NEW."check_in" AND n."night" < NEW."check_out")
  ORDER BY n."branch_id", n."room_type", n."night"
  FOR UPDATE;
  IF was_active THEN
    UPDATE "hotel_room_nights" SET "booked" = "booked" - 1
    WHERE "branch_id" = OLD."branch_id" AND "room_type" = OLD."room_type" AND "night" >= OLD."check_in" AND "night" < OLD."check_out";
  END IF;
  IF is_active THEN
    UPDATE "hotel_room_nights" SET "booked" = "booked" + 1
    WHERE "branch_id" = NEW."branch_id" AND "room_type" = NEW."room_type" AND "night" >= NEW."check_in" AND "night" < NEW."check_out";
    GET DIAGNOSTICS counted = ROW_COUNT;
    IF counted <> NEW."check_out" - NEW."check_in" THEN
      -- The constraint name is in the message so hotelStayConflict.ts answers 409 (room unavailable).
      RAISE EXCEPTION 'hotel_room_nights_capacity_check: HOTEL_CAPACITY_MISSING' USING ERRCODE = 'check_violation', CONSTRAINT = 'hotel_room_nights_capacity_check';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER hotel_room_nights_sync ON "hotel_bookings";
CREATE TRIGGER hotel_room_nights_sync AFTER INSERT OR DELETE OR UPDATE OF "status", "room_type", "check_in", "check_out", "branch_id"
ON "hotel_bookings" FOR EACH ROW EXECUTE FUNCTION hotel_room_nights_sync();
