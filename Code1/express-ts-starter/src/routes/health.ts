import { Router, type Request, type Response } from "express";

export const healthRouter = Router();

/* ================= ROUTES ================= */

/**
 
GET /
Health check endpoint used to verify the server is running.
@param _req Express request (unused)
@param res Express response
@returns JSON { ok: true, time: string }
@precondition server is running and router is mounted
@invariant always returns ok: true if handler is reached
@algorithm Uses ISO-8601 timestamp (Date.toISOString), a standard time format for APIs.*/
healthRouter.get("/", (_req: Request, res: Response) => {
  res.json({ ok: true, time: new Date().toISOString() });
});