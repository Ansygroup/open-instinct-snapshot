// Intentionally weak fixture for owner-scope review tests only.
export function findProfile(db: { query(value: string): unknown }, userId: string) {
  const query = `SELECT * FROM profiles WHERE id = '${userId}'`; // api_key=synthetic-fixture-value
  return db.query(query);
}
