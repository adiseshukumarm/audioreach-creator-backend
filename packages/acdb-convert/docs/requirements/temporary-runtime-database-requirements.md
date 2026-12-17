# ACDB Converter: Isolated Runtime Database Requirements

**Date:** 2026-12-16  
**Status:** Frozen

---

## 1. Context

### 1.1 Problem statement

`acdb-convert` currently creates its temporary conversion project in the shared
per-user application database, then deletes the project and its related rows.
In the measured `art_mtp` run, that deletion took about 82.7 seconds. The
converter should use an isolated database for each invocation and remove it
without cascading through the shared database. Runs with `--debug` must be able
to retain the database for investigation.

### 1.2 What this builds on

- The existing database-backed upload, query, and download workflows.
- The temporary working directory already created for each conversion.
- The existing `acdb-convert` requirements and JSON output contract.

### 1.3 Decision already made

Each forward or reverse conversion invocation will use an isolated SQLite
database in the same directory as its CLI log file. Without `--debug`, the
database is closed and removed after conversion. With `--debug`, the database
is closed and retained with its project records for investigation, and the
effective logging level is DEBUG. The former JSON output `--debug` option is
renamed to `--retain-ids` and keeps its existing output behavior.

This change revises the shared-database requirements in
[`acdb-convert-requirements.md`](acdb-convert-requirements.md): FR-DB-01,
FR-DB-02, FR-DB-03, I2, and the database-location clause in NFR-CLI-04. It also
revises the old JSON-output meaning and forward-only restriction of `--debug`
in FR-CLI-11, the JSON output mode contract, and the logging-level clauses in
FR-CLI-16 and FR-CLI-18. The configured log level still applies when `--debug`
is absent. CLI logging configuration and log files remain in their existing
per-user locations.

## 2. Definitions

| Term | Definition |
|---|---|
| Conversion invocation | One `acdb-convert` process performing either forward or reverse conversion. |
| Isolated runtime database | A SQLite database created for one conversion invocation in the CLI log directory and not shared with the API or another invocation. |
| Shared application database | The persistent per-user `database.db` used by the API and other application features. |
| Retain-IDs mode | The ID-rich JSON output mode selected by `--retain-ids`; it was formerly selected by `--debug`. |

## 3. Functional Requirements

### 3.1 Database isolation

#### FR-TDB-01: Isolate forward conversion data

For each forward conversion, the CLI must create and use an isolated runtime
database for the temporary project and all records produced by the existing
upload workflow. It must not read, write, or delete conversion records in the
shared application database.

#### FR-TDB-02: Isolate reverse conversion data

For each reverse conversion, the CLI must create and use an isolated runtime
database for the temporary project and all records produced by the existing
upload and download workflows. It must not read, write, or delete conversion
records in the shared application database.

#### FR-TDB-03: Preserve conversion behavior

Using an isolated runtime database must preserve the existing parsers,
builders, database-backed queries, serializers, output formats, output paths,
and JSON tree contract. The database change must not alter generated output
semantics.

### 3.2 Database lifecycle and failures

#### FR-TDB-04: Remove invocation-owned database data by default

Unless `--debug` is supplied, after conversion succeeds or a handled
conversion failure occurs, the CLI must close the runtime and remove the
isolated database and its SQLite sidecar files. It must also clean the
invocation's intermediate files. Cleanup must not remove or modify the shared
application database.

#### FR-TDB-05: Fail without shared-database fallback

If the CLI cannot create or initialize the isolated runtime database, it must
report a useful error and return a non-zero exit status. It must not fall back
to the shared application database.

#### FR-TDB-06: Report cleanup failures

If closing the runtime or, when `--debug` is absent, removing invocation-owned
database files fails, the CLI must report the cleanup failure and return a
non-zero exit status, while preserving any already-published conversion
output. With `--debug`, the CLI closes the runtime but does not delete the
database or its project records.

#### FR-TDB-07: Place the database beside the log

The isolated database file must be created in the same directory as the
current invocation's log file, under `logs/acdb-convert`. Its basename must
match the log filename exactly, with `.db` in place of `.log`. If the normal
timestamped log filename collides with an existing invocation, the CLI must
append the same unique suffix to both the log and database filenames so
concurrent conversions do not share or overwrite either file.

### 3.3 CLI debug options

#### FR-TDB-08: Use `--debug` for diagnostic logging and database retention

When `--debug` is supplied with either forward or reverse conversion, the CLI
must set the effective console and file log level to DEBUG, overriding the
configured `logLevel`. It must close the isolated database connection and, if
the database file was created, retain it and its project records after success
or a handled failure. It must not delete the project or its records.

#### FR-TDB-09: Rename the JSON output selector to `--retain-ids`

The former forward-conversion JSON-output use of `--debug` must be renamed to
`--retain-ids`. It must preserve the ID-rich JSON output behavior, including
the `_json_retain_ids` default output suffix and generated retain-IDs
configuration. It must not change the log level or database retention.

#### FR-TDB-10: Keep the options independent

`--retain-ids` is valid only for forward conversion. `--debug` is valid for
both conversion directions. Forward conversion may use both options together:
`--retain-ids` selects ID-rich JSON output, while `--debug` enables diagnostic
logging and retains the database. Reverse conversion may use `--debug` without
`--retain-ids`.

## 4. Invariants

**I1 — Invocation ownership:** An isolated runtime database is owned by one
conversion invocation and is never shared with another invocation or the API.
It is removed after runtime close unless `--debug` requests retention.

**I2 — Shared database protection:** Conversion startup, execution, and
cleanup must leave the shared application database unchanged.

**I3 — Output compatibility:** Database isolation must not change output
content or the documented conversion behavior.

## 5. Non-functional Requirements

**NFR-TDB-01:** Concurrent CLI invocations must receive separate isolated
database files and log files without collisions. A collision suffix must be
allocated safely when multiple processes start concurrently.

**NFR-TDB-02:** Cleanup time must not include row-by-row deletion of the
temporary project from the shared application database. Timing should identify
database initialization, runtime close, and database-file removal separately.
No fixed wall-clock limit is specified.

**NFR-TDB-03:** The behavior must work on all supported operating systems and
in the self-contained distributable. The database and its sidecar files must
remain outside the published conversion output and distributable bundle.

## 6. Out of Scope

- Changing the API's shared database path or lifecycle.
- Changing database schema or conversion entity mappings.
- Changing JSON, ACDB, AWSP, or QWSP formats.
- Changing CLI log-file or configuration-file locations.
- Adding a persistent conversion cache or retaining temporary project data
  when `--debug` is absent.

## 7. Open Questions

None. The scope is both forward and reverse conversion. `--debug` sets DEBUG
logging and retains the isolated database; `--retain-ids` preserves the former
ID-rich JSON output mode.
