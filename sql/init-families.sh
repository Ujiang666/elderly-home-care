#!/bin/bash
set -eu
[[ "$MYSQL_USER" =~ ^[a-zA-Z0-9_]+$ ]] || exit 1
MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=socket -uroot --database=mysql <<EOSQL
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON \`ehchome%\`.* TO '${MYSQL_USER}'@'%';
EOSQL
