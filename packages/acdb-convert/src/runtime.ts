/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import 'reflect-metadata';
import type {
  CommandBus as CommandBusType,
  Logger,
  NaturalIdGenerationPort,
  QueryBus as QueryBusType,
  QueryServices,
  UnitOfWorkFactory,
} from '@arc/core';
import type {UnitOfWorkContext} from '@arc/core';
import {
  CommandBus,
  CommandHandlerRegistry,
  NaturalIdRegistry,
  QueryBus,
  QueryHandlerRegistry,
} from '@arc/core';
import {
  createWorkerPool,
  NodeFileSystemAdapter,
  NodeProfilerAdapter,
} from '@arc/fs';
import {
  DbQueryServices,
  EntityIdServiceRegistry,
  TypeOrmNaturalIdEntriesLoader,
} from '@arc/persistence';
import type {DataSource} from 'typeorm';
import {createTypeOrmUnitOfWorkFactory} from '@arc/api/dist/infrastructure-wrapper/persistence/unit-of-work/typeorm-unit-of-work.factory.js';
import {DataSourceProvider} from '@arc/api/dist/infrastructure-wrapper/database/providers/data-source-provider.js';

export interface CliRuntime {
  readonly commandBus: CommandBusType;
  readonly queryBus: QueryBusType;
  readonly queryServices: QueryServices;
  readonly fileSystem: NodeFileSystemAdapter;
  readonly dataSource: DataSource;
  createUnitOfWork(): Promise<UnitOfWorkContext>;
  close(): Promise<void>;
}

async function closeRuntimeResources(
  workerPool: ReturnType<typeof createWorkerPool> | undefined,
  dataSourceProvider: DataSourceProvider,
): Promise<void> {
  return traceDebugFunction(
    'closeRuntimeResources',
    {workerPool, dataSourceProvider},
    async () => {
      const errors: unknown[] = [];
      try {
        await workerPool?.dispose();
      } catch (error) {
        errors.push(error);
      }
      try {
        await dataSourceProvider.onModuleDestroy();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length > 0) {
        throw new AggregateError(
          errors,
          'Failed to close acdb-convert runtime resources.',
        );
      }
    },
  );
}

export async function createCliRuntime(
  logger: Logger,
  databasePath: string,
): Promise<CliRuntime> {
  return traceDebugFunction(
    'createCliRuntime',
    {logger, databasePath},
    async () => {
      const dataSourceProvider = new DataSourceProvider(logger, databasePath);
      let workerPool: ReturnType<typeof createWorkerPool> | undefined;
      let dataSource: DataSource | undefined;

      try {
        dataSource = await dataSourceProvider.getDataSource();
        const idGeneration = new EntityIdServiceRegistry(dataSource);
        const naturalIdGeneration: NaturalIdGenerationPort =
          new NaturalIdRegistry(
            new TypeOrmNaturalIdEntriesLoader(dataSource.manager),
          );
        const unitOfWorkFactory: UnitOfWorkFactory =
          createTypeOrmUnitOfWorkFactory(dataSource, idGeneration, logger);
        const fileSystem = new NodeFileSystemAdapter();
        const profiler = new NodeProfilerAdapter();
        workerPool = createWorkerPool(undefined, logger);
        const queryServices = new DbQueryServices(dataSource, logger);
        const commandBus = new CommandBus(
          CommandHandlerRegistry.Instance,
          idGeneration,
          naturalIdGeneration,
          fileSystem,
          unitOfWorkFactory,
          workerPool,
          logger,
          profiler,
        );
        const queryBus = new QueryBus(
          queryServices,
          QueryHandlerRegistry.Instance,
          fileSystem,
          workerPool,
          logger,
          profiler,
        );

        return {
          commandBus,
          queryBus,
          queryServices,
          fileSystem,
          dataSource,
          createUnitOfWork: unitOfWorkFactory,
          close: async () => {
            return traceDebugFunction('close', {}, async () => {
              await closeRuntimeResources(workerPool, dataSourceProvider);
            });
          },
        };
      } catch (error) {
        try {
          await closeRuntimeResources(workerPool, dataSourceProvider);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            'Failed to initialize and clean up the acdb-convert runtime.',
            {cause: error},
          );
        }
        throw error;
      }
    },
  );
}
