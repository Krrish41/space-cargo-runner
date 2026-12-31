/** Addresses used by the tests only. Every port here belongs to this project (see docs/testing.md). */
const SERVER = 'postgresql://postgres:test@127.0.0.1:55439';

export const API_DATABASE_URL = `${SERVER}/scr_test`;
export const E2E_DATABASE_URL = `${SERVER}/scr_e2e_test`;
export const MEASURE_DATABASE_URL = `${SERVER}/scr_measure_test`;

export const MEASURE_BACKEND_PORT = 3192;
export const E2E_BACKEND_PORT = 3191;
export const E2E_SITE_PORT = 5192;
export const E2E_CHAIN_PORT = 8591;

export const E2E_BACKEND_URL = `http://127.0.0.1:${E2E_BACKEND_PORT}`;
export const E2E_SITE_URL = `http://127.0.0.1:${E2E_SITE_PORT}/space-cargo-runner/`;
export const E2E_ADMIN_PASSWORD = 'e2e-admin-password';
