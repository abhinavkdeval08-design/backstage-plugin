// Turns src/schema/openapi.yaml into a typed TS module for createValidatedOpenApiRouter.
const fs = require('fs');
const path = require('path');
const { parse } = require('yaml');

const root = path.resolve(__dirname, '..');
const spec = parse(fs.readFileSync(path.join(root, 'src/schema/openapi.yaml'), 'utf8'));

const out = `// THIS FILE IS GENERATED from openapi.yaml by scripts/generate-openapi.js. Do not edit.
export const spec = ${JSON.stringify(spec, null, 2)} as const;
`;

fs.writeFileSync(path.join(root, 'src/schema/openapi.generated.ts'), out);