import { Miniflare } from 'miniflare';
import nextEnv from '@next/env';
nextEnv.loadEnvConfig(process.cwd());
const names = ['HARAKUMO_API_KEY','HARAKUMO_PROJECT_ID','HARAKUMO_DATABASE_ID','HARAKUMO_BUCKET_ID','HARAKUMO_AUTH_POOL_ID','OPENAI_API_KEY','OPENAI_TEXT_MODEL','OPENAI_TRANSCRIPTION_MODEL','OPENAI_TTS_MODEL'];
const bindings = Object.fromEntries(names.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
const mf = new Miniflare({ modules: true, scriptPath: 'edge-dist/worker.js', compatibilityDate: '2026-07-30', compatibilityFlags: ['nodejs_compat'], bindings, host: '127.0.0.1', port: 8787 });
console.log(`Local worker ready: ${await mf.ready}. Uses configured remote services; writes are real. No deployment performed.`);
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, async () => { await mf.dispose(); process.exit(0); });
