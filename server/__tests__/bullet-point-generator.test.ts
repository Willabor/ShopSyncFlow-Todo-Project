import { describe, it, expect, vi } from 'vitest';
import { generateBulletPoints, generateWithRules, buildPrompt, cleanBullet, MAX_ATTEMPTS } from '../services/bullet-point-generator.service';

const req = {
  title: 'Smoke Rise Men Unbroken Tee - Black', vendor: 'Smoke Rise', focusKeyword: 'smoke rise tee', count: 3,
  description: '<p>A relaxed crew-neck tee with a soft hand feel.</p><p>Tonal stitching. Wear it with denim or joggers.</p>',
};
const good = [
  'Smoke Rise Tee: A relaxed crew-neck tee with a soft hand feel for everyday wear',
  'Clean Finish: Tonal stitching keeps the look sharp after many wears',
  'Easy Styling: Pairs with denim or joggers for a casual look',
];
const tooLong = 'Long Story: ' + 'word '.repeat(40).trim() + '.';
const reply = (arr: string[]) => JSON.stringify(arr);

describe('bullet point generator (#22)', () => {
  it('returns bullets that pass on the first attempt', async () => {
    const complete = vi.fn().mockResolvedValue(reply(good));
    const result = await generateWithRules(req, complete);
    expect(result).toEqual({ success: true, bulletPoints: good });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('never cuts a long bullet: it asks again, telling the model what was wrong', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(reply([good[0], tooLong, good[1]]))
      .mockResolvedValueOnce(reply([good[2]]));
    const result = await generateWithRules(req, complete);
    expect(result.bulletPoints).toEqual([good[0], good[1], good[2]]);
    expect(result.bulletPoints!.some((b) => b.endsWith('...'))).toBe(false);
    const secondPrompt = complete.mock.calls[1][0] as string;
    expect(secondPrompt).toContain('Write 1 bullet point(s)');
    expect(secondPrompt).toMatch(/too long \(\d+ > 150 characters\)/);
    expect(secondPrompt).toContain('ALREADY WRITTEN');
  });

  it('rejects the old caps/promo style and regenerates', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(reply(['PREMIUM QUALITY - Crafted for an exclusive fit.', ...good.slice(1)]))
      .mockResolvedValueOnce(reply([good[0]]));
    const result = await generateWithRules(req, complete);
    expect(result.bulletPoints).toHaveLength(3);
    expect(result.bulletPoints).not.toContain('PREMIUM QUALITY - Crafted for an exclusive fit.');
  });

  it(`stops after ${MAX_ATTEMPTS} attempts and returns what passed, with a warning`, async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(reply([good[0], tooLong, tooLong]))
      .mockResolvedValue(reply([tooLong]));
    const result = await generateWithRules(req, complete);
    expect(complete).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(result).toMatchObject({ success: true, bulletPoints: [good[0]], warning: expect.stringContaining('Only 1 of 3') });
  });

  it('fails cleanly when nothing passes', async () => {
    const complete = vi.fn().mockResolvedValue(reply([tooLong]));
    const result = await generateWithRules(req, complete);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/could not write bullet points/);
  });

  it('a supplied model (the OpenRouter fallback) goes through the same rules', async () => {
    const complete = vi.fn().mockResolvedValue(reply(['PREMIUM STYLE - Exclusive.', ...good]));
    const result = await generateBulletPoints(req, complete);
    expect(result.bulletPoints).toEqual(good);
  });

  it('the prompt states the approved rules and no longer asks for caps headers or power words', () => {
    const p = buildPrompt(req, 5);
    expect(p).toContain('MAXIMUM 150 characters');
    expect(p).toContain('Title Case');
    expect(p).not.toMatch(/HEADER IN ALL CAPS|power words|30-day|SATISFACTION GUARANTEED -/);
    expect(p).toContain('"100 percent cotton"');
  });

  it('rejects filler: a header that is only the brand, or "Authentic [brand] streetwear"', async () => {
    const filler = ['Smoke Rise: A relaxed tee for everyday wear', 'Brand Pride: Authentic Smoke Rise streetwear', 'Brand Story: Part of the Smoke Rise lineup'];
    const complete = vi.fn()
      .mockResolvedValueOnce(reply([...filler, good[0]]))
      .mockResolvedValueOnce(reply(good.slice(1)));
    const result = await generateWithRules(req, complete);
    expect(result.bulletPoints).toEqual(good);
    const secondPrompt = complete.mock.calls[1][0] as string;
    expect(secondPrompt).toContain('header is only the brand name');
    expect(secondPrompt).toContain('says nothing beyond the brand name');
  });

  it('rejects a bullet that adds a fact the product information does not hold, and says which', async () => {
    const invented = 'Stretch Comfort: Cotton spandex blend with 4 pockets';
    const complete = vi.fn()
      .mockResolvedValueOnce(reply([invented, good[0], good[1]]))
      .mockResolvedValueOnce(reply([good[2]]));
    const result = await generateWithRules(req, complete);
    expect(result.bulletPoints).toEqual([good[0], good[1], good[2]]);
    const second = complete.mock.calls[1][0] as string;
    for (const fact of ['"4"', '"cotton"', '"spandex"', '"stretch"', '"pocket"']) expect(second).toContain(`adds ${fact}, which the product information does not say`);
  });

  it('no description: invented points are rejected, it returns fewer with the warning and never pads', async () => {
    const bare = { title: 'Smoke Rise Men Unbroken Tee - Black', vendor: 'Smoke Rise', count: 3 };
    const complete = vi.fn().mockResolvedValue(reply([
      'Unbroken Graphic: The Smoke Rise Unbroken tee in black',
      'Soft Cotton: Breathable cotton for warm days',
      'Relaxed Fit: Loose through the body',
    ]));
    const result = await generateWithRules(bare, complete);
    expect(complete).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(result).toMatchObject({ success: true, bulletPoints: ['Unbroken Graphic: The Smoke Rise Unbroken tee in black'], warning: expect.stringContaining('Only 1 of 3') });
    expect(buildPrompt(bare, 3)).toContain('- Description: None');
  });

  it('the whole description is the source: a fact after the old 400-character cut is usable', async () => {
    const long = { ...req, description: 'Soft tee. '.repeat(60) + 'Double-needle hem.' };
    expect(buildPrompt(long, 3)).toContain('Double-needle hem.');
    const complete = vi.fn().mockResolvedValue(reply(['Hem Detail: A double-needle hem on a soft tee']));
    const result = await generateWithRules({ ...long, count: 1 }, complete);
    expect(result.bulletPoints).toEqual(['Hem Detail: A double-needle hem on a soft tee']);
  });

  it('drops a trailing period (Amazon style), keeps periods inside the text', () => {
    expect(cleanBullet(' "Camo 2.0 Print: A bold camouflage look." ')).toBe('Camo 2.0 Print: A bold camouflage look');
    expect(cleanBullet('Easy Fit: Sizes XS to 3XL')).toBe('Easy Fit: Sizes XS to 3XL');
  });

  it('straightens curly marks and the en dash', () => {
    expect(cleanBullet('Heavy Cotton: The tee’s “boxy” cut in sizes 8–16')).toBe(`Heavy Cotton: The tee's "boxy" cut in sizes 8-16`);
    expect(cleanBullet('“Quoted Header: wrapped in curly quotes”')).toBe('Quoted Header: wrapped in curly quotes');
  });
});
