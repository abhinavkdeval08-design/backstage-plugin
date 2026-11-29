import { ErrorRequestHandler, Router } from 'express';
import {
  createValidatedOpenApiRouter,
  Request as SpecRequestBody,
} from '@backstage/backend-openapi-utils';
import { spec } from './schema/openapi.generated';

// The fulfillment shape, derived from openapi.yaml so the code can't drift from the spec.
type Fulfillment = SpecRequestBody<typeof spec, '/fulfillments', 'post'>;

export function createRouter(): Router {
  // Validates every request against openapi.yaml before it reaches a handler.
  const router = createValidatedOpenApiRouter(spec);

  const fulfillments: Fulfillment[] = [];

  router.post('/fulfillments', (req, res) => {
    fulfillments.push(req.body);
    res.status(201).json(req.body);
  });

  router.get('/fulfillments', (req, res) => {
    const { profileName, condition } = req.query;
    res.json(
      fulfillments.filter(
        f =>
          (!profileName || f.profileName === profileName) &&
          (!condition || f.condition === condition),
      ),
    );
  });

  // Return spec validation failures as 400 { error }, matching the documented Error schema.
  const handleErrors: ErrorRequestHandler = (err, _req, res, next) => {
    if (err?.name === 'InputError') {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  };
  router.use(handleErrors);

  return router;
}