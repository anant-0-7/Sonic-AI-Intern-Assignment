import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { fileURLToPath } from 'node:url';
export function temporaryMongo() {
  return MongoMemoryReplSet.create({
    binary: {
      version: '8.0.16',
      downloadDir: fileURLToPath(new URL('../.local/mongodb/', import.meta.url)),
    },
    replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' },
  });
}
