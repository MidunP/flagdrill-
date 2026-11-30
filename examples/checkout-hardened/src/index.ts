import express from 'express';
import { Flagsmith, DefaultFlag } from '@flagsmith/nodejs';
import dotenv from 'dotenv';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Load root .env if present (Docker Compose passes env vars directly)
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '../../../.env') });

const app = express();
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4002;
const flagsmithUrl = process.env.FLAGSMITH_PROXY_URL || 'http://localhost:8001/api/v1/';

// ─── Schema Validation for Remote Config ────────────────────────────────────
// Hardened: guarantees valid typed configuration even if Flagsmith serves malformed data
const CheckoutConfigSchema = z.object({
  maxItems: z.number().int().min(1).max(100),
  theme: z.enum(['default', 'light', 'dark']),
}).strict();

type CheckoutConfig = z.infer<typeof CheckoutConfigSchema>;

const SAFE_FALLBACK_CONFIG: CheckoutConfig = {
  maxItems: 1,
  theme: 'default',
};

function escapeHtml(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : String(raw ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── Hardened Flagsmith Client ──────────────────────────────────────────────
// Best practices implemented:
// 1. enableLocalEvaluation: true evaluates flags in-memory in < 1ms
// 2. defaultFlagHandler: returns safe DefaultFlag instead of throwing
// 3. requestTimeoutSeconds: 1, retries: 1, requestRetryDelayMilliseconds: 100
//    ensures fast fallback even on startup outage when no cache exists yet
// 4. environmentRefreshIntervalSeconds: 5 polls in background, decoupling user traffic
const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY || '',
  apiUrl: flagsmithUrl,
  enableLocalEvaluation: true,
  environmentRefreshIntervalSeconds: 5,
  requestTimeoutSeconds: 1,
  retries: 1,
  requestRetryDelayMilliseconds: 100,
  defaultFlagHandler: (_featureName: string) =>
    new DefaultFlag(JSON.stringify(SAFE_FALLBACK_CONFIG), false),
});

app.use(express.json());

/**
 * Safely parses and validates remote config.
 * Returns { valid: false, config: SAFE_FALLBACK_CONFIG } on malformed JSON or wrong types.
 */
function parseCheckoutConfig(raw: unknown): { valid: boolean; config: CheckoutConfig } {
  if (typeof raw !== 'string') {
    return { valid: false, config: SAFE_FALLBACK_CONFIG };
  }
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = CheckoutConfigSchema.safeParse(json);
    if (!parsed.success) {
      return { valid: false, config: SAFE_FALLBACK_CONFIG };
    }
    return { valid: true, config: parsed.data };
  } catch {
    return { valid: false, config: SAFE_FALLBACK_CONFIG };
  }
}

// ─── Healthcheck ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'checkout-hardened' });
});

// ─── Probe Endpoint: /api/checkout/status ────────────────────────────────────
app.get('/api/checkout/status', async (_req, res) => {
  try {
    const flags = await flagsmith.getEnvironmentFlags();
    const flag = flags.getFlag('checkout_v2');
    const isDefault = flag?.isDefault === true;
    const enabled = flags.isFeatureEnabled('checkout_v2');
    const rawVal = flags.getFeatureValue('checkout_v2');
    const parsed = parseCheckoutConfig(rawVal);

    // BUG-02 fix: distinguish remote synced flag from SDK default fallback
    const source = isDefault
      ? 'default-fallback'
      : !parsed.valid
      ? 'malformed-fallback'
      : 'remote-synced';

    const safeEnabled = enabled && parsed.valid && !isDefault;

    res.json({
      checkoutV2Enabled: safeEnabled,
      config: isDefault || !parsed.valid ? SAFE_FALLBACK_CONFIG : parsed.config,
      source,
    });
  } catch {
    // Even if Flagsmith fails completely, serve safe fallback with HTTP 200
    res.json({
      checkoutV2Enabled: false,
      config: SAFE_FALLBACK_CONFIG,
      source: 'offline-fallback',
    });
  }
});

// ─── Web UI: / ───────────────────────────────────────────────────────────────
app.get('/', async (_req, res) => {
  const start = performance.now();
  let isV2 = false;
  let config: CheckoutConfig = SAFE_FALLBACK_CONFIG;
  let source: 'remote-synced' | 'default-fallback' | 'malformed-fallback' | 'offline-fallback' = 'offline-fallback';
  let usedFallback = false;

  try {
    const flags = await flagsmith.getEnvironmentFlags();
    const flag = flags.getFlag('checkout_v2');
    const isDefault = flag?.isDefault === true;
    const enabled = flags.isFeatureEnabled('checkout_v2');
    const parsed = parseCheckoutConfig(flags.getFeatureValue('checkout_v2'));

    if (isDefault) {
      source = 'default-fallback';
      isV2 = false;
      config = SAFE_FALLBACK_CONFIG;
      usedFallback = true;
    } else if (!parsed.valid) {
      source = 'malformed-fallback';
      isV2 = false;
      config = SAFE_FALLBACK_CONFIG;
      usedFallback = true;
    } else {
      source = 'remote-synced';
      isV2 = enabled;
      config = parsed.config;
      usedFallback = false;
    }
  } catch {
    source = 'offline-fallback';
    isV2 = false;
    config = SAFE_FALLBACK_CONFIG;
    usedFallback = true;
  }

  const evalMs = Math.round(performance.now() - start);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Checkout | Resilient Flag Integration</title>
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
      color: #248a3d;
      background: rgba(36, 138, 61, 0.09);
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
    .status-fallback { color: #b25000; background: rgba(178, 80, 0, 0.09); }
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
      <span class="mode-pill">FlagDrill Hardened SDK</span>
    </div>
    <div class="card">
      <div class="head">
        <h1>Order Summary</h1>
        <span class="port-tag">:${port}</span>
      </div>
      <div class="summary">
        <div class="row"><span>Team License (Annual)</span><strong>$120.00</strong></div>
        <div class="row"><span>Validated Seat Limit (maxItems)</span><strong>${config.maxItems}</strong></div>
        <div class="row total"><span>Total Due</span><strong>$120.00</strong></div>
      </div>
      ${
        isV2
          ? `<div class="status-pill status-ok"><span class="dot"></span>Checkout v2 Active</div>
             <p class="note">One-click express checkout evaluated in-memory via Flagsmith local evaluation and Zod schema validation.</p>
             <div class="actions">
               <button type="button" onclick="this.textContent='Order Confirmed';setTimeout(()=>{this.textContent='Complete Express Order';},2000)">Complete Express Order</button>
               <button type="button" class="btn-secondary" onclick="location.reload()">Refresh</button>
             </div>`
          : `<div class="status-pill status-fallback"><span class="dot"></span>${usedFallback ? 'Safe Fallback Active (Checkout v1)' : 'Checkout v1 Active'}</div>
             <p class="note">Graceful fallback served with zero downtime using DefaultFlag and validated fallback bounds.</p>
             <div class="actions">
               <button type="button" onclick="this.textContent='Redirecting...';setTimeout(()=>{this.textContent='Continue to Billing';},2000)">Continue to Billing</button>
               <button type="button" class="btn-secondary" onclick="location.reload()">Refresh</button>
             </div>`
      }
    </div>
    <div class="telemetry">
      <div><span class="t-label">Evaluation Mode</span><span class="t-val">Local Memory</span></div>
      <div><span class="t-label">Eval Latency</span><span class="t-val">${evalMs} ms</span></div>
      <div><span class="t-label">Flag Source</span><span class="t-val">${escapeHtml(source)}</span></div>
    </div>
  </div>
</body>
</html>`;

  res.send(html);
});

app.listen(port, () => {
  console.log(`[checkout-hardened] listening on http://localhost:${port}`);
  console.log(`[checkout-hardened] Flagsmith Proxy URL: ${flagsmithUrl}`);
  console.log(`[checkout-hardened] Local evaluation active (interval: 5s, timeout: 1s, retries: 1)`);
});
