/**
 * The database gate (07 §53.11): one handle for the life of the app, and the
 * holds that keep the database open while work is under way. Nothing uses
 * either yet; P9.32 hands the handle to `setDb` and the gate to `dispatch`.
 *
 *  - While a connection is attached, the handle passes everything to it:
 *    a method read from the handle is the connection's own, called on the
 *    connection (so a test's `vi.spyOn(handle, 'prepare')` spies on it), and
 *    a method that answers with the connection answers with the handle.
 *  - While none is, the handle opens nothing by itself. Its plain values
 *    answer for a closed database (`open` and `inTransaction` false; `name`,
 *    `readonly` and `memory` as the last connection had them; `then`, symbols
 *    and anything else undefined), so `await`, a log line or a probe never
 *    opens the file. Calling a method is a touch: it asks the registered
 *    opener to attach a connection, once, and goes on with that connection;
 *    with no opener, or none attached, it throws DatabaseClosedError.
 *    `close()` on a closed handle does nothing, as on a closed connection.
 *    `close()` through the handle while attached closes the connection as
 *    today and leaves it attached (quitting): later calls fail as on a
 *    closed connection, and the opener is not asked.
 *  - A hold names work that reads or writes across an `await` (a call, a job
 *    run, an HMRC look). Closing waits until no hold is in force; the idle
 *    listeners hear when the last one is released. A hold that is never
 *    released keeps the database open, which is today's behaviour.
 */
import Database from 'better-sqlite3-multiple-ciphers'
import { PRACTICE_DATA_CLOSED } from '@shared/domain/auth'
import { PlainError } from '../app/plain-error'
import type { Db } from './connection'

export class DatabaseClosedError extends PlainError {
  /** What was asked of the closed database: a method's name, or a property being set. */
  readonly member: string

  constructor(member: string) {
    super(PRACTICE_DATA_CLOSED)
    this.name = 'DatabaseClosedError'
    this.member = member
  }
}

/** The connection's methods (`prepare`, `exec`, `pragma`, `transaction`, `function`, …), read from the driver itself. */
const METHODS: ReadonlySet<string> = new Set(
  Object.getOwnPropertyNames(Database.prototype).filter(
    (key) => key !== 'constructor' && typeof Object.getOwnPropertyDescriptor(Database.prototype, key)?.value === 'function'
  )
)

/** The connection's plain values, which a closed handle answers itself. */
const PLAIN: ReadonlySet<string> = new Set(['open', 'inTransaction', 'name', 'readonly', 'memory'])

/**
 * Called when something touches the closed handle, with the method's name.
 * It should attach a connection (`gate.attach`); whatever it throws reaches the caller.
 */
export type DatabaseOpener = (member: string) => void

export interface DatabaseGate {
  /** The one object the app holds for the database, open or closed. */
  readonly handle: Db
  /** True while a connection is attached and open. */
  readonly isOpen: boolean
  /** Attaches an open connection: the handle passes everything to it from now on. */
  attach(db: Db): void
  /** Takes the attached connection away, without closing it, and returns it (null when there was none). */
  detach(): Db | null
  /** What a closed touch calls; null (the start) means a closed touch throws DatabaseClosedError. */
  setOpener(opener: DatabaseOpener | null): void
}

type Method = (...args: unknown[]) => unknown

export function createDatabaseGate(): DatabaseGate {
  let real: Db | null = null
  let opener: DatabaseOpener | null = null
  let opening = false
  let last = { name: '', readonly: false, memory: false }
  // The forwarding function made for each member of the attached connection, so
  // `handle.prepare === handle.prepare` holds as it does on the connection.
  let forwarded = new Map<PropertyKey, { value: Method; call: Method }>()

  /** The attached connection; when there is none, the opener's, or DatabaseClosedError. */
  const live = (member: string): Db => {
    if (real) return real
    if (opener && !opening) {
      opening = true
      try {
        opener(member)
      } finally {
        opening = false
      }
      if (real) return real
    }
    throw new DatabaseClosedError(member)
  }

  // The method read from `db`, called on `db`. If `db` has been detached by the time
  // it is called, the call goes where a fresh one would: to the connection attached
  // now, or to the opener (a close of the old connection just closes it).
  const forward = (prop: PropertyKey, value: Method, db: Db): Method => {
    return function forwardedCall(...args: unknown[]): unknown {
      if (db !== real && prop === 'close') {
        value.apply(db, args)
        return handle
      }
      const target = db === real ? db : live(String(prop))
      const method = target === db ? value : (Reflect.get(target, prop, target) as Method)
      const out = method.apply(target, args)
      return out === target ? handle : out
    }
  }

  // What a method read from the closed handle does when it is called.
  const closedMethods = new Map<string, Method>()
  const closedMethod = (member: string): Method => {
    let call = closedMethods.get(member)
    if (!call) {
      call = function closedCall(...args: unknown[]): unknown {
        if (member === 'close' && !real) return handle
        const target = live(member)
        const out = (Reflect.get(target, member, target) as Method).apply(target, args)
        return out === target ? handle : out
      }
      closedMethods.set(member, call)
    }
    return call
  }

  const handle = new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      // The driver's class, never wrapped: `handle.constructor === Database`, open or closed.
      if (prop === 'constructor') return real ? Reflect.get(real, prop, real) : Database
      if (real) {
        const value: unknown = Reflect.get(real, prop, real)
        if (typeof value !== 'function') return value
        const known = forwarded.get(prop)
        if (known?.value === value) return known.call
        const call = forward(prop, value as Method, real)
        forwarded.set(prop, { value: value as Method, call })
        return call
      }
      if (typeof prop !== 'string') return undefined
      if (METHODS.has(prop)) return closedMethod(prop)
      if (prop === 'open' || prop === 'inTransaction') return false
      if (prop === 'name') return last.name
      if (prop === 'readonly') return last.readonly
      if (prop === 'memory') return last.memory
      return undefined
    },
    set(_target, prop, value) {
      if (!real) throw new DatabaseClosedError(String(prop))
      return Reflect.set(real, prop, value, real)
    },
    has(_target, prop) {
      if (real) return Reflect.has(real, prop)
      return typeof prop === 'string' && (METHODS.has(prop) || PLAIN.has(prop) || prop === 'constructor')
    },
    // A test's spy (vi.spyOn) reads, defines and deletes properties: they are the connection's, not the handle's.
    getPrototypeOf() {
      return real ? Reflect.getPrototypeOf(real) : Database.prototype
    },
    getOwnPropertyDescriptor(_target, prop) {
      const descriptor = real ? Reflect.getOwnPropertyDescriptor(real, prop) : undefined
      // The handle's own target has none of these, so it may only report them as configurable.
      return descriptor ? { ...descriptor, configurable: true } : undefined
    },
    defineProperty(_target, prop, descriptor) {
      if (!real) throw new DatabaseClosedError(String(prop))
      return Reflect.defineProperty(real, prop, descriptor)
    },
    deleteProperty(_target, prop) {
      return real ? Reflect.deleteProperty(real, prop) : true
    },
    ownKeys() {
      return real ? Reflect.ownKeys(real) : []
    }
  }) as Db

  return {
    handle,
    get isOpen() {
      return real !== null && real.open
    },
    attach(db) {
      if (db === real) return
      if (!db.open) throw new Error('Only an open connection can be attached to the database gate.')
      if (real?.open) throw new Error('Another connection is attached to the database gate; detach it first.')
      real = db
      last = { name: db.name, readonly: db.readonly, memory: db.memory }
      forwarded = new Map()
    },
    detach() {
      const was = real
      real = null
      forwarded = new Map()
      return was
    },
    setOpener(next) {
      opener = next
    }
  }
}

// ── Holds ──────────────────────────────────────────────────────────────────

const holding = new Map<number, string>()
let lastHold = 0
const idleListeners = new Set<() => void>()

/**
 * Holds the database open under `name` until the returned function is called.
 * Calling it again does nothing. When it releases the last hold in force, every
 * idle listener is called; one that throws stops neither the others nor the release.
 */
export function hold(name: string): () => void {
  const id = ++lastHold
  holding.set(id, name)
  return () => {
    if (!holding.delete(id) || holding.size > 0) return
    for (const listener of [...idleListeners]) {
      try {
        listener()
      } catch {
        // A listener logs its own failures; the work that held must not fail because of one.
      }
    }
  }
}

/** Runs `work` inside a hold named `name`, released when it resolves, rejects or throws. */
export async function heldWhile<T>(name: string, work: () => T | PromiseLike<T>): Promise<T> {
  const release = hold(name)
  try {
    return await work()
  } finally {
    release()
  }
}

/** How many holds are in force. */
export function holdCount(): number {
  return holding.size
}

/** The names of the holds in force, oldest first: what closing is waiting for. */
export function holdNames(): string[] {
  return [...holding.values()]
}

/** Calls `listener` each time the last hold in force is released. Returns a function that stops it. */
export function onIdle(listener: () => void): () => void {
  idleListeners.add(listener)
  return () => {
    idleListeners.delete(listener)
  }
}
