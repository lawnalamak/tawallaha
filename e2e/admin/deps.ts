// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/**
 * The only door from these tests to npm packages. They are taken from the admin package by path:
 * a bare import would be resolved upwards from e2e/ and pick up whatever the repository root has
 * installed, giving a second copy of Playwright next to the one running the tests.
 */
export * from '../../src/portals/admin/node_modules/@playwright/test'
export { default as jsQR } from '../../src/portals/admin/node_modules/jsqr'
export { PNG } from '../../src/portals/admin/node_modules/pngjs'
