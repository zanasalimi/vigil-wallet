#!/bin/sh
# Runs once, when the Postgres data directory is first initialised. The image's entrypoint
# may source this file instead of executing it, so it changes no shell options.

if [ -z "${VIGIL_API_DB_PASSWORD:-}" ]; then
    echo "VIGIL_API_DB_PASSWORD must be set" >&2
    exit 1
fi

# The password goes in as a psql variable so it is quoted as a literal, not spliced into SQL.
psql -v ON_ERROR_STOP=1 -v api_password="$VIGIL_API_DB_PASSWORD" \
    --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE vigil_api LOGIN PASSWORD :'api_password';

-- Statements and their parameters can carry request data, so the server never echoes them.
ALTER SYSTEM SET log_statement = 'none';
ALTER SYSTEM SET log_min_duration_statement = -1;
ALTER SYSTEM SET log_min_error_statement = 'panic';
ALTER SYSTEM SET log_parameter_max_length_on_error = 0;
ALTER SYSTEM SET log_connections = 'off';
ALTER SYSTEM SET log_disconnections = 'off';
ALTER SYSTEM SET log_hostname = 'off';
-- Error messages quote offending values ('invalid input syntax for type integer: "..."',
-- duplicate keys), so errors and warnings are not logged. Startup, shutdown and fatal
-- messages still are.
ALTER SYSTEM SET log_min_messages = 'log';
SQL
