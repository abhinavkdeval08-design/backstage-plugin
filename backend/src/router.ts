import express, { Router } from 'express';
import { validated } from './route';
import { ErrorResponse, FulfillmentQuery, FulfillmentRecord } from './types';

export function createRouter(): Router {
  const router = Router();
  router.use(express.json());

  const fulfillments: FulfillmentRecord[] = [];

  router.post(
    '/fulfillments',
    validated(
      {
        description:
          'Report resources that fulfill a condition in an environment. Additive, never overwrites.',
        body: FulfillmentRecord,
        responses: {
          201: { description: 'Stored fulfillment.', schema: FulfillmentRecord },
          400: { description: 'Invalid request.', schema: ErrorResponse },
        },
      },
      ({ body }, res) => {
        fulfillments.push(body);
        res.status(201).json(body);
      },
    ),
  );

  router.get(
    '/fulfillments',
    validated(
      {
        description: 'List reported fulfillments, optionally filtered.',
        query: FulfillmentQuery,
        responses: {
          200: { description: 'Matching fulfillments.', schema: FulfillmentRecord.array() },
        },
      },
      ({ query }, res) => {
        res.json(
          fulfillments.filter(
            f =>
              (!query.profileName || f.profileName === query.profileName) &&
              (!query.condition || f.condition === query.condition),
          ),
        );
      },
    ),
  );

  return router;
}