import {
  generateSmartSizeChart,
  type SmartSizeChartInput,
  type SizeAudience,
  type ChartGarmentType
} from '../utils/sizeChart';

export type SizeChartCategory =
  | 'men'
  | 'women'
  | 'kids'
  | 'baby'
  | 'footwear'
  | 'accessories'
  | 'unisex';

export interface GeminiSizeChartInference {
  chartCategory: SizeChartCategory;
  audience: SizeAudience;
  garmentType: ChartGarmentType;
  audienceLabel: string;
  garmentLabel: string;
  chart: string;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  source: 'gemini' | 'local';
}

const MAX_CACHE_ENTRIES = 120;
const inferenceCache = new Map<string, GeminiSizeChartInference>();
const inFlightRequests = new Map<string, Promise<GeminiSizeChartInference>>();

const buildCacheKey = (input: SmartSizeChartInput): string => {
  const sizes = Array.isArray(input.availableSizes)
    ? input.availableSizes.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean).join(',')
    : '';
  return [
    String(input.name || '').trim().toLowerCase(),
    String(input.category || '').trim().toLowerCase(),
    String(input.categoryName || '').trim().toLowerCase(),
    String(input.subcategory || '').trim().toLowerCase(),
    String(input.gender || '').trim().toLowerCase(),
    sizes
  ].join('::');
};

const rememberInference = (key: string, result: GeminiSizeChartInference) => {
  if (inferenceCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = inferenceCache.keys().next().value;
    if (oldestKey) inferenceCache.delete(oldestKey);
  }
  inferenceCache.set(key, result);
};

export const localFallbackInference = (
  input: SmartSizeChartInput,
  reason = 'Inferred locally from product name, category, and subcategory.'
): GeminiSizeChartInference => {
  const smart = generateSmartSizeChart(input);
  const chartCategory: SizeChartCategory =
    smart.garmentType === 'footwear'
      ? 'footwear'
      : smart.garmentType === 'belt' || smart.garmentType === 'headwear' || smart.garmentType === 'socks'
        ? 'accessories'
        : smart.audience;

  return {
    chartCategory,
    audience: smart.audience,
    garmentType: smart.garmentType,
    audienceLabel: smart.audienceLabel,
    garmentLabel: smart.garmentLabel,
    chart: smart.chart,
    confidence: 'medium',
    reason,
    source: 'local'
  };
};

/**
 * Calls the server-side Gemini endpoint (/api/ai-infer-size-chart) to classify the
 * product name & subcategory into the right size chart category and measurement table.
 * Deduplicates concurrent identical queries and caches verified Gemini results.
 */
export const requestGeminiSizeChartInference = async (
  input: SmartSizeChartInput,
  headers: Record<string, string>
): Promise<GeminiSizeChartInference> => {
  const key = buildCacheKey(input);
  const cached = inferenceCache.get(key);
  if (cached) return cached;

  const existingPromise = inFlightRequests.get(key);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<GeminiSizeChartInference> => {
    const response = await fetch('/api/ai-infer-size-chart', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers
      },
      credentials: 'include',
      body: JSON.stringify({
        name: input.name || '',
        category: input.category || '',
        categoryName: input.categoryName || '',
        subcategory: input.subcategory || '',
        gender: input.gender || '',
        availableSizes: Array.isArray(input.availableSizes) ? input.availableSizes : []
      })
    });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok || !data?.inference) {
      throw new Error(data?.error || `Size chart AI request failed (${response.status})`);
    }

    const inference: GeminiSizeChartInference = {
      chartCategory: data.inference.chartCategory,
      audience: data.inference.audience,
      garmentType: data.inference.garmentType,
      audienceLabel: data.inference.audienceLabel,
      garmentLabel: data.inference.garmentLabel,
      chart: String(data.inference.chart || ''),
      confidence: data.inference.confidence || 'high',
      reason: String(data.inference.reason || ''),
      source: 'gemini'
    };

    rememberInference(key, inference);
    return inference;
  })();

  inFlightRequests.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(key);
  }
};

/**
 * Runs Gemini size-chart inference and falls back to the local rule engine if
 * Gemini is unconfigured, rate-limited, or temporarily offline so product creation
 * never blocks.
 */
export const inferSizeChartWithGemini = async (
  input: SmartSizeChartInput,
  headers: Record<string, string>
): Promise<GeminiSizeChartInference> => {
  if (!String(input.name || '').trim() && !String(input.subcategory || '').trim() && !String(input.category || '').trim()) {
    return localFallbackInference(input);
  }

  try {
    return await requestGeminiSizeChartInference(input, headers);
  } catch (err: any) {
    return localFallbackInference(
      input,
      err?.message || 'Fallback to local smart size-chart classification.'
    );
  }
};
