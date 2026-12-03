# Search Harden V1

## Problem
All 5 search providers failed in production (Gemini keys/rate, Groq compound, RSS block, empty DDG).

## Fix
1. Gemini + Groq still first when keys work
2. Parallel free race (8s): Google News RSS, Wikipedia API, DDG, Bing News RSS, Wikipedia REST summary
3. Proper User-Agent on RSS/Wiki/DDG
4. News queries keep date; wiki uses clean query without "latest" noise
5. Promise.any first-hit + collect fallback
