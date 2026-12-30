import type { Request, Response } from "express";
import app from "../server.ts";

/**
 * Vercel Serverless catch-all entry point for all `/api/*` routes.
 * Reuses the exact Express app defined in `server.ts` so local dev and
 * Vercel production share identical API routing, auth, and validation logic.
 */
export default function handler(req: Request, res: Response) {
  return app(req, res);
}
