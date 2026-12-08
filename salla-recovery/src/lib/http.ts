import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { ZodError, type ZodTypeAny, type z } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}
export const notFound = (what = 'resource') => new HttpError(404, 'NOT_FOUND', `${what} not found`);

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

/** Wraps a route handler: consistent JSON errors `{ error: { code, message } }`. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: { code: e.code, message: e.message } }, e.status);
      if (e instanceof ZodError) return json({ error: { code: 'VALIDATION_FAILED', message: 'Validation failed', details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } }, 422);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return json({ error: { code: 'UNIQUE_VIOLATION', message: 'Duplicate value' } }, 409);
      console.error(e);
      return json({ error: { code: 'INTERNAL', message: 'Internal error' } }, 500);
    }
  };
}

export async function body<T extends ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown = {};
  try { raw = await req.json(); } catch { /* empty body */ }
  return schema.parse(raw);
}
export function query<T extends ZodTypeAny>(req: Request, schema: T): z.infer<T> {
  return schema.parse(Object.fromEntries(new URL(req.url).searchParams));
}
