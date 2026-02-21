API rate limits are 120 requests per minute per token and burst up to 30 requests in 10 seconds.
Clients must include X-Request-ID and retry with exponential backoff capped at 5 attempts.
