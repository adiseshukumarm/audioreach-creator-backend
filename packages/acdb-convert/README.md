# acdb-convert

acdb-convert converts AudioReach ACDB files paired with AWSP or QWSP workspace
files to the documented JSON tree, and converts a JSON tree back to an
ACDB/workspace pair.

## Usage

    acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--retain-ids] [--force] [--debug]
    acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--retain-ids] [--force] [--debug]
    acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force] [--debug]
    acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force] [--debug]
    acdb-convert --help [qwsp|awsp|json]

Forward conversion gets the ACDB path from the workspace header unless
--acdb is supplied. Reverse conversion uses the format named by its selector:
`--json2qact` always writes QWSP and requires the optional `@arc/qwsp-codec`
package; `--json2arc` always writes AWSP and works without the codec. The old
`--json` and `--arc-format` flags are no longer accepted. `--help json`
documents both reverse-conversion selectors. `--retain-ids` selects the
ID-rich forward JSON output and the default `_json_retain_ids` suffix. `--debug`
sets logging to DEBUG and retains the isolated database for either conversion
direction; the two options can be combined on forward conversion.

`--force` recursively replaces the complete JSON output folder for forward
conversion. It refuses to delete the source workspace or ACDB input and exits
with an error if the output folder cannot be removed. For reverse conversion,
`--force` replaces only `audio_cal.acdb` and the selected `workspacefile`.

The CLI uses the same per-user ARC application-data root as the API, but each
conversion uses its own SQLite database. The database and log are paired in
`logs/acdb-convert`: they have the same basename with `.db` and `.log`
extensions. If a timestamped name collides, both receive the same unique
suffix. Without `--debug`, the database is deleted after runtime shutdown;
with `--debug`, it remains with the conversion records. Logs go to the console
and file using this format:

    <time> :: <level> :: <tag> :: <component> :: <eventName> :: <description>
    \t<error.message>
    \t<error.stack>

`<time>` uses local time in `dd-MM-yyyy HH:mm:ss.SSS` format. The error
message and stack lines are included only when the record has an error.

The log level is read from `acdb-convert.config.json` beside `database.db`; if
the file is absent, the level defaults to `info`. For example:

    {
      "logLevel": "debug"
    }

Supported values are `trace`, `debug`, `info`, `warn`, `error`, `fatal`, and
`silent`. `--debug` overrides the configured level with DEBUG. On Windows, the configuration file is at
`%LOCALAPPDATA%\audioreach-creator\acdb-convert.config.json`.

## Build

From the package directory, start the CLI with:

    pnpm start -- --help

The start script builds `acdb-convert` and its workspace dependencies before
launching it. You can pass any CLI options after `--`, for example:

    pnpm start -- --json2arc <tree-dir>

## Platform folders

The portable distribution is a self-contained folder containing the CLI,
production dependencies, and a Node.js 22 runtime. It contains no symbolic
links or junctions, so it can be copied or moved as an ordinary directory.
Build each target on a native CI runner so native dependencies such as SQLite
match the target:

| Target | Runner architecture |
| --- | --- |
| Windows x64 | win32-x64 |
| Windows ARM64 | win32-arm64 |
| macOS x64 | darwin-x64 |
| macOS ARM64 | darwin-arm64 |
| Linux x64 | linux-x64 |
| Linux ARM64 | linux-arm64 |

After building the workspace, set ACDB_CONVERT_NODE_RUNTIME to the target's
Node executable path. When using a Node version manager, resolve the actual
runtime path through `process.execPath` rather than copying the manager shim:

PowerShell:

    $env:ACDB_CONVERT_NODE_RUNTIME = (node -p "process.execPath")

macOS or Linux:

    export ACDB_CONVERT_NODE_RUNTIME="$(node -p 'process.execPath')"

Then run:

    pnpm --filter acdb-convert package:folder -- <output-directory>

The output directory must not already exist. On Windows the folder contains
acdb-convert.cmd; on macOS and Linux it contains an executable acdb-convert
launcher. The QWSP codec is included in this folder when present in the
workspace production dependencies.

Single-file executables are not currently produced. The folder layout avoids
embedding TypeORM and the platform-specific SQLite native module into a single
binary.
