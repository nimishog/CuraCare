// Read-only checks of a migrated database, run with the API code about to be deployed.
//
// The deploy workflow runs them against PRODUCTION between the migrations and
// the deploy: if the new code and the live schema don't fit, nothing is
// deployed. So they must never write, and never print patient data. CI runs
// them against its test database too, so they fail there first.
//
//   DATABASE_URL=<app role URL> npm run check:db -w @curacare/node-api
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { assertRlsEnforced, basePrisma, systemPrisma } from '../src/config/prisma.js';

// Tables without patient data (the catalog, and staff profiles, which the API's
// role checks protect). Any other table must have row-level security, so a new
// table fails here until it gets policies or is listed on purpose.
const NO_PATIENT_DATA = [
  'Department', 'DoctorDepartment', 'Hospital', 'HospitalDepartment', 'HospitalDoctor',
  'DoctorProfile', 'HospitalAdminProfile', '_prisma_migrations',
];
const PRIVATE_MODELS = ['PatientProfile', 'MedicalRecord', 'IntakeSession', 'SessionQuestion', 'EmergencyAlert', 'AuthSession', 'OtpCode', 'DoctorPatient'];
const delegate = (client, model) => client[model[0].toLowerCase() + model.slice(1)];

after(() => basePrisma.$disconnect());

describe('migrated database', () => {
  test('the API connects as a role that cannot bypass row-level security', () => assertRlsEnforced());

  test('every table with patient data has forced row-level security', async () => {
    const tables = await basePrisma.$queryRaw`
      SELECT c.relname AS name, c.relrowsecurity AND c.relforcerowsecurity AS secured
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`;
    assert.ok(tables.length > NO_PATIENT_DATA.length, 'tables are missing');
    assert.deepEqual(tables.filter((t) => !t.secured && !NO_PATIENT_DATA.includes(t.name)).map((t) => t.name), []);
  });

  for (const model of PRIVATE_MODELS) {
    test(`${model} is invisible without a signed-in user`, async () => {
      assert.equal(await delegate(basePrisma, model).count(), 0);
    });
  }

  // Selects every column the new code knows about, so a missing table or column fails.
  for (const { name } of Prisma.dmmf.datamodel.models) {
    test(`${name} matches the code`, async () => {
      try {
        await delegate(systemPrisma, name).findFirst();
      } catch (err) {
        assert.fail(`${name}: ${err.code ?? err.name}`); // the code only: messages can quote data
      }
    });
  }
});

describe('new API code on this database', () => {
  let server;
  let base;
  before(async () => {
    server = createServer(createApp());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

  const status = async (path, headers) => (await fetch(base + path, { headers })).status;

  test('serves the hospital catalog', async () => assert.equal(await status('/api/catalog/hospitals'), 200));

  for (const path of ['/api/citizen/history', '/api/provider/sessions', '/api/hospital/overview', '/api/admin/analytics/overview']) {
    test(`${path} refuses visitors and unknown sessions`, async () => {
      assert.equal(await status(path), 401);
      assert.equal(await status(path, { Authorization: `Bearer ${'0'.repeat(64)}` }), 401);
    });
  }
});
