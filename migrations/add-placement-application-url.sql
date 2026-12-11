-- Run once on databases created before application_url was part of schema.sql.
ALTER TABLE placements ADD COLUMN application_url VARCHAR(2048) AFTER location;
