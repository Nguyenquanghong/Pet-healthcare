BEGIN;
-- M1 multi-branch, expand step (phase2-plan/multi-clinic-expansion-spec.md §3.2 B).
--
-- appointments.branch_id is a Core branches slug (Clinic owns its database: no foreign key
-- across services; Core answers whether a branch exists through /internal/directory/authorize).
-- Every existing row belongs to 'main' through DEFAULT 'main', which stays for all of M1.
--
--   appointment_slot_usage    PK (branch_id, resource_group, slot_start): a full branch never
--                             blocks another; the capacity of a new row is still the chain-wide
--                             appointment_resource_groups.capacity (unchanged table)
--   appointment_pet_slots     unchanged, chain-wide: one pet is never in two branches at once
--   appointment_doctor_slots  unchanged, chain-wide: one doctor is never in two branches at once
--
-- branch_id never changes (BEFORE UPDATE trigger): moving branch means cancel and book again,
-- so no statement ever moves one booking's usage between two branches.

ALTER TABLE appointments ADD COLUMN branch_id text NOT NULL DEFAULT 'main';
ALTER TABLE appointments ADD CONSTRAINT appointments_branch_id_slug_check CHECK (branch_id ~ '^[a-z0-9-]{2,40}$');
ALTER TABLE appointment_slot_usage ADD COLUMN branch_id text NOT NULL DEFAULT 'main';
ALTER TABLE appointment_slot_usage DROP CONSTRAINT appointment_slot_usage_pkey,
  ADD CONSTRAINT appointment_slot_usage_pkey PRIMARY KEY (branch_id, resource_group, slot_start);

CREATE INDEX appointments_branch_page_idx ON appointments (branch_id, status, appointment_date DESC, appointment_time DESC, id DESC);
-- clinicActivity filtered by branch (statement_timeout 1500 ms).
CREATE INDEX appointments_branch_activity_idx ON appointments (branch_id, appointment_date, type, status);

CREATE FUNCTION appointment_branch_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    RAISE EXCEPTION 'BRANCH_IMMUTABLE' USING DETAIL = 'appointments.branch_id cannot change';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER appointments_branch_immutable BEFORE UPDATE OF branch_id ON appointments
  FOR EACH ROW EXECUTE FUNCTION appointment_branch_immutable();

-- P10 + M1: usage is counted per branch. The usage rows of the union OLD ∪ NEW are locked in one
-- canonical order (branch_id, resource_group, slot_start) before any count changes, so two
-- reschedules that swap slots, or two multi-slot bookings (surgery) that overlap, queue instead
-- of deadlocking (40P01). The occupying set is unchanged: every status but cancelled and no_show.
CREATE OR REPLACE FUNCTION appointment_schedule_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE
  was_active boolean := TG_OP <> 'INSERT' AND OLD.status NOT IN ('cancelled', 'no_show');
  is_active boolean := TG_OP <> 'DELETE' AND NEW.status NOT IN ('cancelled', 'no_show');
  old_grp text;
  new_grp text;
BEGIN
  IF TG_OP = 'UPDATE' AND was_active = is_active AND OLD.starts_at = NEW.starts_at AND OLD.ends_at = NEW.ends_at
     AND OLD.type = NEW.type AND OLD.pet_id = NEW.pet_id AND OLD.doctor_id IS NOT DISTINCT FROM NEW.doctor_id
     AND OLD.schedule_checked = NEW.schedule_checked THEN
    RETURN NULL;
  END IF;
  IF was_active THEN
    SELECT resource_group INTO STRICT old_grp FROM appointment_type_policies WHERE type = OLD.type;
  END IF;
  IF is_active THEN
    SELECT resource_group INTO STRICT new_grp FROM appointment_type_policies WHERE type = NEW.type;
    INSERT INTO appointment_slot_usage (branch_id, resource_group, slot_start, booked, capacity)
    SELECT NEW.branch_id, new_grp, s, 0, g.capacity FROM appointment_slots(NEW.starts_at, NEW.ends_at) s
    JOIN appointment_resource_groups g ON g.resource_group = new_grp
    ORDER BY s
    ON CONFLICT (branch_id, resource_group, slot_start) DO NOTHING;
  END IF;
  PERFORM 1 FROM appointment_slot_usage u
  WHERE (was_active AND u.branch_id = OLD.branch_id AND u.resource_group = old_grp
         AND u.slot_start IN (SELECT appointment_slots(OLD.starts_at, OLD.ends_at)))
     OR (is_active AND u.branch_id = NEW.branch_id AND u.resource_group = new_grp
         AND u.slot_start IN (SELECT appointment_slots(NEW.starts_at, NEW.ends_at)))
  ORDER BY u.branch_id, u.resource_group, u.slot_start
  FOR UPDATE;
  IF was_active THEN
    UPDATE appointment_slot_usage SET booked = booked - 1
    WHERE branch_id = OLD.branch_id AND resource_group = old_grp
      AND slot_start IN (SELECT appointment_slots(OLD.starts_at, OLD.ends_at));
    DELETE FROM appointment_pet_slots WHERE appointment_id = OLD.id;
    DELETE FROM appointment_doctor_slots WHERE appointment_id = OLD.id;
  END IF;
  IF is_active THEN
    BEGIN
      UPDATE appointment_slot_usage SET booked = booked + 1
      WHERE branch_id = NEW.branch_id AND resource_group = new_grp
        AND slot_start IN (SELECT appointment_slots(NEW.starts_at, NEW.ends_at));
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'APPOINTMENT_SLOT_FULL' USING ERRCODE = 'check_violation', CONSTRAINT = 'appointment_slot_usage_capacity_check';
    END;
    IF NEW.schedule_checked THEN
      BEGIN
        INSERT INTO appointment_pet_slots (pet_id, slot_start, appointment_id)
        SELECT NEW.pet_id, s, NEW.id FROM appointment_slots(NEW.starts_at, NEW.ends_at) s;
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'APPOINTMENT_PET_OVERLAP' USING ERRCODE = 'exclusion_violation';
      END;
      IF NEW.doctor_id IS NOT NULL THEN
        BEGIN
          INSERT INTO appointment_doctor_slots (doctor_id, slot_start, appointment_id)
          SELECT NEW.doctor_id, s, NEW.id FROM appointment_slots(NEW.starts_at, NEW.ends_at) s;
        EXCEPTION WHEN unique_violation THEN
          RAISE EXCEPTION 'APPOINTMENT_DOCTOR_BUSY' USING ERRCODE = 'exclusion_violation';
        END;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- Recount every slot table from the appointments (P7 after an import made with
-- appointment_schedule_sync disabled), now per branch. A slot already over capacity keeps its
-- count as its capacity, so history never fails the CHECK.
CREATE OR REPLACE FUNCTION appointment_schedule_rebuild() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  DELETE FROM appointment_slot_usage;
  DELETE FROM appointment_pet_slots;
  DELETE FROM appointment_doctor_slots;
  INSERT INTO appointment_slot_usage (branch_id, resource_group, slot_start, booked, capacity)
  SELECT a.branch_id, p.resource_group, s, count(*)::int, greatest(count(*)::int, g.capacity)
  FROM appointments a
  JOIN appointment_type_policies p ON p.type = a.type
  JOIN appointment_resource_groups g ON g.resource_group = p.resource_group
  CROSS JOIN LATERAL appointment_slots(a.starts_at, a.ends_at) s
  WHERE a.status NOT IN ('cancelled', 'no_show')
  GROUP BY a.branch_id, p.resource_group, s, g.capacity;
  INSERT INTO appointment_pet_slots (pet_id, slot_start, appointment_id)
  SELECT a.pet_id, s, a.id FROM appointments a CROSS JOIN LATERAL appointment_slots(a.starts_at, a.ends_at) s
  WHERE a.schedule_checked AND a.status NOT IN ('cancelled', 'no_show');
  INSERT INTO appointment_doctor_slots (doctor_id, slot_start, appointment_id)
  SELECT a.doctor_id, s, a.id FROM appointments a CROSS JOIN LATERAL appointment_slots(a.starts_at, a.ends_at) s
  WHERE a.schedule_checked AND a.doctor_id IS NOT NULL AND a.status NOT IN ('cancelled', 'no_show');
END;
$$;
COMMIT;
