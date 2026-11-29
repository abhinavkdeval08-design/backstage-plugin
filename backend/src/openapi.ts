import { OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { Router } from 'express';
import { DocumentedHandler } from './route';
import { createRouter } from './router';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface Layer {
    route?: {
        path: string;
        methods: Record<string, boolean>;
        stack: { handle: Partial<DocumentedHandler> }[];
    };
}

/** Builds the OpenAPI document by walking the routes registered on the Express router. */
export function generateOpenApiDocument(version: string, router: Router = createRouter()) {
    const registry = new OpenAPIRegistry();

    for (const layer of router.stack as Layer[]) {
        if (!layer.route) continue;
        const docs = layer.route.stack.map(s => s.handle.docs).find(Boolean);
        if (!docs) {
            throw new Error(`Route ${layer.route.path} has no docs; wrap its handler with validated()`);
        }
        for (const method of Object.keys(layer.route.methods) as Method[]) {
            registry.registerPath({
                method,
                path: layer.route.path,
                description: docs.description,
                request: {
                    ...(docs.body && {
                        body: { required: true, content: { 'application/json': { schema: docs.body } } },
                    }),
                    ...(docs.query && { query: docs.query }),
                },
                responses: Object.fromEntries(
                    Object.entries(docs.responses).map(([status, r]) => [
                        status,
                        {
                            description: r.description,
                            ...(r.schema && { content: { 'application/json': { schema: r.schema } } }),
                        },
                    ]),
                ),
            });
        }
    }

    return new OpenApiGeneratorV3(registry.definitions).generateDocument({
        openapi: '3.0.3',
        info: {
            title: 'runtime-conditions',
            version,
            description: 'Fulfillment API for the Runtime Conditions Backstage plugin.',
            license: { name: 'MIT' },
        },
        servers: [{ url: '/api/runtime-conditions' }],
    });
}