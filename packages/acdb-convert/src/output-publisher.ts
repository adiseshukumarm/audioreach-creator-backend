/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {
  lstat,
  mkdir,
  mkdtemp,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {assertForwardOutputAvailable} from './paths.js';

export type OutputDocument = string | Uint8Array;

// Async filesystem operations already perform I/O outside the main event loop.
// A bounded queue overlaps per-file I/O without creating an unbounded number
// of open writes or copying JSON payloads through worker-thread messages.
const TREE_PUBLISH_CONCURRENCY = 16;

interface TreeWriteEntry {
  readonly targetPath: string;
  readonly content: OutputDocument;
}

async function runBounded<T>(
  items: readonly T[],
  concurrency: number,
  action: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  let failed = false;
  let failure: unknown;

  const worker = async (): Promise<void> => {
    while (!failed) {
      const item = items[nextIndex++];
      if (item === undefined) return;
      try {
        await action(item);
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
        return;
      }
    }
  };

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({length: workerCount}, () => worker()));
  if (failed) throw failure;
}

async function lstatIfPresent(filePath: string) {
  return traceDebugFunction(
    'lstatIfPresent',
    {filePath: filePath},
    async () => {
      try {
        return await lstat(filePath);
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          return undefined;
        }
        throw error;
      }
    },
  );
}

export async function publishTreeDirectory(
  outputDirectory: string,
  documents: ReadonlyMap<string, OutputDocument>,
  options: {
    readonly force: boolean;
    readonly protectedInputPaths: readonly string[];
  },
): Promise<void> {
  return traceDebugFunction(
    'publishTreeDirectory',
    {
      outputDirectory: outputDirectory,
      documents: documents,
      options: options,
    },
    async () => {
      const absoluteTarget = path.resolve(outputDirectory);
      await assertForwardOutputAvailable(
        absoluteTarget,
        options.force,
        options.protectedInputPaths,
      );

      const targetParent = path.dirname(absoluteTarget);
      await mkdir(targetParent, {recursive: true});
      const stagingDirectory = await mkdtemp(
        path.join(targetParent, '.acdb-convert-tree-'),
      );
      try {
        const writeEntries: TreeWriteEntry[] = [];
        const outputDirectories = new Set<string>();
        for (const [relativePath, content] of documents) {
          const targetPath = path.resolve(stagingDirectory, relativePath);
          const relativeFromRoot = path.relative(stagingDirectory, targetPath);
          if (
            relativeFromRoot === '..' ||
            relativeFromRoot.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relativeFromRoot)
          ) {
            throw new Error(`Output path escapes the tree: ${relativePath}`);
          }
          writeEntries.push({targetPath, content});
          outputDirectories.add(path.dirname(targetPath));
        }

        await runBounded(
          [...outputDirectories],
          TREE_PUBLISH_CONCURRENCY,
          async directory => {
            await mkdir(directory, {recursive: true});
          },
        );
        await runBounded(writeEntries, TREE_PUBLISH_CONCURRENCY, entry =>
          writeFile(entry.targetPath, entry.content),
        );

        const outputExists = await assertForwardOutputAvailable(
          absoluteTarget,
          options.force,
          options.protectedInputPaths,
        );
        if (outputExists) {
          await rm(absoluteTarget, {recursive: true, force: true});
        }
        await rename(stagingDirectory, absoluteTarget);
      } catch (error) {
        try {
          await rm(stagingDirectory, {recursive: true, force: true});
        } catch (cleanupError) {
          const publicationMessage =
            error instanceof Error ? error.message : String(error);
          const cleanupMessage =
            cleanupError instanceof Error
              ? cleanupError.message
              : String(cleanupError);
          throw new AggregateError(
            [error, cleanupError],
            `Output publication failed: ${publicationMessage}. Staging cleanup also failed: ${cleanupMessage}.`,
          );
        }
        throw error;
      }
    },
  );
}

export async function publishBinaryPair(
  outputDirectory: string,
  acdbBytes: Uint8Array,
  workspaceBytes: Uint8Array,
  options: {
    readonly acdbPath: string;
    readonly workspacePath: string;
    readonly force: boolean;
  },
): Promise<void> {
  return traceDebugFunction(
    'publishBinaryPair',
    {
      outputDirectory: outputDirectory,
      acdbBytes: acdbBytes,
      workspaceBytes: workspaceBytes,
      options: options,
    },
    async () => {
      const targetDirectory = path.resolve(outputDirectory);
      const targetAcdb = path.resolve(options.acdbPath);
      const targetWorkspace = path.resolve(options.workspacePath);
      if (
        path.dirname(targetAcdb) !== targetDirectory ||
        path.dirname(targetWorkspace) !== targetDirectory
      ) {
        throw new Error(
          'Binary outputs must be direct children of the output directory.',
        );
      }

      const targetDirectoryStat = await lstatIfPresent(targetDirectory);
      if (targetDirectoryStat && !targetDirectoryStat.isDirectory()) {
        throw new Error(`Output path is not a directory: ${targetDirectory}`);
      }
      const acdbStat = await lstatIfPresent(targetAcdb);
      const workspaceStat = await lstatIfPresent(targetWorkspace);
      if (acdbStat && !acdbStat.isFile()) {
        throw new Error(`Output path is not a regular file: ${targetAcdb}`);
      }
      if (workspaceStat && !workspaceStat.isFile()) {
        throw new Error(
          `Output path is not a regular file: ${targetWorkspace}`,
        );
      }
      const acdbExists = acdbStat !== undefined;
      const workspaceExists = workspaceStat !== undefined;
      if ((acdbExists || workspaceExists) && !options.force) {
        const conflicts = [
          ...(acdbExists ? [targetAcdb] : []),
          ...(workspaceExists ? [targetWorkspace] : []),
        ];
        throw new Error(
          `Output file already exists: ${conflicts.join(', ')}. Use --force to replace only these files.`,
        );
      }

      const targetDirectoryExisted = targetDirectoryStat !== undefined;
      await mkdir(targetDirectory, {recursive: true});
      const stagingDirectory = await mkdtemp(
        path.join(path.dirname(targetDirectory), '.acdb-convert-pair-'),
      );
      const stagedAcdb = path.join(stagingDirectory, path.basename(targetAcdb));
      const stagedWorkspace = path.join(
        stagingDirectory,
        path.basename(targetWorkspace),
      );
      const backupAcdb = path.join(stagingDirectory, 'previous-audio_cal.acdb');
      const backupWorkspace = path.join(
        stagingDirectory,
        `previous-${path.basename(targetWorkspace)}`,
      );
      let acdbPublished = false;
      let workspacePublished = false;
      let acdbBackedUp = false;
      let workspaceBackedUp = false;
      let preserveStagingDirectory = false;

      try {
        await Promise.all([
          writeFile(stagedAcdb, acdbBytes),
          writeFile(stagedWorkspace, workspaceBytes),
        ]);

        if (options.force && acdbExists) {
          await rename(targetAcdb, backupAcdb);
          acdbBackedUp = true;
        }
        if (options.force && workspaceExists) {
          await rename(targetWorkspace, backupWorkspace);
          workspaceBackedUp = true;
        }

        await rename(stagedAcdb, targetAcdb);
        acdbPublished = true;
        await rename(stagedWorkspace, targetWorkspace);
        workspacePublished = true;
      } catch (error) {
        const rollbackErrors: unknown[] = [];
        if (workspacePublished) {
          try {
            await rm(targetWorkspace, {force: true});
          } catch (rollbackError) {
            rollbackErrors.push(rollbackError);
          }
        }
        if (acdbPublished) {
          try {
            await rm(targetAcdb, {force: true});
          } catch (rollbackError) {
            rollbackErrors.push(rollbackError);
          }
        }
        if (workspaceBackedUp) {
          try {
            await rename(backupWorkspace, targetWorkspace);
          } catch (rollbackError) {
            rollbackErrors.push(rollbackError);
            preserveStagingDirectory = true;
          }
        }
        if (acdbBackedUp) {
          try {
            await rename(backupAcdb, targetAcdb);
          } catch (rollbackError) {
            rollbackErrors.push(rollbackError);
            preserveStagingDirectory = true;
          }
        }
        if (rollbackErrors.length > 0) {
          preserveStagingDirectory = true;
          throw new Error(
            `Failed to publish the binary output pair and rollback was incomplete. Recovery files are in '${stagingDirectory}'.`,
            {cause: new AggregateError([error, ...rollbackErrors])},
          );
        }
        throw error;
      } finally {
        if (!preserveStagingDirectory) {
          await rm(stagingDirectory, {recursive: true, force: true});
        }
        if (!targetDirectoryExisted) {
          try {
            await rm(targetDirectory);
          } catch {
            // A newly created output directory may contain published results.
          }
        }
      }
    },
  );
}
