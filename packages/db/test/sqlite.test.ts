import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { migrateSqlite, retrySqliteBusy } from "../src/sqlite"

test("migrations commit per step, roll back a failed script and resume exactly once", () => {
  using db = new Database(":memory:")
  const first = "CREATE TABLE events (n INTEGER)"
  expect(() =>
    migrateSqlite(db, [first, "INSERT INTO events VALUES (1); DROP TABLE missing"]),
  ).toThrow()
  expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 1 })
  expect(db.query("SELECT * FROM events").all()).toEqual([])
  const scripts = [first, "INSERT INTO events VALUES (2)"]
  migrateSqlite(db, scripts)
  migrateSqlite(db, scripts)
  expect(db.query("SELECT * FROM events").all()).toEqual([{ n: 2 }])
  expect(() => migrateSqlite(db, [first])).toThrow("user_version 2")
  expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 })
})

test("busy retries wait only between attempts and return the successful result", () => {
  const waits: number[] = []
  let calls = 0
  const result = retrySqliteBusy(
    () => {
      if (++calls < 3) throw { code: calls === 1 ? "SQLITE_BUSY" : "SQLITE_BUSY_SNAPSHOT" }
      return 42
    },
    {
      attempts: 3,
      delayMs: (n) => {
        waits.push(n)
        return 0
      },
    },
  )
  expect(result).toBe(42)
  expect(waits).toEqual([1, 2])
})

test("retries stop at the budget and preserve non-busy errors", () => {
  for (const code of ["SQLITE_BUSY", "SQLITE_CONSTRAINT", "SQLITE_BUSYWORK"]) {
    let calls = 0
    const error = Object.assign(new Error("write failed"), { code })
    expect(() =>
      retrySqliteBusy(
        () => {
          calls++
          throw error
        },
        { attempts: 3, delayMs: () => 0 },
      ),
    ).toThrow(error)
    expect(calls).toBe(code === "SQLITE_BUSY" ? 3 : 1)
  }
  expect(() => retrySqliteBusy(() => 0, { attempts: 0 })).toThrow("positive integer")
})
