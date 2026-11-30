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

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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
  <title>Checkout | Standard Integration</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #f6f6f4;
      color: #18181b;
      margin: 0;
      padding: 48px 20px;
      line-height: 1.5;
    }
    .wrap { max-width: 520px; margin: 0 auto; }
    .card {
      background: #ffffff;
      border: 1px solid #e4e4e7;
      border-radius: 8px;
      padding: 24px 28px;
    }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
      padding-bottom: 14px;
      border-bottom: 1px solid #e4e4e7;
    }
    .env-label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #71717a;
    }
    h1 { margin: 0 0 6px; font-size: 20px; font-weight: 700; }
    .summary {
      background: #f4f4f5;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      padding: 12px 14px;
      margin: 16px 0;
      font-size: 14px;
    }
    .row { display: flex; justify-content: space-between; margin: 4px 0; }
    .total { border-top: 1px solid #d4d4d8; padding-top: 8px; margin-top: 8px; font-weight: 700; }
    .status-line {
      font-size: 13px;
      font-weight: 600;
      padding: 8px 12px;
      border-radius: 6px;
      border: 1px solid #e4e4e7;
      margin-bottom: 14px;
    }
    .status-ok { color: #15803d; border-color: #bbf7d0; background: #ffffff; }
    .status-v1 { color: #3f3f46; border-color: #d4d4d8; background: #ffffff; }
    .status-err { color: #b91c1c; border-color: #fecaca; background: #ffffff; }
    .err-detail { font-size: 13px; color: #b91c1c; margin: 0 0 10px; font-family: ui-monospace, monospace; }
    .note { font-size: 13.5px; color: #52525b; margin: 0 0 16px; }
    button {
      width: 100%;
      background: #18181b;
      color: #ffffff;
      border: 1px solid #18181b;
      padding: 10px 16px;
      border-radius: 6px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #27272a; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head">
        <h1>Order Checkout</h1>
        <span class="env-label">Naive App :${port}</span>
      </div>
      <div class="summary">
        <div class="row"><span>Pro Plan (Annual)</span><span>$120.00</span></div>
        <div class="row"><span>Tax</span><span>$0.00</span></div>
        <div class="row total"><span>Total</span><span>$120.00</span></div>
      </div>
      ${
        hasError
          ? `<div class="status-line status-err">Outage: Flagsmith Unreachable</div>
             <p class="err-detail">${escapeHtml(errorMessage)}</p>
             <p class="note">Remote flag lookup failed with no fallback handler configured.</p>`
          : isV2
          ? `<div class="status-line status-ok">Checkout v2 (One-Click) Active</div>
             <p class="note">Streamlined one-click checkout enabled via Flagsmith feature flag.</p>
             <button type="button">Complete One-Click Purchase</button>`
          : `<div class="status-line status-v1">Legacy Checkout v1 Active</div>
             <p class="note">Standard multi-step checkout form.</p>
             <button type="button">Proceed to Step 2</button>`
      }
    </div>
  </div>
</body>
</html>`;

  res.send(html);
});

app.listen(port, () => {
  console.log(`[checkout-naive] listening on http://localhost:${port}`);
  console.log(`[checkout-naive] Flagsmith Proxy URL: ${flagsmithUrl}`);
});
