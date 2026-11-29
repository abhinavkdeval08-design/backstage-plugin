import { Request, Response } from 'express';
import { z } from 'zod';

export interface RouteDocs {
    description: string;
    body?: z.ZodType;
    query?: z.ZodObject;
    responses: Record<number, { description: string; schema?: z.ZodType }>;
}

/** Docs are attached to the handler Express stores, so the spec can be read from the router. */
export type DocumentedHandler = ((req: Request, res: Response) => void) & { docs: RouteDocs };

/**
 * Wraps a route handler with request validation and attaches its docs.
 * Use it like any other handler: router.post('/path', validated({...}, handler)).
 */
export function validated<Body extends z.ZodType, Query extends z.ZodObject>(
    docs: RouteDocs & { body?: Body; query?: Query },
    handler: (input: { body: z.infer<Body>; query: z.infer<Query> }, res: Response) => void,
): DocumentedHandler {
    const wrapped = (req: Request, res: Response) => {
        const body = docs.body?.safeParse(req.body);
        const query = docs.query?.safeParse(req.query);
        const failed = [body, query].find(r => r && !r.success);
        if (failed && !failed.success) {
            res.status(400).json({ error: z.prettifyError(failed.error) });
            return;
        }
        handler({ body: body?.data as z.infer<Body>, query: query?.data as z.infer<Query> }, res);
    };
    return Object.assign(wrapped, { docs });
}