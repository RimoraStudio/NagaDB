import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import type { Response } from "express";
import { ApiError } from "@nagadb/shared";
import { ZodError } from "zod";

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (e instanceof ApiError) {
      res.status(e.status).json({ error: e.message, code: e.code });
      return;
    }
    if (e instanceof ZodError) {
      res.status(400).json({ error: "validation failed", code: "VALIDATION_ERROR", issues: e.issues });
      return;
    }
    if (e instanceof HttpException) {
      const body = e.getResponse();
      res.status(e.getStatus()).json(typeof body === "object" ? body : { error: body });
      return;
    }
    console.error("[unhandled]", e);
    res.status(500).json({ error: "internal error", code: "INTERNAL" });
  }
}
