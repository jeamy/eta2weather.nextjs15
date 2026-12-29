import EcoCon from "../../../eco";

const DEBUG = process.env.NODE_ENV === 'development';
const DEFAULT_TIMEOUT_MS = 8000;

export class WifiAf83Api {
  private readonly ecoCon: EcoCon;
  private readonly baseUrl: string;
  private readonly all: URLSearchParams;
  private abortControllers: Set<AbortController> = new Set();
  private isDisposed: boolean = false;

  constructor() {
    this.ecoCon = EcoCon.getInstance();
    const config = this.ecoCon.getConfig();

    this.baseUrl = `https://${config.server}/api/v3/device/real_time`;

    // Common params for both endpoints
    const commonParams = {
      mac: config.mac,
      api_key: config.apiKey,
      application_key: config.applicationKey,
      method: 'device/real_time',
      temp_unitid: '1',
      pressure_unitid: '3',
      wind_speed_unitid: '7',
      rainfall_unitid: '12',
      solar_irradiance_unitid: '16'
    };

    this.all = new URLSearchParams({
      ...commonParams,
      call_back: 'all',
    });
  }

  /**
   * Keep the timeout and abort link active until the response body is consumed.
   */
  public async getAllRealtime(
    signal?: AbortSignal,
    timeoutMs: number = DEFAULT_TIMEOUT_MS
  ): Promise<any> {
    if (this.isDisposed) {
      throw new Error('WifiAf83Api instance has been disposed');
    }
    if (signal?.aborted) {
      throw new Error('WiFi API request aborted');
    }

    const controller = new AbortController();
    this.abortControllers.add(controller);
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      let response: Response;
      let text: string | undefined;
      try {
        response = await fetch(`${this.baseUrl}?${this.all}`, { signal: controller.signal });
        if (response.ok) text = await response.text();
      } catch {
        // Never propagate fetch/body errors: they can include the credential-bearing URL.
        if (timedOut) throw new Error('WiFi API request timed out');
        if (controller.signal.aborted) throw new Error('WiFi API request aborted');
        throw new Error('WiFi API request failed');
      }

      if (!response.ok) {
        controller.abort(); // Do not leave an unread error body running.
        throw new Error(`WiFi API HTTP error (status ${response.status})`);
      }
      if (!text?.trim()) throw new Error('Empty response from WiFi API');

      try {
        return JSON.parse(text);
      } catch {
        // A parser error can quote the original response, so omit it as well.
        throw new Error('Invalid JSON response from WiFi API');
      }
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
      this.abortControllers.delete(controller);
    }
  }

  /**
   * Dispose method to clean up resources
   */
  public dispose(): void {
    if (this.isDisposed) {
      return;
    }

    const pendingCount = this.abortControllers.size;

    if (DEBUG && pendingCount > 0) {
      console.log(`[WifiAf83Api] Disposing instance, aborting ${pendingCount} pending requests`);
    }

    // Abort all pending requests
    this.abortControllers.forEach(controller => {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors
      }
    });

    this.abortControllers.clear();
    this.isDisposed = true;
  }

  /**
   * Check if instance is disposed
   */
  public get disposed(): boolean {
    return this.isDisposed;
  }

  /**
   * Get number of pending requests
   */
  public get pendingRequests(): number {
    return this.abortControllers.size;
  }
}

// The reader belongs to the shared refresh, not its first HTTP caller.
export async function fetchRealtimeWifi() {
  const api = new WifiAf83Api();
  try {
    return await api.getAllRealtime();
  } finally {
    api.dispose();
  }
}
