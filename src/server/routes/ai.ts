// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { resolveCategories } from '../../data/categories.ts';
import { SizeAudience, ChartGarmentType, buildChartForClassification } from '../../utils/sizeChart.ts';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

import type { AiRoutesDeps } from '../routeTypes.ts';
export type { AiRoutesDeps };

export function registerAiRoutes(app: any, deps: AiRoutesDeps): void {
  const { requireSignedIn, checkAIRateLimit, parseAndValidateImage, requireRole, shared } = deps;

  const GEMINI_TEXT_MODELS = [
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite'
  ];

  const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function mapGeminiErrorResponse(error: any, fallbackMessage: string): { status: number; body: Record<string, any> } {
    const status = Number(error?.status || error?.statusCode || 0);
    const msg = String(error?.message || fallbackMessage);
    if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) {
      return {
        status: 429,
        body: { ok: false, success: false, error: 'AI rate limit reached. Please wait a moment and retry.' }
      };
    }
    if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      return {
        status: 503,
        body: { ok: false, success: false, requiresKey: true, error: 'Gemini API key is invalid or not permitted. Please verify it in Settings > Secrets.' }
      };
    }
    if (status === 503 || /UNAVAILABLE|high demand|overloaded/i.test(msg)) {
      return {
        status: 503,
        body: { ok: false, success: false, temporary: true, error: 'Gemini is temporarily experiencing high demand. Please retry in a few seconds.' }
      };
    }
    if (error?.name === 'AbortError' || /timeout|timed out|aborted/i.test(msg)) {
      return {
        status: 504,
        body: { ok: false, success: false, temporary: true, error: 'Gemini request timed out. Please try again.' }
      };
    }
    return {
      status: 502,
      body: { ok: false, success: false, error: fallbackMessage }
    };
  }

  async function generateJsonWithGeminiFallback(opts: {
    apiKey: string;
    contents: any;
    responseSchema?: any;
    thinkingLevel?: ThinkingLevel;
    timeoutMsPerModel?: number;
    clientSignal?: AbortSignal;
  }): Promise<{ text: string; model: string }> {
    const ai = new GoogleGenAI({
      apiKey: opts.apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });

    const isRetryableError = (err: any) => {
      if (opts.clientSignal?.aborted) return false;
      const status = Number(err?.status || err?.statusCode || 0);
      const msg = String(err?.message || err || '');
      if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
        return false;
      }
      if ([404, 408, 429, 500, 502, 503, 504].includes(status)) return true;
      return /UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND|high demand|overloaded|rate limit|quota|timeout|timed out|aborted|empty/i.test(msg);
    };

    const perModelTimeout = opts.timeoutMsPerModel ?? 30000;
    let lastError: any = null;

    for (let modelIdx = 0; modelIdx < GEMINI_TEXT_MODELS.length; modelIdx++) {
      const model = GEMINI_TEXT_MODELS[modelIdx];
      if (opts.clientSignal?.aborted) {
        throw lastError || new Error('Client disconnected.');
      }

      let useThinking = Boolean(opts.thinkingLevel);
      let useSchema = Boolean(opts.responseSchema);

      for (let attempt = 0; attempt < 2; attempt++) {
        if (opts.clientSignal?.aborted) {
          throw lastError || new Error('Client disconnected.');
        }

        const controller = new AbortController();
        let timedOut = false;
        const onClientAbort = () => controller.abort();
        opts.clientSignal?.addEventListener('abort', onClientAbort, { once: true });
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, perModelTimeout);

        try {
          const config: any = {
            responseMimeType: 'application/json',
            abortSignal: controller.signal
          };
          if (useSchema && opts.responseSchema) {
            config.responseSchema = opts.responseSchema;
          }
          if (useThinking && opts.thinkingLevel) {
            config.thinkingConfig = {
              thinkingLevel: model.includes('flash-lite')
                ? ThinkingLevel.MINIMAL
                : opts.thinkingLevel
            };
          }

          const response = await ai.models.generateContent({
            model,
            contents: opts.contents,
            config
          });
          clearTimeout(timer);
          opts.clientSignal?.removeEventListener('abort', onClientAbort);

          const rawText = (response.text || '').trim();
          if (!rawText) {
            throw new Error(`Gemini (${model}) returned an empty response.`);
          }
          return { text: rawText, model };
        } catch (err: any) {
          clearTimeout(timer);
          opts.clientSignal?.removeEventListener('abort', onClientAbort);

          if (opts.clientSignal?.aborted && !timedOut) {
            throw err;
          }
          lastError = timedOut
            ? Object.assign(new Error(`Gemini (${model}) timed out after ${Math.round(perModelTimeout / 1000)}s`), { name: 'AbortError' })
            : err;

          const msg = String(lastError?.message || lastError || '');
          const status = Number(lastError?.status || lastError?.statusCode || 0);

          // If this specific model rejects thinkingConfig or responseSchema with 400, retry once without that field
          if (
            attempt === 0 &&
            (status === 400 || /thinking|responseSchema|response_schema|unrecognized|not supported/i.test(msg)) &&
            !/API_KEY_INVALID/i.test(msg)
          ) {
            if (useThinking && /thinking|thinkinglevel|thinking_level|thinking_config/i.test(msg)) {
              useThinking = false;
              continue;
            }
            if (useSchema && /schema|enum/i.test(msg)) {
              useSchema = false;
              continue;
            }
          }

          // Brief exponential backoff on transient 429/503 before retrying or falling back
          if (attempt === 0 && (status === 429 || status === 503) && !timedOut) {
            await sleepMs(750);
            continue;
          }
          break;
        }
      }

      if (!isRetryableError(lastError)) {
        throw lastError;
      }
      if (modelIdx < GEMINI_TEXT_MODELS.length - 1) {
        console.log(`[ai-routes] Model ${model} unavailable (${lastError?.status || lastError?.statusCode || lastError?.name || 'transient'}), trying fallback ${GEMINI_TEXT_MODELS[modelIdx + 1]}.`);
      }
    }

    throw lastError || new Error('All Gemini models failed.');
  }

  app.post('/api/visual-search', requireSignedIn, checkAIRateLimit, async (req: any, res: any) => {
    try {
      const { imageBase64, mimeType = 'image/jpeg', catalogSummary } = req.body;
      const validated = parseAndValidateImage(imageBase64, mimeType);
      if (!validated.isValid) {
        return res.status(400).json({ error: validated.error || 'Invalid image data' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in the environment.',
          suggestion: 'Please configure GEMINI_API_KEY in the Secrets panel.'
        });
      }

      const promptText = `
  You are an expert fashion stylist and visual clothing search engine for an apparel store in Nepal.
  Analyze this clothing/fashion item:
  1. Identify the apparel category (shirt, pants, baggy pants, cap, shoes, sneakers, gloves, socks, dress).
  2. Determine color, pattern, material, and aesthetic.
  3. Compare with store inventory summary:
  ${catalogSummary ? JSON.stringify(catalogSummary) : 'Catalog contains baggy pants, formal trousers, oversized tees, caps, sneakers, dresses, knit gloves, and crew socks.'}

  Respond in clean JSON format:
  {
    "detectedCategory": "shirt | pants | cap | shoes | gloves | socks",
    "genderRecommendation": "male | female | unisex",
    "garmentDescription": "brief 1-sentence description",
    "styleKeywords": ["keyword1", "keyword2", "keyword3"],
    "matchedGroupNames": ["Exact or closest group names from catalog"],
    "stylingAdvice": "Brief pairing advice"
  }
  Output ONLY valid JSON.
  `;

      const { text } = await generateJsonWithGeminiFallback({
        apiKey,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: validated.mimeType!,
                data: validated.cleanBase64!
              }
            },
            { text: promptText }
          ]
        },
        thinkingLevel: ThinkingLevel.LOW,
        timeoutMsPerModel: 25000
      });

      let parsedResult: any = null;
      try {
        parsedResult = JSON.parse(text);
      } catch {
        const match = text.match(/\{[\s\S]*\}/);
        if (match) parsedResult = JSON.parse(match[0]);
      }

      if (!parsedResult || typeof parsedResult !== 'object') {
        throw new Error('Failed to parse visual search response.');
      }

      return res.json({
        success: true,
        analysis: parsedResult
      });
    } catch (error: any) {
      console.error('[visual-search] Gemini error:', error?.status || error?.statusCode || '-', error?.message || error);
      const mapped = mapGeminiErrorResponse(error, 'Visual search analysis could not be completed. Please try again.');
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // Only the owner / manager upload tool uses this, so a visitor cannot spend the shop's AI quota
  app.post('/api/ai-classify-product', requireRole('owner', 'service'), checkAIRateLimit, async (req: any, res: any) => {
    const {
      imageBase64,
      mimeType = 'image/jpeg',
      availableCategories = ['men', 'women', 'kids', 'footwear', 'accessories', 'bundles'],
      targetCategory = 'auto',
      targetGender = 'auto',
      brand = ''
    } = req.body;

    const finalTargetCat = targetCategory !== 'auto' ? targetCategory : (availableCategories[0] || 'men');
    const finalTargetGender = ['men', 'women', 'unisex'].includes(targetGender) ? targetGender : 'men';

    const validated = parseAndValidateImage(imageBase64, mimeType);
    if (!validated.isValid) {
      return res.status(400).json({ success: false, error: validated.error || 'Invalid image data' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in the environment.',
        requiresKey: true
      });
    }

    try {
      const catListStr = availableCategories.join(', ');
      const promptText = `
  You are an expert e-commerce product classifier for a fashion apparel store in Nepal.
  Analyze this clothing product photograph and return clean JSON.
  1. CATEGORY: Exactly ONE from [${catListStr}]. Guide: "men" / "women" = clothing for adults of that gender, "kids" = children's clothing, "footwear" = shoes, sandals, slippers, boots, "accessories" = watches, sunglasses, belts, wallets, caps, hats, bags, jewellery, socks, scarves, ties, "bundles" = matching multi-piece sets or outfits.
  2. GENDER: ONE of "men", "women", or "unisex".
  3. SUGGESTED PRODUCT NAME: Readable title (3 to 6 words max). ${brand ? `Include brand "${brand}".` : ''}
  4. DESCRIPTION: 1-2 sentence description based on visible features.
  5. CONFIDENCE: Float 0.0 to 1.0, and label "High" | "Medium" | "Needs Review".

  Return JSON:
  {
    "suggestedName": "string",
    "category": "one of: ${catListStr}",
    "gender": "men | women | unisex",
    "description": "string",
    "confidence": 0.95,
    "confidenceLabel": "High | Medium | Needs Review",
    "detectedGarment": "short name of garment"
  }
  `;

      const { text } = await generateJsonWithGeminiFallback({
        apiKey,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: validated.mimeType!,
                data: validated.cleanBase64!
              }
            },
            { text: promptText }
          ]
        },
        thinkingLevel: ThinkingLevel.LOW,
        timeoutMsPerModel: 25000
      });

      let parsedResult: any = null;
      try {
        parsedResult = JSON.parse(text);
      } catch {
        const match = text.match(/\{[\s\S]*\}/);
        if (match) parsedResult = JSON.parse(match[0]);
      }

      if (!parsedResult || !parsedResult.suggestedName) {
        throw new Error('Failed to parse AI classification result structure');
      }

      let finalCategory = parsedResult.category?.toLowerCase()?.trim();
      if (!availableCategories.includes(finalCategory)) {
        finalCategory = availableCategories.includes(finalTargetCat) ? finalTargetCat : (availableCategories[0] || 'men');
      }

      return res.json({
        success: true,
        classification: {
          suggestedName: parsedResult.suggestedName,
          category: finalCategory,
          gender: ['men', 'women', 'unisex'].includes(parsedResult.gender) ? parsedResult.gender : finalTargetGender,
          description: parsedResult.description || '',
          confidence: typeof parsedResult.confidence === 'number' ? parsedResult.confidence : 0.88,
          confidenceLabel: parsedResult.confidenceLabel || 'High',
          detectedGarment: parsedResult.detectedGarment || finalCategory
        }
      });
    } catch (error: any) {
      console.error('[ai-classify-product] Gemini error:', error?.status || error?.statusCode || '-', error?.message || error);
      const mapped = mapGeminiErrorResponse(error, 'AI product classification failed. Please fill details manually or retry.');
      return res.status(mapped.status).json(mapped.body);
    }
  });

  // Infer the right anatomical size chart type (Men's, Women's, Kids, Baby, Footwear, Accessories) via Gemini
  const VALID_SIZE_AUDIENCES: SizeAudience[] = ['men', 'women', 'kids', 'baby', 'unisex'];
  const VALID_GARMENT_TYPES: ChartGarmentType[] = [
    'footwear',
    'belt',
    'headwear',
    'socks',
    'blouse',
    'ethnic_women',
    'ethnic_men',
    'dress_skirt',
    'leggings',
    'shorts',
    'pants',
    'suits',
    'outerwear',
    'school',
    'sets',
    'shirts',
    'tops',
    'innerwear',
    'baby',
    'none'
  ];

  app.post('/api/ai-infer-size-chart', requireRole('owner', 'service'), checkAIRateLimit, async (req: any, res: any) => {
    const {
      name = '',
      category = '',
      categoryName = '',
      subcategory = '',
      gender = '',
      availableSizes = []
    } = req.body || {};

    const cleanName = String(name || '').trim().slice(0, 140);
    const cleanCategory = String(category || '').trim().slice(0, 60);
    const cleanCategoryName = String(categoryName || '').trim().slice(0, 80);
    const cleanSubcategory = String(subcategory || '').trim().slice(0, 80);
    const cleanGender = String(gender || '').trim().slice(0, 30);
    const cleanSizes = Array.isArray(availableSizes)
      ? availableSizes.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 20)
      : [];

    if (!cleanName && !cleanSubcategory && !cleanCategory) {
      return res.status(400).json({
        ok: false,
        error: 'Product name, category, or subcategory is required to infer a size chart.'
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        ok: false,
        requiresKey: true,
        error: 'GEMINI_API_KEY is not configured in the environment.'
      });
    }

    try {
      const promptText = `You are a sizing & merchandising specialist for an apparel, footwear, and accessories store in Nepal.
  Analyze the product metadata and classify which standardized size chart type it needs:

  Product Name: ${cleanName || '(unspecified)'}
  Category ID: ${cleanCategory || '(unspecified)'}
  Category Label: ${cleanCategoryName || '(unspecified)'}
  Subcategory: ${cleanSubcategory || '(unspecified)'}
  Department / Gender hint: ${cleanGender || '(unspecified)'}
  Available Sizes: ${cleanSizes.length > 0 ? cleanSizes.join(', ') : '(unspecified)'}

  CRITICAL SIZING RULES:
  1. Men's M != Women's M != Kids' M. Pick the exact audience:
     - "men" for adult men's cuts (shirts, tees, pants, blazers, daura suruwal, sherwani, men's shoes).
     - "women" for adult women's cuts (tops, dresses, gowns, sarees/blouses, kurtis, palazzo, leggings, heels, women's shoes).
     - "kids" for children/boys/girls/teens/school uniforms/year-sized items (2-3Y .. 13-14Y or kids EU 24-35).
     - "baby" for newborns/infants/toddlers (0-24M, rompers, onesies).
     - "unisex" only when truly gender-neutral adult clothing (oversized unisex hoodies, unisex caps/socks).
  2. Pick chartCategory as the high-level bucket: "men", "women", "kids", "baby", "footwear", "accessories", or "unisex".
     - If garmentType is "footwear", set chartCategory="footwear" while keeping audience accurate ("men", "women", "kids", or "unisex").
     - If garmentType is "belt", "headwear", or "socks", set chartCategory="accessories".
  3. Garment type rules:
     - "footwear": sneakers, shoes, boots, heels, flats, sandals, slippers, loafers.
     - "belt": belts; "headwear": caps, hats, beanies; "socks": socks, stockings, gloves.
     - "none": sizeless items (bags, backpacks, wallets, watches, sunglasses, jewellery, perfume, keychains, umbrellas, combos/gift sets without garment sizing).
     - "blouse": saree blouse / choli; "ethnic_women": kurti, salwar kameez, palazzo, anarkali, sharara; "ethnic_men": daura suruwal, sherwani, men's kurta.
     - "dress_skirt": dress, gown, frock, skirt, lehenga; "leggings": leggings, jeggings, yoga pants, tights.
     - "shorts": shorts, bermudas; "pants": jeans, trousers, joggers, chinos, cargos; "suits": blazers, tuxedos, 2/3-piece suits, waistcoats.
     - "outerwear": jackets, coats, hoodies, sweatshirts, sweaters, cardigans, puffers, windcheaters.
     - "school": school uniforms; "sets": matching co-ord sets, tracksuits; "shirts": button-down/polo/formal shirts; "tops": t-shirts, tops, tees, crop tops; "innerwear": underwear, boxers, briefs, lingerie.`;

      const { text: rawText } = await generateJsonWithGeminiFallback({
        apiKey,
        contents: promptText,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            chartCategory: {
              type: Type.STRING,
              enum: ['men', 'women', 'kids', 'baby', 'footwear', 'accessories', 'unisex'],
              description: 'Primary high-level size chart category'
            },
            audience: {
              type: Type.STRING,
              enum: VALID_SIZE_AUDIENCES,
              description: 'Target wearer proportions'
            },
            garmentType: {
              type: Type.STRING,
              enum: VALID_GARMENT_TYPES,
              description: 'Specific garment measurement table type or none for sizeless items'
            },
            confidence: {
              type: Type.STRING,
              enum: ['high', 'medium', 'low']
            },
            reason: {
              type: Type.STRING,
              description: 'Short 1-sentence reason explaining the chosen chart type'
            }
          },
          required: ['chartCategory', 'audience', 'garmentType', 'confidence', 'reason']
        }
      });

      const parsed = JSON.parse(rawText);
      const audience = VALID_SIZE_AUDIENCES.includes(parsed.audience) ? (parsed.audience as SizeAudience) : 'unisex';
      const garmentType = VALID_GARMENT_TYPES.includes(parsed.garmentType) ? (parsed.garmentType as ChartGarmentType) : 'tops';
      const allowedCategories = ['men', 'women', 'kids', 'baby', 'footwear', 'accessories', 'unisex'];
      const chartCategory = allowedCategories.includes(parsed.chartCategory)
        ? parsed.chartCategory
        : garmentType === 'footwear'
          ? 'footwear'
          : garmentType === 'belt' || garmentType === 'headwear' || garmentType === 'socks'
            ? 'accessories'
            : audience;

      const built = buildChartForClassification({
        audience,
        garmentType,
        availableSizes: cleanSizes
      });

      return res.json({
        ok: true,
        inference: {
          chartCategory,
          audience: built.audience,
          garmentType: built.garmentType,
          audienceLabel: built.audienceLabel,
          garmentLabel: built.garmentLabel,
          chart: built.chart,
          confidence: ['high', 'medium', 'low'].includes(parsed.confidence) ? parsed.confidence : 'medium',
          reason: String(parsed.reason || `Matched ${built.garmentLabel}`).slice(0, 220),
          source: 'gemini'
        }
      });
    } catch (error: any) {
      console.error('[ai-infer-size-chart] Gemini error:', error?.message || error);
      return res.status(502).json({
        ok: false,
        error: error?.message || 'Gemini size chart inference failed.'
      });
    }
  });

  // Nepal Market Trends analysis for Owner Hub (Gemini demand & catalog suggestions)
  app.post('/api/owner/nepal-trends', requireRole('owner'), checkAIRateLimit, async (req: any, res: any) => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({
        ok: false,
        requiresKey: true,
        error: 'Gemini API key is not configured on this server. Please check Settings > Secrets.'
      });
    }

    try {
      const rawFocus = String(req.body?.focusCategoryId || 'all').trim().slice(0, 60);
      const marketNote = String(req.body?.marketNote || '').trim().slice(0, 140);

      const resolvedCats = resolveCategories(shared.settings as any);
      const selectableCats = resolvedCats.filter(
        (c) => !c.deleted && c.id !== 'new_arrivals' && c.id !== 'combo'
      );
      const catById = new Map(selectableCats.map((c) => [c.id, c]));
      const focusCat = rawFocus !== 'all' ? catById.get(rawFocus) : undefined;

      const groups = Array.isArray(shared.groups) ? shared.groups : [];
      const productSamples: string[] = [];
      let totalProducts = 0;
      for (const g of groups) {
        const items = Array.isArray(g?.items) ? g.items : [];
        totalProducts += items.length;
        for (const it of items) {
          if (productSamples.length < 50 && it?.name) {
            productSamples.push(
              `${String(it.name).slice(0, 60)} (${String(it.category || 'men')}${it.subcategory ? '/' + String(it.subcategory) : ''}, Rs.${Number(it.price || 0)})`
            );
          }
        }
      }

      const catalogSnapshot = selectableCats.map((c) => ({
        id: c.id,
        name: c.name,
        existingSubcategories: (c.subs || []).map((s) => s.name).filter(Boolean)
      }));

      const nepalDate = new Date().toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Kathmandu'
      });

      const validCategoryIds = selectableCats.map((c) => c.id);

      const promptText = `You are a retail fashion & merchandising strategist specializing in Nepal's clothing, footwear, and accessories market (Kathmandu, Pokhara, Itahari/Sunsari, Biratnagar, Chitwan, and nationwide e-commerce).

  Current Nepal date context: ${nepalDate}.
  Shop location: ${String(shared.settings?.location || 'Nepal')}.
  Focus category: ${focusCat ? `${focusCat.name} (id: "${focusCat.id}")` : 'All Categories'}.
  ${marketNote ? `Owner optional market focus note: "${marketNote}"` : ''}

  Store categories and existing subcategories:
  ${JSON.stringify(catalogSnapshot)}

  Sample products currently in store (${totalProducts} total):
  ${productSamples.length > 0 ? productSamples.join('; ') : 'No products uploaded yet.'}

  Task:
  1. Summarize Nepal's current apparel demand pulse ("marketPulse") for this season/context and focus, with 3-5 concise driver tags ("keyDrivers").
  2. Suggest 4-6 NEW high-demand subcategories ("subcategorySuggestions") the store does NOT already have in that category's existingSubcategories list. Use ONLY valid categoryId values from: ${validCategoryIds.join(', ')}. Keep subcategoryName concise (2-4 words).
  3. Suggest 4-6 high-selling product additions ("productSuggestions") tailored for Nepali shoppers with realistic NPR pricing ("estimatedPriceNpr" in Nepali Rupees, e.g. 850 to 6500), appropriate sizes ("recommendedSizes"), and valid categoryId/subcategoryName/gender ("men" | "women" | "unisex").`;

      const clientAbortController = new AbortController();
      const onResClose = () => {
        if (!res.writableEnded) clientAbortController.abort();
      };
      res.on('close', onResClose);

      let rawText = '';
      try {
        const result = await generateJsonWithGeminiFallback({
          apiKey,
          contents: promptText,
          thinkingLevel: ThinkingLevel.LOW,
          timeoutMsPerModel: 35000,
          clientSignal: clientAbortController.signal,
          responseSchema: {
          type: Type.OBJECT,
          properties: {
            marketPulse: {
              type: Type.OBJECT,
              properties: {
                seasonContext: { type: Type.STRING },
                summary: { type: Type.STRING },
                keyDrivers: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                }
              },
              required: ['seasonContext', 'summary', 'keyDrivers']
            },
            subcategorySuggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  categoryId: { type: Type.STRING },
                  categoryName: { type: Type.STRING },
                  subcategoryName: { type: Type.STRING },
                  demandTag: { type: Type.STRING, enum: ['high', 'rising', 'seasonal'] },
                  reason: { type: Type.STRING },
                  exampleProducts: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  }
                },
                required: ['categoryId', 'categoryName', 'subcategoryName', 'demandTag', 'reason', 'exampleProducts']
              }
            },
            productSuggestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  categoryId: { type: Type.STRING },
                  categoryName: { type: Type.STRING },
                  subcategoryName: { type: Type.STRING },
                  gender: { type: Type.STRING, enum: ['men', 'women', 'unisex'] },
                  estimatedPriceNpr: { type: Type.NUMBER },
                  recommendedSizes: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  },
                  reason: { type: Type.STRING }
                },
                required: [
                  'name',
                  'categoryId',
                  'categoryName',
                  'subcategoryName',
                  'gender',
                  'estimatedPriceNpr',
                  'recommendedSizes',
                  'reason'
                ]
              }
            }
          },
          required: ['marketPulse', 'subcategorySuggestions', 'productSuggestions']
        }
        });
        rawText = result.text;
      } finally {
        res.off('close', onResClose);
      }

      let parsed: any = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const match = cleaned.match(/\{[\s\S]*\}/);
        parsed = JSON.parse(match ? match[0] : cleaned);
      }

      const resolveCat = (rawId: any, rawName: any) => {
        const idStr = String(rawId || '').trim().toLowerCase();
        if (catById.has(idStr)) return catById.get(idStr)!;
        const nameStr = String(rawName || '').trim().toLowerCase();
        const byName = selectableCats.find((c) => c.name.toLowerCase() === nameStr);
        if (byName) return byName;
        return focusCat || catById.get('men') || selectableCats[0];
      };

      const rawPulse = parsed?.marketPulse || {};
      const marketPulse = {
        seasonContext: String(rawPulse.seasonContext || `Nepal Apparel Market · ${nepalDate}`).trim().slice(0, 100),
        summary: String(rawPulse.summary || 'Trending demand across seasonal and everyday fashion in Nepal.').trim().slice(0, 500),
        keyDrivers: (Array.isArray(rawPulse.keyDrivers) ? rawPulse.keyDrivers : [])
          .map((d: any) => String(d || '').trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 6)
      };

      const subcategorySuggestions = (Array.isArray(parsed?.subcategorySuggestions) ? parsed.subcategorySuggestions : [])
        .slice(0, 6)
        .map((s: any) => {
          const cat = resolveCat(s?.categoryId, s?.categoryName);
          const subName = String(s?.subcategoryName || '').trim().slice(0, 60);
          if (!cat || !subName) return null;
          const tag = ['high', 'rising', 'seasonal'].includes(String(s?.demandTag))
            ? (String(s.demandTag) as 'high' | 'rising' | 'seasonal')
            : 'rising';
          return {
            categoryId: validCategoryIds.includes(cat.id) ? cat.id : (selectableCats[0]?.id || 'men'),
            categoryName: cat.name,
            subcategoryName: subName,
            demandTag: tag,
            reason: String(s?.reason || 'Strong seasonal demand among Nepali shoppers.').trim().slice(0, 240),
            exampleProducts: (Array.isArray(s?.exampleProducts) ? s.exampleProducts : [])
              .map((p: any) => String(p || '').trim().slice(0, 60))
              .filter(Boolean)
              .slice(0, 4)
          };
        })
        .filter(Boolean);

      const productSuggestions = (Array.isArray(parsed?.productSuggestions) ? parsed.productSuggestions : [])
        .slice(0, 6)
        .map((p: any) => {
          const cat = resolveCat(p?.categoryId, p?.categoryName);
          const name = String(p?.name || '').trim().slice(0, 90);
          if (!cat || !name) return null;
          const rawGender = String(p?.gender || '').toLowerCase();
          const gender = (['men', 'women', 'unisex'].includes(rawGender)
            ? rawGender
            : cat.id === 'women'
            ? 'women'
            : cat.id === 'men'
            ? 'men'
            : 'unisex') as 'men' | 'women' | 'unisex';
          const priceNum = Math.round(Number(p?.estimatedPriceNpr) || 1499);
          const estimatedPriceNpr = Math.max(150, Math.min(100000, priceNum));
          const defaultSizes =
            cat.id === 'footwear'
              ? ['39', '40', '41', '42', '43']
              : cat.id === 'accessories'
              ? ['Free Size']
              : ['S', 'M', 'L', 'XL'];
          const rawSizes = Array.isArray(p?.recommendedSizes)
            ? p.recommendedSizes.map((sz: any) => String(sz || '').trim().slice(0, 20)).filter(Boolean).slice(0, 8)
            : [];
          return {
            name,
            categoryId: cat.id,
            categoryName: cat.name,
            subcategoryName: String(p?.subcategoryName || cat.subs?.[0]?.name || '').trim().slice(0, 60),
            gender,
            estimatedPriceNpr,
            recommendedSizes: rawSizes.length > 0 ? rawSizes : defaultSizes,
            reason: String(p?.reason || 'High buyer interest for current Nepal weather and trends.').trim().slice(0, 240)
          };
        })
        .filter(Boolean);

      return res.json({
        ok: true,
        report: {
          marketPulse,
          subcategorySuggestions,
          productSuggestions,
          analyzedAt: new Date().toISOString(),
          catalogStats: {
            totalProducts,
            totalCategories: selectableCats.length
          }
        }
      });
    } catch (error: any) {
      if (res.writableEnded || res.destroyed) return;
      const status = Number(error?.status || error?.statusCode || 0);
      const msg = String(error?.message || 'Could not analyze Nepal trends.');
      console.error('[nepal-trends] Gemini error:', status, msg);
      const mapped = mapGeminiErrorResponse(error, 'Could not analyze Nepal trends right now. Please try again.');
      return res.status(mapped.status).json(mapped.body);
    }
  });
}
