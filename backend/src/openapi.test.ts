import express, { Router } from 'express';
import { generateOpenApiDocument } from './openapi';
import { validated } from './route';

describe('generateOpenApiDocument', () => {
    it('documents every route registered on the router', () => {
        const doc = generateOpenApiDocument('test');
        expect(Object.keys(doc.paths ?? {})).toEqual(['/fulfillments']);
        expect(Object.keys(doc.paths?.['/fulfillments'] ?? {}).sort()).toEqual(['get', 'post']);
        expect(Object.keys(doc.components?.schemas ?? {})).toContain('FulfillmentRecord');
    });

    it('fails when a route is registered without validated()', () => {
        const router = Router();
        router.get(
            '/documented',
            validated({ description: 'ok', responses: { 200: { description: 'ok' } } }, (_i, res) =>
                res.end(),
            ),
        );
        router.get('/undocumented', (_req: express.Request, res: express.Response) => res.end());
        expect(() => generateOpenApiDocument('test', router)).toThrow('/undocumented');
    });
});