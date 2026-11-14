// Shared helper for the admin scripts (owner: WP-E). Reads the base URL and token from the environment.
//   ADMIN_BASE_URL  e.g. http://127.0.0.1:8787   (no default: pass it explicitly)
//   ADMIN_TOKEN     the bearer token (never printed)

export function config() {
  const base = process.env.ADMIN_BASE_URL;
  const token = process.env.ADMIN_TOKEN;
  if (!base || !token) {
    console.error('Set ADMIN_BASE_URL and ADMIN_TOKEN in the environment.');
    process.exit(2);
  }
  return { base: base.replace(/\/+$/, ''), token };
}

export async function adminRequest(path, init = {}) {
  const { base, token } = config();
  const res = await globalThis.fetch(`${base}/api/admin${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
  });
  return res;
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

export async function failIfNotOk(res) {
  if (res.ok) return;
  const text = await res.text();
  let code = '';
  try {
    code = JSON.parse(text)?.error?.code ?? '';
  } catch {
    /* not JSON */
  }
  console.error(`HTTP ${res.status} ${code}`.trim());
  process.exit(1);
}
