import { describe, it, expect, vi } from 'vitest';

vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/gemini-content.service', () => ({}));

import { parseKeywordIdeas } from '../services/google-ads-keyword.service';

const fakeLong = (n: number) => ({ low: n, high: 0, unsigned: false, toNumber: () => n });

describe('parseKeywordIdeas', () => {
  it('reads the google-ads-api v26 response object ({ results })', () => {
    const response = {
      results: [
        {
          text: 'slim fit jeans',
          keyword_idea_metrics: {
            avg_monthly_searches: '12100',
            competition: 'HIGH',
            competition_index: '87',
            low_top_of_page_bid_micros: '450000',
            high_top_of_page_bid_micros: '1900000',
          },
        },
      ],
      next_page_token: '',
      total_size: 1,
    };

    expect(parseKeywordIdeas(response)).toEqual([
      {
        keyword: 'slim fit jeans',
        monthlySearches: 12100,
        noData: false,
        competition: 'HIGH',
        competitionIndex: 87,
        lowTopPageBid: 450000,
        highTopPageBid: 1900000,
        keywordType: 'long-tail',
      },
    ]);
  });

  it('still reads the pre-v26 bare array of ideas', () => {
    const response = [
      { text: 'mens stacked denim jeans', keyword_idea_metrics: { avg_monthly_searches: 880, competition: 'LOW' } },
    ];
    const [m] = parseKeywordIdeas(response);
    expect(m.keyword).toBe('mens stacked denim jeans');
    expect(m.monthlySearches).toBe(880);
    expect(m.competition).toBe('LOW');
    expect(m.keywordType).toBe('long-tail');
  });

  it('normalizes numeric enums and Long int64 values', () => {
    const [m] = parseKeywordIdeas({
      results: [
        {
          text: 'denim',
          keyword_idea_metrics: {
            avg_monthly_searches: fakeLong(5000),
            competition: 3,
            competition_index: 42,
            low_top_of_page_bid_micros: fakeLong(100000),
            high_top_of_page_bid_micros: fakeLong(300000),
          },
        },
      ],
    });
    expect(m).toMatchObject({
      monthlySearches: 5000,
      competition: 'MEDIUM',
      competitionIndex: 42,
      lowTopPageBid: 100000,
      highTopPageBid: 300000,
    });
  });

  it('maps unknown competition values and missing metrics to safe defaults', () => {
    const ideas = parseKeywordIdeas({
      results: [
        { text: 'a', keyword_idea_metrics: { competition: 'UNKNOWN' } },
        { text: 'b', keyword_idea_metrics: { competition: 1 } },
        { text: 'c' },
      ],
    });
    expect(ideas.map((i) => i.competition)).toEqual(['UNSPECIFIED', 'UNSPECIFIED', 'UNSPECIFIED']);
    expect(ideas.every((i) => i.monthlySearches === 0 && i.competitionIndex === 0)).toBe(true);
  });

  it('returns an empty list for empty or missing results', () => {
    expect(parseKeywordIdeas({})).toEqual([]);
    expect(parseKeywordIdeas({ results: null })).toEqual([]);
    expect(parseKeywordIdeas(undefined)).toEqual([]);
  });
});

describe('parseKeywordIdeas noData (C6)', () => {
  it('marks a missing avg_monthly_searches as noData, a real 0 as known', () => {
    const [a, b] = parseKeywordIdeas({
      results: [
        { text: 'boys stacked jeans', keyword_idea_metrics: { competition: 2 } },
        { text: 'thrds jeans', keyword_idea_metrics: { avg_monthly_searches: 0 } },
      ],
    });
    expect(a.noData).toBe(true);
    expect(b.noData).toBe(false);
    expect(b.monthlySearches).toBe(0);
  });
});
