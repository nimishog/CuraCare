import axios from 'axios';
import env from '../config/env.js';

const MAX_ATTEMPTS = 2;
const RETRY_DELAY_BASE_MS = 1000;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

// Opens after repeated upstream failures so we fail fast instead of queueing
// requests against a dead AI service. Client errors (4xx) don't count.
class CircuitBreaker {
  constructor({ threshold = 5, resetTimeoutMs = 30_000 } = {}) {
    this.threshold = threshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this.failures = 0;
    this.openedAt = 0;
  }

  get isOpen() {
    return this.failures >= this.threshold && Date.now() - this.openedAt < this.resetTimeoutMs;
  }

  async execute(operation) {
    if (this.isOpen) {
      const err = new Error('AI service temporarily unavailable');
      err.status = 503;
      throw err;
    }
    try {
      const result = await operation();
      this.failures = 0;
      return result;
    } catch (error) {
      if (error.isRetryable) {
        this.failures += 1;
        if (this.failures >= this.threshold) this.openedAt = Date.now();
      }
      throw error;
    }
  }
}

const isRetryable = (error) =>
  !error.response || RETRYABLE_STATUS.has(error.response.status);

function toHttpError(error) {
  const retryable = isRetryable(error);
  const upstream = error.response?.status;
  // Map AI service failures to a gateway error; never forward upstream details.
  const err = new Error(
    upstream && upstream < 500 && upstream !== 429
      ? `AI service rejected the request (${upstream})`
      : 'AI service unavailable, please try again',
  );
  err.status = upstream && upstream < 500 && upstream !== 429 ? 502 : 503;
  err.isRetryable = retryable;
  err.cause = error;
  return err;
}

class AIClient {
  constructor() {
    this.breaker = new CircuitBreaker();
    this.http = axios.create({
      baseURL: env.ai.serviceUrl,
      timeout: env.ai.timeout,
      headers: env.ai.internalApiKey ? { 'X-Internal-API-Key': env.ai.internalApiKey } : {},
    });
  }

  async post(path, body, { requestId, ...config } = {}) {
    return this.breaker.execute(async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await this.http.post(path, body, {
            ...config,
            headers: { ...(config.headers || {}), ...(requestId ? { 'X-Request-ID': requestId } : {}) },
          });
          return response.data;
        } catch (error) {
          if (!isRetryable(error) || attempt >= MAX_ATTEMPTS) throw toHttpError(error);
          await new Promise((r) => setTimeout(r, RETRY_DELAY_BASE_MS * 2 ** (attempt - 1)));
        }
      }
    });
  }

  processIntake(payload, opts) {
    return this.post('/api/v1/intake/process', payload, opts);
  }

  /** Returns one 768-d embedding per text. taskType: RETRIEVAL_DOCUMENT | RETRIEVAL_QUERY */
  async embed(texts, taskType, opts) {
    const data = await this.post('/api/v1/rag/embed', { texts, task_type: taskType }, opts);
    return data.embeddings;
  }

  /** Grounded answer from retrieved patient context. */
  ragAnswer(payload, opts) {
    return this.post('/api/v1/rag/answer', payload, opts);
  }

  /** A recorded answer as text, in the check-in language ('en', 'hi', 'bn', 'ml', 'ta'). */
  transcribeAudio(fileBuffer, filename, contentType, language, opts) {
    const form = new FormData();
    form.append('file', new Blob([fileBuffer], { type: contentType }), filename);
    form.append('language', language || 'en');
    return this.post('/api/v1/audio/transcribe', form, opts);
  }

  extractPrescription(fileBuffer, filename, contentType, opts) {
    const form = new FormData();
    form.append('file', new Blob([fileBuffer], { type: contentType }), filename);
    return this.post('/api/v1/vision/ocr', form, opts);
  }

  async healthCheck() {
    try {
      const response = await this.http.get('/health', { timeout: 5000 });
      return response.data;
    } catch (error) {
      return { status: 'unhealthy', error: error.message };
    }
  }
}

export const aiClient = new AIClient();
