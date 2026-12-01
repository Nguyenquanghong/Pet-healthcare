-- appointment_schedule_sync looked its slot rows up with `slot_start IN (SELECT appointment_slots(...))`.
-- appointment_slots is generate_series underneath, which the planner estimates at 1000 rows, so each statement read
-- the whole appointment_slot_usage table (hash semi-join) instead of the primary key: every booking cost a scan that
-- grows with the table. The lock added for multi-branch (PERFORM ... OR ... FOR UPDATE) added a second whole-table
-- read per booking. Measured on the load VM: Clinic Postgres CPU 0.53 -> 0.90 core at 800 users.
-- Same behaviour, index lookups: the slots are computed once into arrays, the rows are locked through a join on the
-- primary key in the same (branch_id, resource_group, slot_start) order as before, and the counters are changed with
-- slot_start = ANY(array). appointment_schedule_rebuild is unchanged.
--
-- Also: a capacity change and a booking that creates a new slot row no longer race. The booking read the branch's
-- capacity and inserted the row; a concurrent appointment_capacity_set could not see that uncommitted row, so the row
-- kept the old capacity after the admin was told the new one was saved. Now each booking holds a shared advisory
-- lock on (branch, resource group) while it creates and counts its rows, and a capacity change takes it exclusively:
-- it waits for bookings in flight (their rows are then visible to its UPDATE), and later bookings wait for it and read
-- the new capacity. Bookings never wait for each other on this lock. Key: (740001, hashtext(branch || '/' || group)).
BEGIN;

CREATE OR REPLACE FUNCTION appointment_schedule_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
  was_active boolean := TG_OP <> 'INSERT' AND OLD.status NOT IN ('cancelled', 'no_show');
  is_active boolean := TG_OP <> 'DELETE' AND NEW.status NOT IN ('cancelled', 'no_show');
  old_grp text;
  new_grp text;
  old_slots timestamptz[] := '{}';
  new_slots timestamptz[] := '{}';
BEGIN
  IF TG_OP = 'UPDATE' AND was_active = is_active AND OLD.starts_at = NEW.starts_at AND OLD.ends_at = NEW.ends_at
     AND OLD.type = NEW.type AND OLD.pet_id = NEW.pet_id AND OLD.doctor_id IS NOT DISTINCT FROM NEW.doctor_id
     AND OLD.schedule_checked = NEW.schedule_checked THEN
    RETURN NULL;
  END IF;
  IF was_active THEN
    SELECT resource_group INTO STRICT old_grp FROM appointment_type_policies WHERE type = OLD.type;
    old_slots := ARRAY(SELECT appointment_slots(OLD.starts_at, OLD.ends_at));
  END IF;
  IF is_active THEN
    SELECT resource_group INTO STRICT new_grp FROM appointment_type_policies WHERE type = NEW.type;
    new_slots := ARRAY(SELECT appointment_slots(NEW.starts_at, NEW.ends_at));
    PERFORM pg_advisory_xact_lock_shared(740001, hashtext(NEW.branch_id || '/' || new_grp));
    INSERT INTO appointment_slot_usage (branch_id, resource_group, slot_start, booked, capacity)
    SELECT NEW.branch_id, new_grp, s, 0, coalesce(bc.capacity, g.capacity) FROM unnest(new_slots) s
    JOIN appointment_resource_groups g ON g.resource_group = new_grp
    LEFT JOIN appointment_branch_capacity bc ON bc.branch_id = NEW.branch_id AND bc.resource_group = new_grp
    ORDER BY s
    ON CONFLICT (branch_id, resource_group, slot_start) DO NOTHING;
  END IF;
  -- One ordered lock over the old and the new rows, so two bookings never take the same rows in opposite orders.
  PERFORM 1 FROM appointment_slot_usage u
  JOIN (SELECT OLD.branch_id AS branch_id, old_grp AS resource_group, s AS slot_start FROM unnest(old_slots) s
        UNION
        SELECT NEW.branch_id, new_grp, s FROM unnest(new_slots) s) k
    ON u.branch_id = k.branch_id AND u.resource_group = k.resource_group AND u.slot_start = k.slot_start
  ORDER BY u.branch_id, u.resource_group, u.slot_start
  FOR UPDATE OF u;
  IF was_active THEN
    UPDATE appointment_slot_usage SET booked = booked - 1
    WHERE branch_id = OLD.branch_id AND resource_group = old_grp AND slot_start = ANY(old_slots);
    DELETE FROM appointment_pet_slots WHERE appointment_id = OLD.id;
    DELETE FROM appointment_doctor_slots WHERE appointment_id = OLD.id;
  END IF;
  IF is_active THEN
    BEGIN
      UPDATE appointment_slot_usage SET booked = booked + 1
      WHERE branch_id = NEW.branch_id AND resource_group = new_grp AND slot_start = ANY(new_slots);
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'APPOINTMENT_SLOT_FULL' USING ERRCODE = 'check_violation', CONSTRAINT = 'appointment_slot_usage_capacity_check';
    END;
    IF NEW.schedule_checked THEN
      BEGIN
        INSERT INTO appointment_pet_slots (pet_id, slot_start, appointment_id)
        SELECT NEW.pet_id, s, NEW.id FROM unnest(new_slots) s;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'APPOINTMENT_PET_OVERLAP' USING ERRCODE = 'exclusion_violation';
      END;
      IF NEW.doctor_id IS NOT NULL THEN
        BEGIN
          INSERT INTO appointment_doctor_slots (doctor_id, slot_start, appointment_id)
          SELECT NEW.doctor_id, s, NEW.id FROM unnest(new_slots) s;
        EXCEPTION WHEN unique_violation THEN
          RAISE EXCEPTION 'APPOINTMENT_DOCTOR_BUSY' USING ERRCODE = 'exclusion_violation';
        END;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION appointment_capacity_set(p_branch text, p_group text, p_capacity integer, p_from timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(740001, hashtext(p_branch || '/' || p_group));
  INSERT INTO appointment_branch_capacity (branch_id, resource_group, capacity) VALUES (p_branch, p_group, p_capacity)
  ON CONFLICT (branch_id, resource_group) DO UPDATE SET capacity = EXCLUDED.capacity, updated_at = now();
  PERFORM 1 FROM appointment_slot_usage
  WHERE branch_id = p_branch AND resource_group = p_group AND slot_start >= p_from
  ORDER BY branch_id, resource_group, slot_start
  FOR UPDATE;
  UPDATE appointment_slot_usage SET capacity = p_capacity
  WHERE branch_id = p_branch AND resource_group = p_group AND slot_start >= p_from;
  RETURN p_capacity;
END;
$$;

COMMIT;
