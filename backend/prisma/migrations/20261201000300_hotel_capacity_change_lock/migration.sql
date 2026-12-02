-- A capacity change and a booking that creates a new room-night row no longer race. The booking read the branch's
-- capacity and inserted the night; a concurrent capacity change (hotelCapacityRepository.set) could not see that
-- uncommitted row, so the night kept the old capacity after the admin was told the new one was saved. Each booking now
-- holds a shared advisory lock on (branch, room type) while it creates and counts its nights, and a capacity change
-- takes it exclusively first: it waits for bookings in flight, and later bookings wait for it and read the new
-- capacity. Bookings never wait for each other on this lock. Key: (740002, hashtext(branch || '/' || room type)).
-- The function is otherwise the one of 20261130000100_multi_branch; the trigger itself is unchanged.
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
    PERFORM pg_advisory_xact_lock_shared(740002, hashtext(NEW."branch_id" || '/' || NEW."room_type"::text));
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
