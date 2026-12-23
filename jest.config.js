module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // Jest cannot load the ES module builds that the app bundles. jsdom tests would otherwise
  // get the browser build of `yaml`, which is one.
  moduleNameMapper: {
    '^react-use/esm/(.*)$': 'react-use/lib/$1',
    '^yaml$': '<rootDir>/node_modules/yaml/dist/index.js',
  },
};
