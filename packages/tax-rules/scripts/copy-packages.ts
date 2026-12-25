import { cpSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

/** Copies the rules and the engine that uses them, sharing installed packages, so a change can be tried without touching the originals. */
export function copyPackages(from: string, to: string): void {
  for (const [name, parts] of [['tax-rules', ['data', 'src', 'test', 'scripts', 'package.json', 'tsconfig.json']], ['tax-engine', ['src', 'test', 'package.json', 'tsconfig.json']]] as const) {
    mkdirSync(join(to, name), { recursive: true })
    for (const part of parts) cpSync(join(from, name, part), join(to, name, part), { recursive: true })
  }
  symlinkSync(realpathSync(join(from, 'tax-rules/node_modules')), join(to, 'tax-rules/node_modules'))
  mkdirSync(join(to, 'tax-engine/node_modules/@relio'), { recursive: true })
  symlinkSync(realpathSync(join(from, 'tax-engine/node_modules/vitest')), join(to, 'tax-engine/node_modules/vitest'))
  symlinkSync(join(to, 'tax-rules'), join(to, 'tax-engine/node_modules/@relio/tax-rules'))
}
