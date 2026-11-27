/** TypeScript shapes for the Toxiproxy HTTP control API. */

export interface ProxyConfig {
  name: string;
  /** e.g. "0.0.0.0:8001" */
  listen: string;
  /** e.g. "flagsmith:8000" */
  upstream: string;
  enabled: boolean;
}

/** Attributes differ per toxic type. */
export interface LatencyAttributes {
  latency: number; // ms
  jitter: number;  // ms
}

export type ToxicType = 'latency' | 'slow_close' | 'timeout' | 'bandwidth' | 'slicer';
export type ToxicStream = 'upstream' | 'downstream';

export interface Toxic {
  name: string;
  type: ToxicType;
  stream: ToxicStream;
  /** Fraction 0.0–1.0: probability toxic is applied per connection. */
  toxicity: number;
  attributes: Record<string, number>;
}

export interface ToxicCreateBody {
  name: string;
  type: ToxicType;
  stream: ToxicStream;
  toxicity: number;
  attributes: Record<string, number>;
}
