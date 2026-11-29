// Writes dist/openapi.yaml from the routes registered on the compiled router.
// Run via `npm run openapi:generate [version]`, which builds first.
const fs = require('fs');
const path = require('path');
const { stringify } = require('yaml');
const { generateOpenApiDocument } = require('../dist/openapi');

const version = process.argv[2] || require('../package.json').version;
const out = path.resolve(__dirname, '../dist/openapi.yaml');
fs.writeFileSync(out, stringify(generateOpenApiDocument(version)));
console.log(`Wrote ${out}`);