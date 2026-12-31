# Backups (M12.2). Build from the repository root:
#   docker build -f infra/docker/backup.Dockerfile -t lernova-backup .
# The same PostgreSQL version as the server: pg_dump refuses a newer one.
FROM postgres:18-alpine
RUN apk add --no-cache restic jq tzdata
COPY --chmod=755 infra/backup/backup.sh /usr/local/bin/backup.sh
ENTRYPOINT ["backup.sh"]
CMD ["loop"]
