#!/usr/bin/env node
// Local only. The web container mounts this volume read-only. Nothing confidential goes in a file.
import { createServer } from 'node:http'
import { chmodSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { spawn } from 'node:child_process'

const socket = '/state/control.sock'
const { ENCRYPTION_KEY: key, BACKUP_PASSWORD: password, BACKUP_AT: at, TZ: zone } = process.env
const mac = text => createHmac('sha256', key).update(text).digest('hex')
if (!key || !password) process.exit(1)
writeFileSync('/state/schedule.tmp', JSON.stringify({
  at: at || '02:30', zone: zone || 'UTC', revision: mac('saved:' + password),
}), { mode: 0o644 })
chmodSync('/state/schedule.tmp', 0o644)
renameSync('/state/schedule.tmp', '/state/schedule.json')
rmSync(socket, { force: true })
const server = createServer((req, res) => {
  const proof = Buffer.from(req.headers.authorization ?? '')
  const expected = Buffer.from(mac('control:' + req.url))
  if (req.method !== 'POST' || proof.length !== expected.length || !timingSafeEqual(proof, expected)) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  if (req.url === '/password') return res.end(JSON.stringify({ password }))
  const script = req.url === '/backup' ? 'backup.sh' : req.url === '/read' ? 'read-test.sh' : null
  if (!script) return res.writeHead(404).end()
  const child = spawn(script, [], { stdio: ['ignore', 'inherit', 'inherit'] })
  child.on('error', () => res.writeHead(503).end())
  child.on('close', code => { if (!res.writableEnded) res.end(JSON.stringify({ code })) })
})
server.listen(socket, () => chmodSync(socket, 0o666))
