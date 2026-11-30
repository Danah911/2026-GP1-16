-- REPLICA · Migration 0006 · DOWN (before go-live only). Restores the 0005 guard (@replica.local).
-- Relabel the five logins back first, or doctor updates will be refused by the guard.
BEGIN;

CREATE OR REPLACE FUNCTION doctors_enforce_workspace() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF is_synthetic_database() THEN
    IF NEW.account_type <> 'synthetic' OR NEW.email NOT LIKE '%@replica.local' THEN
      RAISE EXCEPTION 'Only REPLICA Clinic roster accounts (@replica.local) are allowed in the replica_clinic database.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.account_type <> 'clinical' OR NEW.email LIKE '%@replica.local' OR NEW.email LIKE '%.invalid' THEN
      RAISE EXCEPTION 'REPLICA Clinic roster accounts are not allowed in the clinical database.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

COMMIT;
