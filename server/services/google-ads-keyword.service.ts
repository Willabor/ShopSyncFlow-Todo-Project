/**
 * Google Ads Keyword Planner Service
 *
 * Provides REAL keyword search volume data using official Google Ads API
 * - Real monthly search volumes (not relative 0-100 scale)
 * - Keyword competition levels
 * - Suggested bid prices
 * - No rate limiting issues (10,000 requests/day)
 * - Official Google data
 *
 * Updated to use database-stored OAuth tokens from api_integrations table
 */

import { GoogleAdsApi, Customer } from 'google-ads-api';
import * as geminiService from './gemini-content.service';
import { storage } from '../storage';
import { chooseFocusKeyword, genericSeeds, productDivision, productTypeWords, type ScoredKeyword } from './keyword-selection';

// Client credentials from environment (these don't change)
const clientConfig = {
  client_id: process.env.GOOGLE_ADS_CLIENT_ID!,
  client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET!,
  developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN!,
};

// Check if client credentials are available
const isConfigured = Boolean(
  process.env.GOOGLE_ADS_CLIENT_ID &&
  process.env.GOOGLE_ADS_CLIENT_SECRET &&
  process.env.GOOGLE_ADS_DEVELOPER_TOKEN
);

if (isConfigured) {
  console.log('✓ Google Ads API configured');
} else {
  console.warn('⚠️  Google Ads API not configured - some credentials missing');
}

/**
 * Get Google Ads customer from database-stored integration
 * Dynamically initializes client with latest tokens from database
 * MULTI-TENANT: Requires tenantId for integration lookup
 */
async function getGoogleAdsCustomer(tenantId: string): Promise<Customer> {
  if (!isConfigured) {
    throw new Error('Google Ads API client credentials not configured in environment');
  }

  // Get integration from database - MULTI-TENANT filtered
  const integration = await storage.getApiIntegration(tenantId, 'google_ads');

  if (!integration || !integration.isActive) {
    throw new Error('Google Ads not connected. Please connect your Google Ads account in Settings > Integrations.');
  }

  if (!integration.refreshToken) {
    throw new Error('Google Ads integration missing refresh token. Please reconnect your account.');
  }

  // Get customer config from database
  const config = integration.config as any;
  const customerConfig = {
    customer_id: config?.customerId || process.env.GOOGLE_ADS_CUSTOMER_ID!,
    login_customer_id: config?.loginCustomerId || process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
    refresh_token: integration.refreshToken,
  };

  // Initialize client with database tokens
  const client = new GoogleAdsApi(clientConfig);
  const customer = client.Customer(customerConfig);

  // Update last used timestamp - MULTI-TENANT filtered
  await storage.updateApiIntegrationLastUsed(tenantId, 'google_ads');

  console.log(`✓ Google Ads client initialized from database (Customer: ${customerConfig.customer_id})`);

  return customer;
}

export interface KeywordMetrics {
  keyword: string;
  monthlySearches: number; // Actual monthly search volume
  competition: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNSPECIFIED';
  competitionIndex: number; // 0-100
  lowTopPageBid: number; // In micros (1,000,000 = $1)
  highTopPageBid: number;
  keywordType?: 'short-tail' | 'long-tail' | 'ultra-long-tail'; // Keyword length classification
  /** Planner returned no volume for this keyword: UNKNOWN, not 0 (monthlySearches is then 0) */
  noData?: boolean;
}

export interface KeywordSuggestion {
  original: string;
  variations: ScoredKeyword[];
  recommended: string;
  recommendedScore: number | null; // Monthly search volume; null = no data
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

/**
 * Classify keyword by length for conversion optimization
 * Based on 2025 SEO research:
 * - Short-tail (1-2 words): High traffic, lower conversion
 * - Long-tail (3-4 words): OPTIMAL - 2.5x higher conversion rate
 * - Ultra long-tail (5+ words): Very specific, low search volume
 */
function classifyKeywordType(keyword: string): 'short-tail' | 'long-tail' | 'ultra-long-tail' {
  const wordCount = keyword.trim().split(/\s+/).length;

  if (wordCount <= 2) {
    return 'short-tail';
  } else if (wordCount <= 4) {
    return 'long-tail'; // OPTIMAL for conversion
  } else {
    return 'ultra-long-tail';
  }
}

const COMPETITION_BY_ENUM_VALUE: Record<number, KeywordMetrics['competition']> = {
  2: 'LOW',
  3: 'MEDIUM',
  4: 'HIGH',
};

// int64 fields can arrive as number, numeric string, or Long object depending on decoding.
function toNumber(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === 'object' && typeof (value as any).toNumber === 'function') {
    return (value as any).toNumber();
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toCompetition(value: unknown): KeywordMetrics['competition'] {
  if (typeof value === 'number') return COMPETITION_BY_ENUM_VALUE[value] ?? 'UNSPECIFIED';
  if (value === 'LOW' || value === 'MEDIUM' || value === 'HIGH') return value;
  return 'UNSPECIFIED';
}

/**
 * Normalize one page of GenerateKeywordIdeas output into KeywordMetrics.
 * google-ads-api <= 24 returned the ideas array itself; >= 26 returns the raw
 * GenerateKeywordIdeaResponse ({ results, next_page_token, ... }). Accept both.
 */
export function parseKeywordIdeas(response: unknown): KeywordMetrics[] {
  const ideas: any[] = Array.isArray(response)
    ? response
    : ((response as any)?.results ?? []);

  return ideas.map((idea) => {
    const keyword = idea?.text || '';
    const m = idea?.keyword_idea_metrics ?? {};
    return {
      keyword,
      monthlySearches: toNumber(m.avg_monthly_searches),
      noData: m.avg_monthly_searches == null,
      competition: toCompetition(m.competition),
      competitionIndex: toNumber(m.competition_index),
      lowTopPageBid: toNumber(m.low_top_of_page_bid_micros),
      highTopPageBid: toNumber(m.high_top_of_page_bid_micros),
      keywordType: classifyKeywordType(keyword),
    };
  });
}

/**
 * Get keyword metrics from Google Keyword Planner
 * Returns REAL monthly search volumes and competition data
 * Now uses database-stored tokens instead of environment variables
 * MULTI-TENANT: Requires tenantId for integration lookup
 */
export async function getKeywordMetrics(
  tenantId: string,
  keywords: string[]
): Promise<KeywordMetrics[]> {

  // Get customer dynamically from database - MULTI-TENANT
  const customer = await getGoogleAdsCustomer(tenantId);

  try {
    console.log(`📊 Fetching keyword metrics for ${keywords.length} keywords from Google Ads API...`);

    // Get customer ID from database integration - MULTI-TENANT filtered
    const integration = await storage.getApiIntegration(tenantId, 'google_ads');
    const config = integration?.config as any;
    const customerId = config?.customerId || process.env.GOOGLE_ADS_CUSTOMER_ID!;

    const metrics: KeywordMetrics[] = [];
    let pageToken: string | undefined;
    let pages = 0;

    // google-ads-api >= 26 no longer auto-paginates this call; follow next_page_token.
    do {
      const response: any = await customer.keywordPlanIdeas.generateKeywordIdeas({
        customer_id: customerId,
        language: 'languageConstants/1000', // English (1000 = en)
        geo_target_constants: ['geoTargetConstants/2840'], // United States
        keyword_plan_network: 'GOOGLE_SEARCH', // Google Search only (not display network)
        keyword_seed: {
          keywords,
        },
        ...(pageToken ? { page_token: pageToken } : {}),
      } as any);

      metrics.push(...parseKeywordIdeas(response));
      pageToken = Array.isArray(response) ? undefined : response?.next_page_token || undefined;
      pages++;
    } while (pageToken && pages < 10);

    console.log(`✓ Retrieved metrics for ${metrics.length} keywords`);
    metrics.forEach((m) => {
      console.log(`  - "${m.keyword}": ${m.monthlySearches.toLocaleString()} searches/month, Competition: ${m.competition}`);
    });

    return metrics;

  } catch (error: any) {
    console.error('❌ Google Ads API error:', error.message);

    // Provide helpful error message if token is invalid
    if (error.message?.includes('invalid_grant') || error.message?.includes('invalid_client')) {
      throw new Error('Google Ads authentication failed. Please reconnect your Google Ads account in Settings > Integrations.');
    }

    throw new Error(`Failed to fetch keyword metrics: ${error.message}`);
  }
}

/**
 * Compare keyword variations using Google Ads Keyword Planner
 * Uses Gemini AI to generate variations, then gets REAL search volumes
 * MULTI-TENANT: Requires tenantId for integration lookup
 */
export async function compareKeywordVariations(
  tenantId: string,
  productName: string,
  brand?: string,
  category?: string,
  googleCategory?: { name: string; fullPath: string; gender: string },
  productContext?: {
    description?: string;
    material?: string;
    color?: string;
  }
): Promise<KeywordSuggestion> {

  let variations: string[] = [];

  // Use Gemini AI to generate intelligent keyword variations
  if (brand && geminiService.isGeminiAvailable()) {
    try {
      console.log(`🤖 Using Gemini AI to generate keyword variations for "${productName}"...`);

      variations = await geminiService.generateKeywordVariationsForTrends({
        productName,
        brand,
        category,
        googleCategory,
        description: productContext?.description,
        material: productContext?.material,
        color: productContext?.color
      });

      console.log(`✓ Gemini generated ${variations.length} keyword variations`);
      variations.forEach((v, i) => console.log(`  ${i + 1}. ${v}`));

    } catch (error) {
      console.error('❌ Gemini AI failed, using fallback variations:', error);
      variations = generateFallbackVariations(productName, brand, category);
    }
  } else {
    variations = generateFallbackVariations(productName, brand, category);
  }

  // Non-brand terms built from the product name ("boys jeans", "stacked jeans"),
  // so a branded long-tail with 0 searches is not the only thing tested (C7).
  const colorWords = productContext?.color ? productContext.color.split(/[\s/]+/) : [];
  const seeds = Array.from(new Set([...variations, ...genericSeeds(productName, brand, colorWords)]));

  // Get real search volumes from Google Ads API - MULTI-TENANT
  const metrics = await getKeywordMetrics(tenantId, seeds);

  // Only the tested keywords are candidates; Planner's extra ideas are used only to
  // spot folded close variants (thrds = threads). Rules: see keyword-selection.ts (C6).
  const choice = chooseFocusKeyword(seeds, metrics, {
    brand,
    typeWords: productTypeWords(productName, category, googleCategory?.name),
    division: productDivision(productName, googleCategory?.gender),
  });

  console.log(
    `✓ Focus keyword: "${choice.recommended}" (${choice.recommendedScore === null ? 'no data' : choice.recommendedScore.toLocaleString() + ' monthly searches'}, ${choice.confidence})`,
  );

  return {
    original: category
      ? `${brand || ''} ${productName} (${category})`.trim()
      : brand
        ? `${brand} ${productName}`
        : productName,
    variations: choice.variations,
    recommended: choice.recommended,
    recommendedScore: choice.recommendedScore,
    confidence: choice.confidence,
    reason: choice.reason,
  };
}

/**
 * Generate fallback keyword variations if Gemini AI is unavailable
 */
function generateFallbackVariations(productName: string, brand?: string, category?: string): string[] {
  const variations: string[] = [];
  const categoryTerm = category || productName;

  if (!brand) {
    variations.push(`Men's ${categoryTerm}`);
    variations.push(`${categoryTerm} for Men`);
    variations.push(categoryTerm);
  } else {
    variations.push(`${brand} ${categoryTerm}`);
    variations.push(`${brand} Men's ${categoryTerm}`);
    variations.push(`${brand} ${productName}`);
    variations.push(`Men's ${brand} ${categoryTerm}`);
    variations.push(`${brand} ${categoryTerm} for Men`);

    if (category) {
      variations.push(`${brand} ${productName} ${categoryTerm}`);
      variations.push(`Men's ${brand} ${productName}`);
    }

    variations.push(`${productName} ${brand}`);
    variations.push(`${brand} Mens ${categoryTerm}`);
    variations.push(`Mens ${brand} ${categoryTerm}`);
  }

  return variations.slice(0, 10);
}

/**
 * Suggest optimal focus keyword based on Google Ads data
 */
export async function suggestFocusKeyword(
  tenantId: string,
  productName: string,
  brand?: string,
  category?: string,
  googleCategory?: { name: string; fullPath: string; gender: string },
  productContext?: { description?: string; material?: string; color?: string }
): Promise<{ focusKeyword: string; confidence: 'high' | 'medium' | 'low'; reasoning: string }> {

  try {
    // Get keyword comparison with real search volumes - MULTI-TENANT
    const comparison = await compareKeywordVariations(
      tenantId,
      productName,
      brand,
      category,
      googleCategory,
      productContext
    );

    const reasoning =
      comparison.recommendedScore !== null
        ? `Google Keyword Planner: "${comparison.recommended}" has ${comparison.recommendedScore.toLocaleString()} monthly searches. ${comparison.reason}`
        : comparison.reason;

    return {
      focusKeyword: comparison.recommended,
      confidence: comparison.confidence,
      reasoning,
    };

  } catch (error: any) {
    console.error('Error suggesting focus keyword:', error);

    // Fallback
    const fallback = brand
      ? `${brand} ${category || productName}`
      : `Men's ${category || productName}`;

    return {
      focusKeyword: fallback,
      confidence: 'low',
      reasoning: brand
        ? `Using branded format (${brand} + Category/Product) for authorized retailer SEO. Google Ads API unavailable: ${error.message}`
        : 'Brand name recommended for optimal results as an authorized retailer.'
    };
  }
}

/**
 * Check if Google Ads API is available
 * Now checks database for active integration instead of static initialization
 * MULTI-TENANT: Requires tenantId for integration lookup
 */
export async function isGoogleAdsAvailable(tenantId: string): Promise<boolean> {
  if (!isConfigured) {
    return false;
  }

  try {
    // MULTI-TENANT: Check integration for this tenant
    const integration = await storage.getApiIntegration(tenantId, 'google_ads');
    return integration !== undefined && integration.isActive && integration.refreshToken !== null;
  } catch (error) {
    console.error('Error checking Google Ads availability:', error);
    return false;
  }
}
