FROM redis:8.2.1-alpine

COPY infra/redis/redis.conf /usr/local/etc/redis/redis.conf
COPY infra/redis/start-redis.sh /usr/local/bin/start-zombio-redis

USER redis
ENTRYPOINT ["sh", "/usr/local/bin/start-zombio-redis"]
