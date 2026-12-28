import { serve } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { temporaryMongo } from './mongo.js';
const c = loadConfig();
const mongo = await temporaryMongo();
try {
  console.log('Temporary MongoDB. Data is discarded on exit. Preview mail only.');
  await serve({ ...c, MONGODB_URI: mongo.getUri(), MAIL_MODE: 'preview' });
} finally {
  await mongo.stop();
}
