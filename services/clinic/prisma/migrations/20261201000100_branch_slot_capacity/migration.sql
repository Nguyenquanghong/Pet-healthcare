BEGIN;
-- M2.1 multi-branch: slot capacity per branch (phase2-plan/multi-clinic-expansion-spec.md §7).
--
-- appointment_branch_capacity holds a branch's own places per 30-minute slot for a resource
-- group; a branch without a row keeps the chain default (appointment_resource_groups.capacity,
-- unchanged). A new usage row takes coalesce(branch capacity, chain default); an admin changes a
-- branch's capacity through appointment_capacity_set (SECURITY DEFINER: the runtime role still
-- never writes the slot tables), which also moves the future usage rows of that branch and group
-- and fails the CHECK (409) when one of them already holds more bookings.

CREATE TABLE appointment_branch_capacity (
  branch_id text NOT NULL,
  resource_group text NOT NULL REFERENCES appointment_resource_groups (resource_group),
  capacity integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_branch_capacity_pkey PRIMARY KEY (branch_id, resource_group),
  CONSTRAINT appointment_branch_capacity_branch_check CHECK (branch_id ~ '^[a-z0-9-]{2,40}$'),
  CONSTRAINT appointment_branch_capacity_range_check CHECK (capacity BETWEEN 0 AND 1000)
);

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
    SELECT NEW.branch_id, new_grp, s, 0, coalesce(bc.capacity, g.capacity) FROM appointment_slots(NEW.starts_at, NEW.ends_at) s
    JOIN appointment_resource_groups g ON g.resource_group = new_grp
    LEFT JOIN appointment_branch_capacity bc ON bc.branch_id = NEW.branch_id AND bc.resource_group = new_grp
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
  SELECT a.branch_id, p.resource_group, s, count(*)::int, greatest(count(*)::int, coalesce(bc.capacity, g.capacity))
  FROM appointments a
  JOIN appointment_type_policies p ON p.type = a.type
  JOIN appointment_resource_groups g ON g.resource_group = p.resource_group
  LEFT JOIN appointment_branch_capacity bc ON bc.branch_id = a.branch_id AND bc.resource_group = p.resource_group
  CROSS JOIN LATERAL appointment_slots(a.starts_at, a.ends_at) s
  WHERE a.status NOT IN ('cancelled', 'no_show')
  GROUP BY a.branch_id, p.resource_group, s, g.capacity, bc.capacity;
  INSERT INTO appointment_pet_slots (pet_id, slot_start, appointment_id)
  SELECT a.pet_id, s, a.id FROM appointments a CROSS JOIN LATERAL appointment_slots(a.starts_at, a.ends_at) s
  WHERE a.schedule_checked AND a.status NOT IN ('cancelled', 'no_show');
  INSERT INTO appointment_doctor_slots (doctor_id, slot_start, appointment_id)
  SELECT a.doctor_id, s, a.id FROM appointments a CROSS JOIN LATERAL appointment_slots(a.starts_at, a.ends_at) s
  WHERE a.schedule_checked AND a.doctor_id IS NOT NULL AND a.status NOT IN ('cancelled', 'no_show');
END;
$$;

-- Sets one branch's places per slot for a group: the row, then the usage rows
-- of later slots (from p_from on), locked in the canonical order (branch_id, resource_group, slot_start) first.
CREATE FUNCTION appointment_capacity_set(p_branch text, p_group text, p_capacity integer, p_from timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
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
