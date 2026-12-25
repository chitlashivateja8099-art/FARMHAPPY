import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, "..");
export const ROOT_ENV_PATH = path.resolve(ROOT_DIR, ".env");
export const ROOT_ENV_LOCAL_PATH = path.resolve(ROOT_DIR, ".env.local");

/**
 * Loads root .env and .env.local relative to the project root (not process.cwd()).
 * Safe to call repeatedly; .env.local overrides .env without clobbering real shell env vars
 * unless override is explicitly requested.
 */
export function loadRootEnv(): void {
  if (fs.existsSync(ROOT_ENV_PATH)) {
    dotenv.config({ path: ROOT_ENV_PATH, override: false });
  }
  if (fs.existsSync(ROOT_ENV_LOCAL_PATH)) {
    dotenv.config({ path: ROOT_ENV_LOCAL_PATH, override: true });
  }
}

// Execute immediately when imported as the FIRST module in server.ts
loadRootEnv();
