import express from 'express';
import { Flagsmith } from '@flagsmith/nodejs';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Load root .env if present
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '../../../.env') });

const app = express();
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4001;

// ─── Naive Flagsmith Configuration ──────────────────────────────────────────
// Common real-world mistakes:
// 1. Remote evaluation on every request (enableLocalEvaluation is false/unset)
// 2. No defaultFlagHandler (crashes or throws when flags unavailable)
// 3. No request timeout or AbortSignal
// 4. Unvalidated JSON.parse() on remote config value
const flagsmithUrl = process.env.FLAGSMITH_PROXY_URL || 'http://localhost:8001/api/v1/';
const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY || process.env.FLAGSMITH_ENV_KEY || '',
  apiUrl: flagsmithUrl,
});

app.use(express.json());

// ─── Healthcheck ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'checkout-naive' });
});

// ─── Probe Endpoint: /api/checkout/status ────────────────────────────────────
app.get('/api/checkout/status', async (_req, res) => {
  try {
    // Naive: makes a remote HTTP request to Flagsmith for every incoming user request
    const flags = await flagsmith.getEnvironmentFlags();
    const enabled = flags.isFeatureEnabled('checkout_v2');
    const rawConfig = flags.getFeatureValue('checkout_v2');
    
    // Naive: unvalidated parsing; throws if remote config is malformed or invalid
    const config = typeof rawConfig === 'string' ? JSON.parse(rawConfig) : rawConfig;

    res.json({
      checkoutV2Enabled: enabled,
      config,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    // Naive mistake: 500 internal server error when flag service has an outage
    res.status(500).json({
      error: 'Feature flag evaluation failed',
      message,
    });
  }
});

// ─── Web UI: / ───────────────────────────────────────────────────────────────
app.get('/', async (_req, res) => {
  let isV2 = false;
  let hasError = false;
  let errorMessage = '';

  try {
    const flags = await flagsmith.getEnvironmentFlags();
    isV2 = flags.isFeatureEnabled('checkout_v2');
  } catch (err: unknown) {
    hasError = true;
    errorMessage = err instanceof Error ? err.message : String(err);
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Checkout (Naive App)</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 600px; margin: 40px auto; padding: 20px; line-height: 1.6; }
    .card { border: 1px solid #e1e4e8; border-radius: 8px; padding: 24px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
    .tag { display: inline-block; padding: 4px 8px; font-size: 12px; font-weight: bold; border-radius: 4px; margin-bottom: 12px; }
    .tag-naive { background: #ffeef0; color: #b31d28; }
    .status-badge { display: inline-block; padding: 6px 12px; border-radius: 20px; font-weight: bold; }
    .badge-v2 { background: #dcffe4; color: #1a7f37; }
    .badge-v1 { background: #f6f8fa; color: #57606a; }
    .badge-error { background: #ffebe9; color: #cf222e; }
    button { background: #0969da; color: white; border: none; padding: 10px 20px; border-radius: 6px; font-size: 15px; cursor: pointer; }
    button:hover { background: #085cc0; }
  </style>
</head>
<body>
  <div class="card">
    <span class="tag tag-naive">NAIVE IMPLEMENTATION (PORT ${port})</span>
    <h2>🛒 Store Checkout</h2>
    ${
      hasError
        ? `<div class="status-badge badge-error">❌ Outage: Flagsmith Unreachable</div>
           <p style="color: #cf222e;"><strong>Error:</strong> ${errorMessage}</p>
           <p>The naive app cannot render checkout when Flagsmith is down.</p>`
        : isV2
        ? `<div class="status-badge badge-v2">✨ Checkout v2 (One-Click) Active</div>
           <p>Modern streamlined checkout flow enabled via Flagsmith feature toggle.</p>
           <button>Complete One-Click Purchase</button>`
        : `<div class="status-badge badge-v1">📦 Legacy Checkout v1 Active</div>
           <p>Standard multi-step checkout form.</p>
           <button>Proceed to Step 2</button>`
    }
  </div>
</body>
</html>`;

  res.send(html);
});

app.listen(port, () => {
  console.log(`[checkout-naive] listening on http://localhost:${port}`);
  console.log(`[checkout-naive] Flagsmith Proxy URL: ${flagsmithUrl}`);
});
