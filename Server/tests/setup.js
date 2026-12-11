import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { beforeAll, afterEach, afterAll } from '@jest/globals';

process.env.NODE_ENV = 'test';

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri();
  await mongoose.connect(uri, { autoIndex: true });

  // Ensure indexes (including 2dsphere) are built before geospatial queries run
  await Promise.all(
    Object.values(mongoose.connection.models).map((model) => model.syncIndexes())
  );
});

afterEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterAll(async () => {
  await mongoose.connection.close();
  if (replSet) {
    await replSet.stop();
  }
});
