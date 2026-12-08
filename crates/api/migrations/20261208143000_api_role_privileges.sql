-- The API connects as vigil_api, which reads and writes rows but never changes the schema.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO vigil_api;

-- Tables and sequences created by later migrations get the API's grants automatically.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO vigil_api;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO vigil_api;

-- The API refuses to start unless the applied schema matches the one it was built with.
GRANT SELECT ON _sqlx_migrations TO vigil_api;
