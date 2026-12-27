#!/bin/sh
# The copy away from this server, when it was chosen in the app. Read by backup.sh, restore.sh and
# offsite-test.sh with: . offsite-lib.sh
# Held in memory, so the sign-in is never written to a disk.
offsite_dir=/run/offsite
# The app's settings name the place "relio", whatever is behind it.
# shellcheck disable=SC2034
offsite_repository=rclone:relio:

# Writes the settings chosen in the app to the file named. 1: none is chosen. 2: they cannot be read.
offsite_settings() {
  stored=$(psql -qAtX -v ON_ERROR_STOP=1 -c 'select encrypted_settings from backup_destination') || return 2
  [ -n "$stored" ] || return 1
  mkdir -p "$offsite_dir"
  printf %s "$stored" | offsite.mjs decrypt > "$1" || { rm -f "$1"; return 2; }
}

# Why it failed, from what restic and rclone said in the file named. The app shows a line for each.
offsite_problem() {
  if grep -qiE 'storageQuotaExceeded|insufficient_space|insufficient storage|QuotaExceeded|quota exceeded|no space left' "$1"; then echo full
  elif grep -qiE 'invalid_grant|invalid_access_token|expired_access_token|invalid_client|unauthorized|InvalidAccessKeyId|SignatureDoesNotMatch|AccessDenied|expired or revoked|no refresh token' "$1"; then echo signIn
  elif grep -qiE 'NoSuchBucket|bucket does not exist' "$1"; then echo notFound
  elif [ ! -s "$1" ] || grep -qiE 'no such host|dial tcp|i/o timeout|connection refused|connection reset|network is unreachable|timed out|timeout|handshake|server misbehaving' "$1"; then echo unreachable
  else echo other
  fi
}

# The end of what was said, for the log. Sign-ins are not in it: neither tool prints them.
offsite_said() { tail -n 5 "$1" | cut -c 1-300 | sed 's/^/backup: off-site: /' >&2; }
