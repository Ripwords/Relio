#!/usr/bin/env node
// Called under the same lock as backup and restore. Keep only counts, times, sizes and known labels.
import { execFileSync } from 'node:child_process'
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const [kind, started, problem, before, connected] = process.argv.slice(2)
const file = '/state/history.json'
let history = []
try { history = JSON.parse(readFileSync(file, 'utf8')) } catch { /* first run */ }
function json(tool, args) {
  try {
    return JSON.parse(execFileSync(tool, args, { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8388608 }))
  } catch { return null }
}
const at = new Date()
const entry = {
  kind, at: at.toISOString(), seconds: Math.max(0, Math.floor(at.getTime() / 1000) - Number(started)),
  ok: !problem, problem: problem || null, connected: connected || null,
}
if (!problem) {
  const snapshots = json('restic', ['snapshots', '--no-lock', '--host', 'relio', '--json'])
  if (Array.isArray(snapshots) && snapshots.length) {
    const last = snapshots.sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0]
    entry.id = last.id
    entry.bytes = last.summary?.total_bytes_processed ?? null
    if (before) entry.removed = Math.max(0, Number(before) - snapshots.length)
  }
  if (kind === 'offsite' && process.env.RCLONE_CONFIG) {
    const user = json('rclone', ['config', 'userinfo', 'offsite:', '--json'])
    const label = user?.name || user?.displayName || user?.email
    if (typeof label === 'string') entry.account = label.slice(0, 200)
    const space = json('rclone', ['about', 'offsite:', '--json'])
    if (Number.isSafeInteger(space?.free) && space.free >= 0) entry.free = space.free
  }
}
writeFileSync(file + '.tmp', JSON.stringify([entry, ...history.slice(0, 119)]))
chmodSync(file + '.tmp', 0o644)
renameSync(file + '.tmp', file)
