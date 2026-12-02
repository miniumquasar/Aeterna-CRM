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
 *  - With `onIoError` (P9.54; 07 §55.2, §62 row 8: a network folder whose
 *    share drops), the first I/O error (`isIoError`) thrown through the
 *    handle closes the gate for good: the connection is detached and closed
 *    without a checkpoint, `onIoError` is called once, and the error still
 *    reaches its caller. Through the handle is a method of the handle, a
 *    statement it prepared (with that statement's iterators) and a
 *    transaction function it made, in any of its kinds (`.immediate()`, …),
 *    which it hands out watched. From then on
 *    every touch throws DatabaseClosedError, the opener is never asked and
 *    nothing can be attached. `backup()`'s promise isn't watched: its errors
 *    can be the destination's. Without `onIoError` nothing is watched, and
 *    errors pass as before.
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

/**
 * SQLite's word that the file can't be reached: SQLITE_CANTOPEN, or
 * SQLITE_IOERR and its extended codes (SQLITE_IOERR_WRITE, SQLITE_IOERR_FSYNC, …).
 * A constraint, SQLITE_BUSY or any error without such a code is not one.
 */
export function isIoError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && (code === 'SQLITE_CANTOPEN' || code === 'SQLITE_IOERR' || code.startsWith('SQLITE_IOERR_'))
}

export interface DatabaseGateOptions {
  /**
   * Called once, with the error, at the first I/O error (isIoError) thrown
   * through the handle, once the connection has been detached and closed
   * without a checkpoint. A throw from it is dropped: the I/O error is what
   * reaches the caller. Without it, nothing is watched.
   */
  onIoError?: (err: unknown) => void
}

export interface DatabaseGate {
  /** The one object the app holds for the database, open or closed. */
  readonly handle: Db
  /** True while a connection is attached and open. */
  readonly isOpen: boolean
  /** Attaches an open connection: the handle passes everything to it from now on. Refused once an I/O error has closed the gate (`onIoError`). */
  attach(db: Db): void
  /** Takes the attached connection away, without closing it, and returns it (null when there was none). */
  detach(): Db | null
  /** What a closed touch calls; null (the start) means a closed touch throws DatabaseClosedError. */
  setOpener(opener: DatabaseOpener | null): void
}

type Method = (...args: unknown[]) => unknown

/** A transaction function's kinds, each a transaction function too (`.immediate()`, …). */
const TRANSACTION_KINDS = ['default', 'deferred', 'immediate', 'exclusive'] as const

export function createDatabaseGate(options: DatabaseGateOptions = {}): DatabaseGate {
  const onIoError = options.onIoError
  let real: Db | null = null
  let opener: DatabaseOpener | null = null
  let opening = false
  /** True for good once an I/O error has closed the gate (with `onIoError` only). */
  let broken = false
  let last = { name: '', readonly: false, memory: false }
  // The forwarding function made for each member of the attached connection, so
  // `handle.prepare === handle.prepare` holds as it does on the connection.
  let forwarded = new Map<PropertyKey, { value: Method; call: Method }>()

  /** The attached connection; when there is none, the opener's, or DatabaseClosedError. */
  const live = (member: string): Db => {
    if (real) return real
    if (opener && !opening && !broken) {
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

  /** The first I/O error: the connection detached and closed, then `onIoError` told, once. */
  const breakAt = (err: unknown): void => {
    broken = true
    const was = real
    real = null
    forwarded = new Map()
    try {
      // No checkpoint: the file can't be reached, and a network root keeps no WAL to fold back.
      was?.close()
    } catch {
      // It may be busy with another statement's iterator; detached, nothing reaches it again.
    }
    try {
      onIoError?.(err)
    } catch {
      // The I/O error is what reaches the caller; whoever closes the data logs its own failures.
    }
  }

  /** Runs `call`; with `onIoError`, an I/O error it throws closes the gate first, and is thrown on. */
  const watch = <T>(call: () => T): T => {
    if (!onIoError) return call()
    try {
      return call()
    } catch (err) {
      if (!broken && isIoError(err)) breakAt(err)
      throw err
    }
  }

  // Each statement, iterator and transaction function handed out, watched once,
  // so `statement.pluck() === statement` holds as it does on the connection.
  const watchedOnes = new WeakMap<object, object>()

  /** A statement or an iterator with each of its calls watched, and refused with DatabaseClosedError once the gate has closed at an I/O error. */
  const watched = <T extends object>(target: T): T => {
    const known = watchedOnes.get(target)
    if (known) return known as T
    const calls = new Map<PropertyKey, { value: Method; call: Method }>()
    const proxy: T = new Proxy(target, {
      get(t, prop) {
        const value: unknown = Reflect.get(t, prop, t)
        if (typeof value !== 'function') return value
        const known = calls.get(prop)
        if (known?.value === value) return known.call
        const call = function watchedCall(...args: unknown[]): unknown {
          if (broken) throw new DatabaseClosedError(String(prop))
          const out = watch(() => (value as Method).apply(t, args))
          if (out === t) return proxy
          // A statement's iterator: each of its steps is watched too.
          return prop === 'iterate' && typeof out === 'object' && out !== null ? watched(out) : out
        }
        calls.set(prop, { value: value as Method, call })
        return call
      }
    })
    watchedOnes.set(target, proxy)
    return proxy
  }

  /** One kind of a transaction function the driver made, as a function of the gate's own: its call watched, and refused with DatabaseClosedError once the gate has closed at an I/O error. */
  const watchedKind = (driverCall: Method): Method => {
    const known = watchedOnes.get(driverCall)
    if (known) return known as Method
    const call = function watchedTransactionCall(this: unknown, ...args: unknown[]): unknown {
      if (broken) throw new DatabaseClosedError('transaction')
      return watch(() => driverCall.apply(this, args))
    }
    watchedOnes.set(driverCall, call)
    return call
  }

  /**
   * A transaction function the handle made, watched in each of its kinds.
   * It is not a Proxy around the driver's function, as a watched statement is
   * around the driver's statement: the driver fixes the four kinds on each of
   * its transaction functions as read-only properties that can't be redefined,
   * and a Proxy must answer such a property with its target's own value, so
   * reading a watched `.immediate` off one throws a TypeError before anything
   * runs. Each kind gets a function of the gate's own instead, which carries
   * the four watched kinds and the driver's `database`, fixed as the driver
   * fixes them, so `made.default === made` holds here as it does there.
   */
  const watchedTransaction = (made: Method): Method => {
    const known = watchedOnes.get(made)
    if (known) return known as Method
    const out = watchedKind(made)
    const calls = new Set([out])
    const properties: PropertyDescriptorMap = { database: { value: Reflect.get(made, 'database'), enumerable: true } }
    for (const kind of TRANSACTION_KINDS) {
      const call = watchedKind(Reflect.get(made, kind) as Method)
      properties[kind] = { value: call }
      calls.add(call)
    }
    for (const call of calls) Object.defineProperties(call, properties)
    return out
  }

  /** What a call through the handle answers: the handle for the connection itself, and with `onIoError` a statement or transaction function watched. */
  const handOut = (member: PropertyKey, out: unknown, target: Db): unknown => {
    if (out === target) return handle
    if (!onIoError) return out
    if (member === 'prepare' && typeof out === 'object' && out !== null) return watched(out)
    if (member === 'transaction' && typeof out === 'function') return watchedTransaction(out as Method)
    return out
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
      return handOut(prop, watch(() => method.apply(target, args)), target)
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
        return handOut(member, watch(() => (Reflect.get(target, member, target) as Method).apply(target, args)), target)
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
      if (broken) throw new Error('The database gate closed at an I/O error, so nothing is attached to it again.')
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
