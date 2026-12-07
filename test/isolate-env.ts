// Spec files share worker processes: give each one a pristine environment.
const snapshot = { ...process.env };

afterAll(() => {
  for (const key of Object.keys(process.env)) if (!(key in snapshot)) delete process.env[key];
  Object.assign(process.env, snapshot);
});
