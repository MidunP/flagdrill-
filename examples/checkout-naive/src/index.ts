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
  const start = performance.now();
  let isV2 = false;
  let hasError = false;
  let errorMessage = '';
  let config: { maxItems?: unknown; theme?: unknown } = { maxItems: 10, theme: 'default' };

  try {
    const flags = await flagsmith.getEnvironmentFlags();
    isV2 = flags.isFeatureEnabled('checkout_v2');
    const rawConfig = flags.getFeatureValue('checkout_v2');
    if (typeof rawConfig === 'string') {
      const parsed = JSON.parse(rawConfig) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') config = parsed;
    }
  } catch (err: unknown) {
    hasError = true;
    errorMessage = err instanceof Error ? err.message : String(err);
  }

  const evalMs = Math.round(performance.now() - start);
  const maxItemsText =
    typeof config.maxItems === 'number' || typeof config.maxItems === 'string'
      ? String(config.maxItems)
      : 'invalid';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Checkout | Standard Flag Integration</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Helvetica, Arial, sans-serif;
      background: #f5f5f7;
      color: #1d1d1f;
      margin: 0;
      padding: 48px 20px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 520px; margin: 0 auto; }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
      padding: 0 4px;
    }
    .brand { font-size: 13px; font-weight: 600; color: #1d1d1f; }
    .mode-pill {
      font-size: 11px;
      font-weight: 600;
      color: #6e6e73;
      background: rgba(0, 0, 0, 0.05);
      padding: 3px 10px;
      border-radius: 999px;
    }
    .card {
      background: #ffffff;
      border: 1px solid rgba(0, 0, 0, 0.08);
      border-radius: 16px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04), 0 8px 24px rgba(0, 0, 0, 0.04);
      padding: 26px 28px;
    }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 18px;
    }
    h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
    .port-tag {
      font-family: "SF Mono", ui-monospace, Menlo, monospace;
      font-size: 11.5px;
      color: #6e6e73;
    }
    .summary {
      background: #f9f9fb;
      border: 1px solid rgba(0, 0, 0, 0.06);
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 18px;
      font-size: 13.5px;
    }
    .row { display: flex; justify-content: space-between; margin: 5px 0; color: #424245; }
    .row strong { color: #1d1d1f; font-weight: 600; }
    .total {
      border-top: 1px solid rgba(0, 0, 0, 0.08);
      padding-top: 10px;
      margin-top: 10px;
      font-weight: 600;
      color: #1d1d1f;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12px;
      font-weight: 600;
      padding: 5px 11px;
      border-radius: 999px;
      margin-bottom: 12px;
    }
    .dot { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
    .status-ok { color: #248a3d; background: rgba(36, 138, 61, 0.09); }
    .status-v1 { color: #424245; background: rgba(0, 0, 0, 0.06); }
    .status-err { color: #d70015; background: rgba(215, 0, 21, 0.09); }
    .err-box {
      background: #1c1c1e;
      color: #f5f5f7;
      border-radius: 10px;
      padding: 11px 13px;
      font-family: "SF Mono", ui-monospace, Menlo, monospace;
      font-size: 12px;
      margin: 0 0 12px;
      word-break: break-word;
    }
    .note { font-size: 13.5px; color: #6e6e73; margin: 0 0 18px; }
    .actions { display: flex; gap: 10px; }
    button {
      flex: 1;
      background: #0071e3;
      color: #ffffff;
      border: 0;
      padding: 11px 16px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #0077ed; }
    .btn-secondary {
      background: #e8e8ed;
      color: #1d1d1f;
      flex: 0 0 auto;
    }
    .btn-secondary:hover { background: #dcdce2; }
    .telemetry {
      margin-top: 14px;
      background: #ffffff;
      border: 1px solid rgba(0, 0, 0, 0.08);
      border-radius: 12px;
      padding: 12px 16px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      font-size: 12px;
    }
    .t-label { display: block; font-size: 10.5px; color: #6e6e73; margin-bottom: 2px; }
    .t-val { font-family: "SF Mono", ui-monospace, Menlo, monospace; font-weight: 600; color: #1d1d1f; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <span class="brand">Storefront Checkout</span>
      <span class="mode-pill">Unprotected SDK</span>
    </div>
    <div class="card">
      <div class="head">
        <h1>Order Summary</h1>
        <span class="port-tag">:${port}</span>
      </div>
      <div class="summary">
        <div class="row"><span>Team License (Annual)</span><strong>$120.00</strong></div>
        <div class="row"><span>Remote Seat Limit (maxItems)</span><strong>${escapeHtml(maxItemsText)}</strong></div>
        <div class="row total"><span>Total Due</span><strong>$120.00</strong></div>
      </div>
      ${
        hasError
          ? `<div class="status-pill status-err"><span class="dot"></span>HTTP 500: Flag Evaluation Failed</div>
             <div class="err-box">${escapeHtml(errorMessage)}</div>
             <p class="note">No local evaluation cache, timeout guard, or defaultFlagHandler is configured. Checkout is blocked while Flagsmith is impaired.</p>
             <div class="actions"><button type="button" class="btn-secondary" onclick="location.reload()">Retry Request</button></div>`
          : isV2
          ? `<div class="status-pill status-ok"><span class="dot"></span>Checkout v2 Active</div>
             <p class="note">One-click express flow rendered after a live network call to Flagsmith.</p>
             <div class="actions">
               <button type="button" onclick="this.textContent='Order Confirmed';setTimeout(()=>{this.textContent='Complete Express Order';},2000)">Complete Express Order</button>
               <button type="button" class="btn-secondary" onclick="location.reload()">Refresh</button>
             </div>`
          : `<div class="status-pill status-v1"><span class="dot"></span>Legacy Checkout v1</div>
             <p class="note">Standard multi-step checkout flow.</p>
             <div class="actions">
               <button type="button" onclick="this.textContent='Redirecting...';setTimeout(()=>{this.textContent='Continue to Billing';},2000)">Continue to Billing</button>
               <button type="button" class="btn-secondary" onclick="location.reload()">Refresh</button>
             </div>`
      }
    </div>
    <div class="telemetry">
      <div><span class="t-label">Evaluation Mode</span><span class="t-val">Remote HTTP</span></div>
      <div><span class="t-label">Eval Latency</span><span class="t-val">${evalMs} ms</span></div>
      <div><span class="t-label">Fallback Guard</span><span class="t-val">None</span></div>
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
