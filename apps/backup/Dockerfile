FROM alpine:3.22
# The client's major version must match the postgres service.
# rclone reaches Google Drive, Dropbox and S3 storage for restic. Node opens the settings the app
# stored, with the same routine the app encrypted them with.
RUN apk add --no-cache postgresql16-client restic rclone nodejs tzdata
COPY control.mjs history.mjs read-test.sh backup.sh restore.sh schedule.sh offsite-lib.sh offsite-test.sh offsite.mjs /usr/local/bin/
CMD ["schedule.sh"]
