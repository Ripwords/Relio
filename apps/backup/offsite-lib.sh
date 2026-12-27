#!/bin/sh
# The copy away from this server, when it was chosen in the app. Read by backup.sh, restore.sh and
# offsite-test.sh with: . offsite-lib.sh
# Held in memory, so the sign-in is never written to a disk.
offsite_dir=/run/offsite
# The app's settings name the place "relio", whatever is behind it.
# shellcheck disable=SC2034
offsite_repository=rclone:relio:
# What Relio prunes from Google Drive is deleted for good. rclone would move it to the trash, where
# it counts against the storage for 30 more days. Set here as well as in the settings, for a place
# connected before the settings said so. Only rclone's Google Drive remote reads it.
export RCLONE_DRIVE_USE_TRASH=false

# Writes the settings chosen in the app to the file named. 1: none is chosen. 2: they cannot be read.
offsite_settings() {
  stored=$(psql -qAtX -v ON_ERROR_STOP=1 -c 'select (extract(epoch from connected_at)*1000)::bigint, encrypted_settings from backup_destination') || return 2
  [ -n "$stored" ] || return 1
  offsite_connected=${stored%%|*}
  stored=${stored#*|}
  mkdir -p "$offsite_dir"
  printf %s "$stored" | offsite.mjs decrypt > "$1" || { rm -f "$1"; return 2; }
}

# Why it failed, from what restic and rclone said in the file named. The app shows a line for each.
offsite_problem() {
  # Not a sign-in problem although Google answers 403: signing in again changes nothing.
  if grep -qiE 'accessNotConfigured|SERVICE_DISABLED|API has not been used in project|before or it is disabled' "$1"; then echo apiOff
  elif grep -qiE 'wrong password|no key found' "$1"; then echo password
  elif grep -qiE 'storageQuotaExceeded|insufficient_space|insufficient storage|QuotaExceeded|quota exceeded|no space left' "$1"; then echo full
  elif grep -qiE 'invalid_grant|invalid_access_token|expired_access_token|invalid_client|unauthorized|InvalidAccessKeyId|SignatureDoesNotMatch|AccessDenied|expired or revoked|no refresh token' "$1"; then echo signIn
  elif grep -qiE 'NoSuchBucket|bucket does not exist' "$1"; then echo notFound
  elif [ ! -s "$1" ] || grep -qiE 'no such host|dial tcp|i/o timeout|connection refused|connection reset|network is unreachable|timed out|timeout|handshake|server misbehaving' "$1"; then echo unreachable
  else echo other
  fi
}

# One short line of what was said in the file named, with no address, number or sign-in in it.
# Empty when nothing was said, or when it cannot be worked out.
offsite_reason() { offsite.mjs reason < "$1" 2> /dev/null || true; }

# One line for the log: the problem named, then that short line, which stays in $reason for the
# app to show. Usage: offsite_said PROBLEM FILE
offsite_said() {
  reason=$(offsite_reason "$2")
  echo "backup: off-site: $1${reason:+: $reason}" >&2
}
