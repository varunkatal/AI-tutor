// Server-side helpers for Supabase, using its REST API with plain fetch (no SDK needed).
// These use the SECRET key, which skips Row Level Security, so they live only in /api
// and must never be sent to the browser.

// Reads the Supabase settings from environment variables (.env locally, Vercel settings online).
function settings() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SECRET_KEY || "").trim();
  if (!url || !key) {
    throw new Error("SUPABASE_URL or SUPABASE_SECRET_KEY is missing in .env");
  }
  return { url, key };
}

// Checks a user's login token and returns the user ({ id, email, ... }), or null if it is not valid.
export async function getUserFromToken(token) {
  if (!token) return null;
  const { url, key } = settings();
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return null;
  return response.json();
}

// Reads rows. `query` is a PostgREST query, e.g. "sessions?id=eq.123&select=*".
export async function dbSelect(query) {
  const { url, key } = settings();
  const response = await fetch(`${url}/rest/v1/${query}`, { headers: { apikey: key } });
  return readResult(response, "read " + query.split("?")[0]);
}

// Reads at most one row, or null if there is none.
export async function dbSelectOne(query) {
  const rows = await dbSelect(query);
  return rows[0] || null;
}

// Counts rows matching a query (without downloading them).
export async function dbCount(query) {
  const { url, key } = settings();
  const response = await fetch(`${url}/rest/v1/${query}`, {
    method: "HEAD",
    headers: { apikey: key, Prefer: "count=exact" }
  });
  if (!response.ok) {
    throw new Error(`Database count failed (${response.status})`);
  }
  // The total is at the end of the Content-Range header, e.g. "0-4/5" or "*/0".
  const range = response.headers.get("content-range") || "*/0";
  return Number(range.split("/")[1]) || 0;
}

// Adds one row or a list of rows to a table.
export async function dbInsert(table, rows) {
  const { url, key } = settings();
  const response = await fetch(`${url}/rest/v1/${table}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(rows)
  });
  await readResult(response, "add to " + table);
}

// Adds a row, or replaces it if one with the same primary key already exists.
export async function dbUpsert(table, row) {
  const { url, key } = settings();
  const response = await fetch(`${url}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: key,
      "Content-Type": "application/json",
      Prefer: "return=minimal,resolution=merge-duplicates"
    },
    body: JSON.stringify(row)
  });
  await readResult(response, "save to " + table);
}

// Changes rows that match `filter` (e.g. "id=eq.123") to the given values.
export async function dbUpdate(table, filter, values) {
  const { url, key } = settings();
  const response = await fetch(`${url}/rest/v1/${table}?${filter}`, {
    method: "PATCH",
    headers: { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(values)
  });
  await readResult(response, "update " + table);
}

// Returns the JSON body of a response, or throws an Error saying what failed.
async function readResult(response, action) {
  if (!response.ok) {
    const details = await response.text().catch(() => "");
    throw new Error(`Database could not ${action} (${response.status}): ${details.slice(0, 200)}`);
  }
  if (response.status === 204 || response.headers.get("content-length") === "0") {
    return null;
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
