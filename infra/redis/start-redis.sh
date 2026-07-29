#!/bin/sh
set -eu

case "${ZOMBIO_REDIS_ROLE:-}" in
  location)
    redis_password=${ZOMBIO_LOCATION_REDIS_PASSWORD:-}
    ;;
  runtime)
    redis_password=${ZOMBIO_RUNTIME_REDIS_PASSWORD:-}
    ;;
  *)
    echo 'ZOMBIO_REDIS_ROLE must be location or runtime' >&2
    exit 1
    ;;
esac

if [ -z "$redis_password" ]; then
  echo 'The role-specific Redis password is required' >&2
  exit 1
fi

umask 077
acl_file=/tmp/zombio-redis-users.acl
printf 'user default off\nuser zombio on >%s ~* +@all\n' "$redis_password" > "$acl_file"
unset redis_password

exec redis-server /usr/local/etc/redis/redis.conf --aclfile "$acl_file"
