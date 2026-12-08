-- Retired standalone installer. Never restore its permissive policies.
DO $$ BEGIN
  RAISE EXCEPTION 'Retired installer: follow PARRAINAGE-README.md and versioned release migrations';
END $$;
