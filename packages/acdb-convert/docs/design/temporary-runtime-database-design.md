# ACDB Converter: Isolated Runtime Database Design

**Requirements:** [temporary-runtime-database-requirements.md](../requirements/temporary-runtime-database-requirements.md)  
**Status:** Approved
**Date:** 2026-12-16

---

## 1. Context and decision

The CLI currently stores its temporary conversion project in the persistent
per-user database and deletes that project after conversion. In the measured
`art_mtp` run, deleting the project took 82.7 seconds, while publishing 5,242
JSON files took 13.1 seconds. The runtime itself shut down in 43 ms.

The CLI will use a fresh SQLite database for each forward or reverse
conversion. It will reuse the current database-backed workflows and discard
the database file after closing the runtime by default. When `--debug` is
present, it will close the runtime and retain the database and its records.
The API continues to use its existing shared database path.

## 2. Runtime database path and paired filenames

`createCliLogging` already chooses the invocation log path before conversion
starts. Extend its result with the paired database path. If the chosen log path
is `.../acdb-convert-log-<timestamp>.log`, the database path is in the same
directory and has the same basename with `.db` in place of `.log`.

The existing timestamp has one-second precision. Allocate a path pair before
creating the transports:

1. Try the timestamp-only log basename and its paired database basename.
2. If either path already exists, add one unique suffix before the extensions
   and apply it to both filenames.
3. Reserve the candidate log path with exclusive file creation. If another
   process wins the same candidate, generate another suffix and retry.
4. Configure `FileTransport` to append to the reserved log file. The runtime
   receives the paired database path.

This also avoids reusing a retained database if its log file was later removed:
the allocator checks both paths before choosing a basename. For example:

```text
logs/acdb-convert/acdb-convert-log-121626-113432.log
logs/acdb-convert/acdb-convert-log-121626-113432.db
```

On collision, both names receive the same suffix:

```text
logs/acdb-convert/acdb-convert-log-121626-113432-a81f29.log
logs/acdb-convert/acdb-convert-log-121626-113432-a81f29.db
```

The log root remains under the per-user application-data directory. The
`acdb-convert.config.json` path and API database path do not change.

## 3. Runtime composition

### 3.1 Database provider

Add an optional `ACDB_DATABASE_PATH` injection token to `DataSourceProvider`.
When the API creates the provider without that optional token, it continues to
use `getDatabasePath('database.db')`. `createCliRuntime` passes the paired CLI
database path directly when constructing the provider. Both paths use the
same ORM configuration, migrations, blob converter, and lifecycle. The CLI
does not duplicate TypeORM or migration setup.

### 3.2 Invocation context and flags

The CLI passes the paired database path and parsed conversion options through
to the conversion function and `createCliRuntime`.

- `--debug` is a conversion-wide diagnostic flag. It forces both console and
  file logging to DEBUG, regardless of the configured `logLevel`, and retains
  the database. It is available for forward and reverse conversion.
- `--retain-ids` selects the forward JSON ID-rich output shape and its
  generated configuration, and changes the default suffix to
  `_json_retain_ids`. It does not affect log level or database retention.
- A forward invocation may combine both flags. Reverse conversion may use
  `--debug`; `--retain-ids` remains invalid for reverse conversion.

`main` currently creates the logger before parsing arguments. To apply DEBUG
from the first CLI log record while still logging invalid invocations, pass the
presence of `--debug` from the raw argument list into logger creation, then
run the normal argument parser. When the switch is absent, the existing
configuration-file level and default `info` behavior remain in force.

## 4. Conversion and cleanup flow

The same lifecycle applies to both conversion directions:

1. Create a unique temporary working directory for intermediate files.
2. Create the paired log/database paths. Initialize the CLI runtime with the
   database path; TypeORM runs the existing migrations against this new file.
3. Use the current command bus, query services, repositories, builders, and
   serializers to perform conversion. Publish outputs through the existing
   staging-and-rename publishers.
4. Do not call `deleteProject`. All conversion rows belong to the isolated
   database, and deleting the database file replaces the expensive project
   cascade.
5. Close the worker pool and data source. Attempt each close even if another
   close operation fails, and collect cleanup errors.
6. If `--debug` is absent, remove the database and known SQLite sidecars
   (`-wal`, `-shm`, and `-journal`). If `--debug` is present, leave the
   database and its records intact after closing the connection.
7. Remove the ordinary intermediate working directory in either mode. A
   cleanup failure is logged and returns a non-zero CLI status; already
   published conversion output remains available.

If runtime creation or conversion fails after the database file is created,
the same retention rule applies: default mode attempts to remove it after
closing the provider; `--debug` preserves it for investigation. Database
initialization failure must never fall back to the API database.

Forward conversion already emits `conversion.forward.completed` immediately
after JSON publication and before cleanup. The overall `conversion.run.succeeded`
record remains after the conversion function returns, so a cleanup failure
still produces a failed CLI run. This design does not change the output
completion event contract for reverse conversion.

## 5. Logging and timing

Continue timing runtime database initialization, runtime close, and database
removal separately. Include the absolute paired database path in lifecycle
records so a retained database can be found from its log. Avoid logging
database contents or record payloads.

With `--debug`, DEBUG records go to both configured transports. The Pino
threshold is forced to `debug`, even if `acdb-convert.config.json` selects a
more restrictive level. Without `--debug`, configuration and its `info`
default continue to control both transports.

## 6. Alternatives considered

### Selected: explicit database-path injection

The API provider receives an optional path and retains the shared database as
its default. The CLI passes its log-paired database path. This reuses the
existing data source initialization and migration behavior without mutable
process-wide settings.

### Rejected: separate CLI database provider

A CLI-local provider could open the desired path, but it would duplicate ORM
configuration, migration execution, and shutdown logic. Those copies could
drift from the API implementation.

### Rejected: process-wide environment override

Changing a global path setting before provider creation is compact, but makes
path selection dependent on mutable process state and complicates multiple
runtime instances in one process.

## 7. Risks and trade-offs

- A fresh SQLite file runs migrations for each conversion. Measure
  initialization time against the saved project-deletion time; optimize
  migrations only if startup becomes material.
- `--debug` intentionally leaves database files and imported records in
  `logs/acdb-convert`. They remain until a user removes them; the CLI performs
  no automatic pruning.
- DEBUG logging can produce much larger log files and more I/O. Use it when
  diagnosing a conversion.
- Pairing names makes the CLI log filename allocator responsible for safe
  collision handling. It must account for both an existing log and a retained
  database before selecting a basename.

## 8. Verification plan

### Provider and path tests

- Verify an API-created `DataSourceProvider` still defaults to
  `getDatabasePath('database.db')`.
- Verify a CLI-created provider initializes the explicitly supplied path and
  applies migrations there.
- Verify a log path and database path always have the same basename and
  directory, differing only by extension.
- Simulate an existing log, an existing retained database, and simultaneous
  path allocation. The collision suffix must be identical for both files and
  no pair may be reused.

### CLI behavior tests

- Verify `--debug` selects DEBUG for console and file even when config says a
  different level, and is accepted by both conversion directions.
- Verify `--retain-ids` selects the prior ID-rich output mode and
  `_json_retain_ids` suffix, without changing logging or database retention.
- Verify `--debug --retain-ids` combines both behaviors for forward conversion
  and `--retain-ids` is rejected for reverse conversion.
- Verify existing JSON, ACDB, AWSP, and QWSP output contracts remain intact.

### Database lifecycle tests

- On successful forward and reverse conversion without `--debug`, verify the
  runtime closes and the database plus SQLite sidecars are removed.
- With `--debug`, verify the runtime closes and the database can be reopened
  with the temporary project and records still present, on success and handled
  conversion failure.
- Verify conversion records never appear in or delete rows from the shared
  application database.
- Verify initialization, close, and file-removal failures are reported, the
  CLI returns non-zero, and published output is preserved.

### Performance comparison

Run the same `art_mtp` input and compare database initialization, publication,
runtime close, database removal, and total process duration. The baseline
project cascade was 82.7 seconds; no fixed maximum is specified. Repeat on
each supported OS to account for SQLite and filesystem differences.

## 9. Requirements alignment

This design addresses FR-TDB-01 through FR-TDB-10 and NFR-TDB-01 through
NFR-TDB-03. It keeps the API's shared database default, preserves the
database-backed conversion workflow, avoids row deletion, pairs the per-run
database with its log, and defines default deletion and `--debug` retention.
The CLI flag changes preserve the former JSON output mode under
`--retain-ids` and use `_json_retain_ids` for default directory naming.


