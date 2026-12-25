FROM alpine:3.22
# The client's major version must match the postgres service.
RUN apk add --no-cache postgresql16-client restic tzdata
COPY backup.sh restore.sh schedule.sh /usr/local/bin/
CMD ["schedule.sh"]
